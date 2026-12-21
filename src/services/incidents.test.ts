import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { DEMO_INCIDENTS } from '../demo/incidents';
import { confluencePageLinks, linksIn } from '../domain/incidents';
import { PAYMENTS_VERSIONS, RESTART_COMMAND } from '../demo/paymentsRunbook';
import { approveTest, pageState, type AuthoringDeps } from './authoring';
import type { PageAccess } from './confluence';
import { ServiceError } from './errors';
import { createIncidentDraft, incidentView, withTestMarks, type IncidentSource } from './incidents';
import type { Incident } from './jira';
import { runPage } from './runs';

const PAGE = '4096002';
const ISSUE = '10021';

function incident(overrides: Partial<Incident> = {}): Incident {
  const demo = DEMO_INCIDENTS[0];
  if (!demo) throw new Error('no demo incident');
  return {
    issueId: ISSUE,
    issueKey: 'BLK-21',
    summary: demo.summary,
    status: 'Done',
    resolved: true,
    description: demo.description,
    comments: demo.comments.map((body, i) => ({ id: String(500 + i), body })),
    ...overrides,
  };
}

/** Jira as seen by one user: the incident, or the status Jira answers instead. */
const jira =
  (answer: Incident | number): IncidentSource =>
  () =>
    Promise.resolve(
      typeof answer === 'number' ? { ok: false, status: answer } : { ok: true, incident: answer },
    );

function setup() {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const deps: AuthoringDeps = { store, pages, now: fakeClock(), newTestId: fakeIds() };
  return { store, pages, deps };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

const engineer = () => fakeAccess('alice', { incidents: [ISSUE] });

async function proposal(source: IncidentSource) {
  const { deps } = setup();
  const view = await incidentView(deps, engineer(), source, ISSUE);
  return view.candidates;
}

describe('incident view', () => {
  test('returns the recovery steps of a resolved incident the user can browse', async () => {
    const candidates = await proposal(jira(incident()));
    expect(candidates.map((c) => c.proposal.kind)).toEqual(['action', 'command', 'action']);
    expect(candidates[1]?.proposal).toMatchObject({ command: RESTART_COMMAND });
  });

  test('proposes nothing from an unresolved incident', async () => {
    expect(await proposal(jira(incident({ resolved: false })))).toEqual([]);
  });

  test('refuses an incident Jira hides from the user, and reports Jira trouble as busy', async () => {
    const { deps } = setup();
    expect(await code(incidentView(deps, engineer(), jira(404), ISSUE))).toBe('FORBIDDEN');
    await expect(incidentView(deps, engineer(), jira(503), ISSUE)).rejects.toMatchObject({ status: 503 });
  });
});

describe('incident-derived drafts', () => {
  test('cite the chosen steps from the incident and link the test back to it', async () => {
    const { deps, store } = setup();
    const source = jira(incident());
    const [drain, restart] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    const draft = await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: `https://example.atlassian.net/wiki/spaces/BLKOPS/pages/${PAGE}/Payments`,
        title: 'Drain before restarting',
        procedure: 'Drain the payment queue before restarting the payments deployment.',
        assertions: [
          { id: 'drain', kind: 'action', phrase: 'drain the payment queue' },
          { id: 'restart', kind: 'command', command: RESTART_COMMAND },
          { id: 'order', kind: 'order', before: 'drain', after: 'restart' },
        ],
        candidateIds: [drain?.id, restart?.id],
      },
      'EXTRACTED',
    );
    expect(draft).toMatchObject({ pageId: PAGE, status: 'DRAFT' });
    expect(draft.draft?.origin).toBe('EXTRACTED');
    expect(draft.draft?.sources).toEqual([
      expect.objectContaining({
        issueKey: 'BLK-21',
        issueId: ISSUE,
        field: 'description',
        excerpt: drain?.excerpt,
      }),
      expect.objectContaining({ field: 'description', excerpt: restart?.excerpt }),
    ]);
    expect(draft.draft?.sources[0]?.excerptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await store.listIncidentLinks(ISSUE)).toEqual([
      expect.objectContaining({ issueId: ISSUE, testId: draft.testId, pageId: PAGE }),
    ]);
  });

  test('need page edit rights, a resolved incident and steps that are still in the incident', async () => {
    const { deps } = setup();
    const source = jira(incident());
    const [step] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    const input = {
      pageId: PAGE,
      title: 'Drain the payment queue',
      procedure: 'Drain the payment queue before recovery.',
      assertions: [{ id: 'drain', kind: 'action', phrase: 'drain the payment queue' }],
      candidateIds: [step?.id],
    };
    const viewer = fakeAccess('carol', { edit: false, incidents: [ISSUE] });
    expect(await code(createIncidentDraft(deps, viewer, source, ISSUE, input, 'EXTRACTED'))).toBe(
      'FORBIDDEN',
    );
    expect(await code(createIncidentDraft(deps, engineer(), jira(404), ISSUE, input, 'EXTRACTED'))).toBe(
      'FORBIDDEN',
    );
    const open = jira(incident({ resolved: false }));
    expect(await code(createIncidentDraft(deps, engineer(), open, ISSUE, input, 'EXTRACTED'))).toBe(
      'INVALID',
    );
    const edited = jira(incident({ description: null, comments: [] }));
    expect(await code(createIncidentDraft(deps, engineer(), edited, ISSUE, input, 'EXTRACTED'))).toBe(
      'CONFLICT',
    );
    const noPage = { ...input, pageId: 'the payments runbook' };
    expect(await code(createIncidentDraft(deps, engineer(), source, ISSUE, noPage, 'EXTRACTED'))).toBe(
      'INVALID',
    );
  });

  test('go through the existing approval and are evaluated by the deterministic engine', async () => {
    const { deps, store, pages } = setup();
    const source = jira(incident());
    const [, restart] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    const draft = await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: PAGE,
        title: 'Restart the payments deployment',
        procedure: `Restart the payments deployment with ${RESTART_COMMAND}.`,
        assertions: [{ id: 'restart', kind: 'command', command: RESTART_COMMAND }],
        candidateIds: [restart?.id],
      },
      'EXTRACTED',
    );
    // Without browse access to the incident, or without the second confirmation, nothing is approved.
    const noSource = fakeAccess('bob');
    const approval = { testId: draft.testId, publishToPageAudience: true };
    expect(await code(approveTest(deps, noSource, { ...approval, publishIncidentContent: true }))).toBe(
      'FORBIDDEN',
    );
    expect(await code(approveTest(deps, fakeAccess('bob', { incidents: [ISSUE] }), approval))).toBe(
      'INVALID',
    );
    await approveTest(deps, fakeAccess('bob', { incidents: [ISSUE] }), {
      ...approval,
      publishIncidentContent: true,
    });
    expect(store.runbooks.get(PAGE)?.suite).toEqual([{ testId: draft.testId, revision: 1 }]);

    const outcome = await runPage({ store, pages, now: deps.now }, PAGE, 'TEST_CHANGE');
    expect(outcome.kind).toBe('RAN');
    if (outcome.kind === 'RAN') expect(outcome.run.results.map((r) => r.outcome)).toEqual(['PASS']);

    // The incident panel and the page both trace the test, each within the viewer's permissions.
    const linked = (await incidentView(deps, engineer(), source, ISSUE)).tests;
    expect(linked).toEqual([expect.objectContaining({ testId: draft.testId, status: 'APPROVED' })]);
    expect((await incidentView(deps, fakeAccess('dave', { view: false }), source, ISSUE)).tests).toEqual([]);
    const withAccess = await pageState(deps, fakeAccess('erin', { edit: false, incidents: [ISSUE] }), PAGE);
    expect(withAccess.tests[0]?.sources).toEqual(['BLK-21']);
    const withoutAccess = await pageState(deps, fakeAccess('frank', { edit: false }), PAGE);
    expect(withoutAccess.tests[0]?.sources).toBeUndefined();
  });

  test('marks the steps already saved, so the panel does not offer them again', async () => {
    const { deps } = setup();
    const source = jira(incident());
    const [drain, restart] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    expect((await incidentView(deps, engineer(), source, ISSUE)).savedSteps).toEqual([]);
    const draft = await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: PAGE,
        title: 'Restart the payments deployment',
        procedure: 'Restart the payments deployment.',
        assertions: [{ id: 'c1', kind: 'command', command: ` ${RESTART_COMMAND}` }],
        candidateIds: [restart?.id],
      },
      'EXTRACTED',
    );
    const saved = (await incidentView(deps, engineer(), source, ISSUE)).savedSteps;
    expect(saved).toEqual([{ id: restart?.id, status: 'DRAFT' }]);
    expect(saved.some((s) => s.id === drain?.id)).toBe(false);
    // Someone who cannot see the draft is not told about it.
    const reader = fakeAccess('carol', { edit: false, incidents: [ISSUE] });
    expect((await incidentView(deps, reader, source, ISSUE)).savedSteps).toEqual([]);

    await approveTest(deps, engineer(), {
      testId: draft.testId,
      publishToPageAudience: true,
      publishIncidentContent: true,
    });
    expect((await incidentView(deps, reader, source, ISSUE)).savedSteps).toEqual([
      { id: restart?.id, status: 'APPROVED' },
    ]);
  });

  test('a step saved after its phrase was shortened is still marked saved on a later visit', async () => {
    const { deps } = setup();
    const source = jira(incident());
    const [drain, restart, comment] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    // Walkthrough step 5.2: Edit shortens the drain phrase and adds an alias before saving.
    await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: PAGE,
        title: 'Drain the payment queue',
        procedure: 'Drain the payment queue before restarting.',
        assertions: [
          {
            id: 'c1',
            kind: 'action',
            phrase: 'drain the payment queue',
            aliases: ['flush the payment queue'],
          },
        ],
        candidateIds: [drain?.id],
      },
      'EXTRACTED',
    );
    const saved = (await incidentView(deps, engineer(), source, ISSUE)).savedSteps;
    expect(saved).toEqual([{ id: drain?.id, status: 'DRAFT' }]);
    // The comment ("we drained the payment queue…") is another place in the incident, and the
    // restart step has another check: neither is taken for saved.
    expect(saved.some((s) => s.id === comment?.id || s.id === restart?.id)).toBe(false);
  });

  test('an edit that changes what the check requires is not taken for the proposed step', async () => {
    const { deps } = setup();
    const source = jira(incident());
    const [drain] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    for (const assertion of [
      // Forbids the action the step requires.
      { id: 'c1', kind: 'absent', match: { kind: 'action', phrase: 'drain the payment queue', aliases: [] } },
      // Shares words, but not as a whole phrase of the step.
      { id: 'c1', kind: 'action', phrase: 'drain the queue', aliases: [] },
    ] as const) {
      await createIncidentDraft(
        deps,
        engineer(),
        source,
        ISSUE,
        {
          pageId: PAGE,
          title: 'Queue',
          procedure: 'Queue step.',
          assertions: [assertion],
          candidateIds: [drain?.id],
        },
        'EXTRACTED',
      );
    }
    expect((await incidentView(deps, engineer(), source, ISSUE)).savedSteps).toEqual([]);
  });

  test('a draft is listed on the incident only for editors who may see it', async () => {
    const { deps } = setup();
    const source = jira(incident());
    const [step] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: PAGE,
        title: 'Drain the payment queue',
        procedure: 'Drain the payment queue before recovery.',
        assertions: [{ id: 'drain', kind: 'action', phrase: 'drain the payment queue' }],
        candidateIds: [step?.id],
      },
      'EXTRACTED',
    );
    expect((await incidentView(deps, engineer(), source, ISSUE)).tests).toHaveLength(1);
    const reader = fakeAccess('carol', { edit: false, incidents: [ISSUE] });
    expect((await incidentView(deps, reader, source, ISSUE)).tests).toEqual([]);
  });
});

describe('restricted source comments', () => {
  test('a draft built from a comment the user cannot read stays hidden and cannot be approved', async () => {
    const { deps } = setup();
    // Steps live only in the comments, which Jira may restrict per comment.
    const source = jira(incident({ description: null }));
    const [step] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    const draft = await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: PAGE,
        title: 'Drain the payment queue',
        procedure: 'Drain the payment queue before recovery.',
        assertions: [{ id: 'drain', kind: 'action', phrase: 'drain the payment queue' }],
        candidateIds: [step?.id],
      },
      'EXTRACTED',
    );
    const commentId = draft.draft?.sources[0]?.commentId;
    expect(commentId).toBeDefined();

    // Bob can browse the incident and edit the page, but Jira hides that comment from him.
    const bob = fakeAccess('bob', { incidents: [ISSUE], comments: [] });
    const listed = await pageState(deps, bob, PAGE);
    expect(JSON.stringify(listed)).not.toContain('Drain the payment queue');
    expect(listed.tests).toEqual([]);
    expect((await incidentView(deps, bob, source, ISSUE)).tests).toEqual([]);
    const refusal = approveTest(deps, bob, {
      testId: draft.testId,
      publishToPageAudience: true,
      publishIncidentContent: true,
    });
    expect(await code(refusal)).toBe('FORBIDDEN');
    await expect(refusal).rejects.not.toThrow(/drain|payment/i);

    // The author, who can read the comment, still sees and approves it.
    const alice = fakeAccess('alice', { incidents: [ISSUE], comments: [String(commentId)] });
    expect((await pageState(deps, alice, PAGE)).tests).toHaveLength(1);
    await approveTest(deps, alice, {
      testId: draft.testId,
      publishToPageAudience: true,
      publishIncidentContent: true,
    });
  });
});

describe('incident list marks', () => {
  async function drafted() {
    const { deps } = setup();
    const source = jira(incident());
    const [step] = (await incidentView(deps, engineer(), source, ISSUE)).candidates;
    await createIncidentDraft(
      deps,
      engineer(),
      source,
      ISSUE,
      {
        pageId: PAGE,
        title: 'Drain the payment queue',
        procedure: 'Drain the payment queue before recovery.',
        assertions: [{ id: 'drain', kind: 'action', phrase: 'drain the payment queue' }],
        candidateIds: [step?.id],
      },
      'EXTRACTED',
    );
    return deps;
  }
  const items = [
    { issueKey: 'BLK-21', issueId: ISSUE, summary: 'Queue backlog' },
    { issueKey: 'BLK-22', issueId: '10022', summary: 'Other' },
    { issueKey: 'BLK-23', summary: 'No id' },
  ];

  test('count the tests the incident panel would show, and leave other incidents unmarked', async () => {
    const deps = await drafted();
    const marked = await withTestMarks(deps, engineer(), items);
    expect(marked[0]?.tests).toEqual({ approved: 0, drafts: 1 });
    expect(marked[1]?.tests).toBeUndefined();
    expect(marked[2]).toEqual(items[2]);
  });

  test('hide drafts from someone who cannot edit the runbook or cannot view it', async () => {
    const deps = await drafted();
    const viewer = fakeAccess('carol', { edit: false, incidents: [ISSUE] });
    expect((await withTestMarks(deps, viewer, items))[0]?.tests).toBeUndefined();
    const outsider = fakeAccess('dan', { view: false, incidents: [ISSUE] });
    expect((await withTestMarks(deps, outsider, items))[0]?.tests).toBeUndefined();
  });

  test('count an approved test as approved', async () => {
    const deps = await drafted();
    const [link] = await deps.store.listIncidentLinks(ISSUE);
    await approveTest(deps, engineer(), {
      testId: link?.testId,
      publishToPageAudience: true,
      publishIncidentContent: true,
    });
    expect((await withTestMarks(deps, engineer(), items))[0]?.tests).toEqual({ approved: 1, drafts: 0 });
  });

  test('leave the mark off when the links cannot be read', async () => {
    const deps = await drafted();
    const broken = {
      ...deps,
      store: Object.assign(Object.create(deps.store) as typeof deps.store, {
        listIncidentLinks: () => Promise.reject(new Error('down')),
      }),
    };
    expect((await withTestMarks(broken, engineer(), items))[0]?.tests).toBeUndefined();
  });
});

describe('runbook links in an incident', () => {
  const SITE = 'https://example.atlassian.net';
  const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content });
  const para = (...content: unknown[]) => ({ type: 'paragraph', content });

  test('finds smart links, link marks and typed URLs to Confluence pages, once each', () => {
    const adf = doc(
      para({ type: 'inlineCard', attrs: { url: `${SITE}/wiki/spaces/OPS/pages/111/Payments` } }),
      para({
        type: 'text',
        text: 'runbook',
        marks: [{ type: 'link', attrs: { href: `${SITE}/wiki/pages/viewpage.action?pageId=222` } }],
      }),
      para({
        type: 'text',
        text: `See ${SITE}/wiki/spaces/OPS/pages/111/Payments and https://status.example.com`,
      }),
      { type: 'blockCard', attrs: { url: `${SITE}/browse/OPS-1` } },
    );
    expect(confluencePageLinks(linksIn(adf))).toEqual([
      { pageId: '111', origin: SITE },
      { pageId: '222', origin: SITE },
    ]);
  });

  test('offer only linked pages the user can view on this site', async () => {
    const { deps } = setup();
    const description = doc(
      para({ type: 'inlineCard', attrs: { url: `${SITE}/wiki/spaces/OPS/pages/111/A` } }),
      para({ type: 'inlineCard', attrs: { url: `${SITE}/wiki/spaces/OPS/pages/222/B` } }),
      para({ type: 'inlineCard', attrs: { url: `https://other.atlassian.net/wiki/spaces/X/pages/333/C` } }),
    );
    const access: PageAccess = {
      ...engineer(),
      canView: (id) => Promise.resolve(id !== '222'),
      viewedTitle: (id) => Promise.resolve(`Title ${id}`),
      siteUrl: () => Promise.resolve(SITE),
    };
    const view = await incidentView(deps, access, jira(incident({ description })), ISSUE);
    expect(view.linkedPages).toEqual([{ pageId: '111', title: 'Title 111' }]);
  });
});
