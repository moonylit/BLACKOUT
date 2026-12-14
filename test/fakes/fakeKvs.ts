// In-process stand-in for the Forge KVS service, at the HTTP boundary. The real `@forge/kvs`
// client sends its requests through `global.__forge_fetch__`; this fake answers them, so the
// production adapter, the query builder, the transaction builder and the error mapping all run
// unchanged. It adds what the real service cannot be made to do on demand:
//  - controlled interleavings: run other work just before a given request is applied;
//  - index lag: queries see an older snapshot until `syncIndexes()`;
//  - injected failures: before or after a request is applied (a lost response).

interface IndexDef {
  readonly partition: readonly string[];
  readonly range: string;
}

/** Forge's automatic key index on every entity (range = the key). */
const BY_KEY = 'by-key';

/** Indexes as declared in manifest.yml. */
const INDEXES: Readonly<Record<string, Readonly<Record<string, IndexDef>>>> = {
  runbook: { status: { partition: [], range: 'status' } },
  test_case: { 'by-page': { partition: ['pageId'], range: 'createdAt' } },
  test_revision: { 'by-test': { partition: ['testId'], range: 'revision' } },
  test_run: { 'by-page-order': { partition: ['pageId'], range: 'runOrder' } },
  incident_link: { 'by-issue': { partition: ['issueId'], range: 'createdAt' } },
  remediation: { 'by-page': { partition: ['pageId'], range: 'claimedAt' } },
};

/** Largest page a query returns (Forge: at most 100). */
const MAX_QUERY_LIMIT = 100;
const DEFAULT_QUERY_LIMIT = 10;

type Value = Record<string, unknown>;
type Tables = Map<string, Map<string, Value>>;

interface Condition {
  readonly property?: string;
  readonly condition: string;
  readonly values: readonly unknown[];
}

interface Failure {
  readonly status: number;
  readonly code: string;
  /** Apply the request first, then answer with the failure (the response is lost). */
  readonly afterApply: boolean;
}

export type KvsPath = 'get' | 'set' | 'entity/get' | 'entity/set' | 'entity/query' | 'transaction';

export interface KvsRequestLog {
  readonly path: KvsPath;
  readonly entities: readonly string[];
  readonly bytes: number;
}

class KvsFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const clone = <T>(value: T): T => structuredClone(value);

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function matches(value: unknown, c: Condition): boolean {
  const [first, second] = c.values;
  switch (c.condition) {
    case 'EQUAL_TO':
      return value === first;
    case 'NOT_EQUAL_TO':
      return value !== first;
    case 'LESS_THAN':
      return value !== undefined && compare(value, first) < 0;
    case 'LESS_THAN_EQUAL_TO':
      return value !== undefined && compare(value, first) <= 0;
    case 'GREATER_THAN':
      return value !== undefined && compare(value, first) > 0;
    case 'GREATER_THAN_EQUAL_TO':
      return value !== undefined && compare(value, first) >= 0;
    case 'BETWEEN':
      return value !== undefined && compare(value, first) >= 0 && compare(value, second) <= 0;
    case 'BEGINS_WITH':
      return typeof value === 'string' && value.startsWith(String(first));
    case 'EXISTS':
      return value !== undefined;
    case 'NOT_EXISTS':
      return value === undefined;
    default:
      throw new KvsFailure(400, 'UNSUPPORTED_CONDITION');
  }
}

/** A transaction condition holds for the stored value (absent values only pass NOT_EXISTS). */
function conditionsHold(stored: Value | undefined, conditions: unknown): boolean {
  if (conditions === undefined) return true;
  const { and, or } = conditions as { and?: Condition[]; or?: Condition[] };
  const check = (c: Condition): boolean => matches(stored?.[c.property ?? ''], c);
  if (and) return and.every(check);
  if (or) return or.some(check);
  return true;
}

export class FakeKvs {
  private readonly tables: Tables = new Map();
  /** Plain key-value storage (outside custom entities). */
  private readonly plain = new Map<string, unknown>();
  private indexView: Tables = new Map();
  private lagging = false;
  private readonly hooks = new Map<string, (() => Promise<void>)[]>();
  private readonly failures = new Map<string, Failure[]>();
  readonly log: KvsRequestLog[] = [];

  /** Installs the fake as the transport of the real `@forge/kvs` client. */
  install(): () => void {
    const global = globalThis as { __forge_fetch__?: unknown };
    const previous = global.__forge_fetch__;
    global.__forge_fetch__ = (_target: unknown, path: string, init: { body: string }) =>
      this.handle(path, init.body);
    return () => {
      global.__forge_fetch__ = previous;
    };
  }

  /** While lagging, queries see the indexes as they were at the last sync. */
  lagIndexes(on: boolean): void {
    if (on && !this.lagging) this.indexView = this.snapshot();
    this.lagging = on;
  }

  syncIndexes(): void {
    this.indexView = this.snapshot();
  }

  /** Runs `work` once, just before the next request on `path` (for `entityName`) is applied. */
  before(path: KvsPath, work: () => Promise<void>, entityName?: string): void {
    const key = `${path}|${entityName ?? '*'}`;
    this.hooks.set(key, [...(this.hooks.get(key) ?? []), work]);
  }

  /** Fails the next request on `path`; `afterApply` stores it first and loses the response. */
  fail(path: KvsPath, failure: Partial<Failure> = {}, entityName?: string): void {
    const key = `${path}|${entityName ?? '*'}`;
    const next: Failure = { status: 500, code: 'INTERNAL_SERVER_ERROR', afterApply: false, ...failure };
    this.failures.set(key, [...(this.failures.get(key) ?? []), next]);
  }

  value(entityName: string, key: string): Value | undefined {
    const found = this.table(this.tables, entityName).get(key);
    return found && clone(found);
  }

  put(entityName: string, key: string, value: Value): void {
    this.table(this.tables, entityName).set(key, clone(value));
    if (!this.lagging) this.syncIndexes();
  }

  count(entityName: string): number {
    return this.table(this.tables, entityName).size;
  }

  private table(tables: Tables, entityName: string): Map<string, Value> {
    let found = tables.get(entityName);
    if (!found) {
      found = new Map();
      tables.set(entityName, found);
    }
    return found;
  }

  private snapshot(): Tables {
    return new Map(
      [...this.tables].map(([name, rows]) => [name, new Map([...rows].map(([k, v]) => [k, clone(v)]))]),
    );
  }

  /** Hooks and failures registered for any entity the request touches, or for every entity. */
  private take<T>(map: Map<string, T[]>, path: string, entities: readonly string[]): T | undefined {
    for (const key of [...entities.map((e) => `${path}|${e}`), `${path}|*`]) {
      const queue = map.get(key);
      if (queue && queue.length > 0) return queue.shift();
    }
    return undefined;
  }

  private async handle(rawPath: string, body: string): Promise<Response> {
    const path = rawPath.replace(/^\/api\/v1\//, '') as KvsPath;
    const request = JSON.parse(body) as Value;
    const entities = this.entitiesOf(path, request);
    this.log.push({ path, entities, bytes: body.length });
    const hook = this.take(this.hooks, path, entities);
    if (hook) await hook();
    const failure = this.take(this.failures, path, entities);
    if (failure && !failure.afterApply) return this.error(failure.status, failure.code);
    try {
      const answer = this.apply(path, request);
      if (failure) return this.error(failure.status, failure.code);
      return answer === undefined
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify(answer), { status: 200 });
    } catch (error) {
      if (error instanceof KvsFailure) return this.error(error.status, error.code);
      throw error;
    }
  }

  private entitiesOf(path: KvsPath, request: Value): string[] {
    if (path === 'get' || path === 'set') return [];
    if (path !== 'transaction') return [String(request.entityName)];
    const ops = [
      ...((request.set as Value[] | undefined) ?? []),
      ...((request.check as Value[] | undefined) ?? []),
    ];
    return [...new Set(ops.map((op) => String(op.entityName)))];
  }

  private error(status: number, code: string): Response {
    return new Response(JSON.stringify({ code, message: code }), { status });
  }

  private apply(path: KvsPath, request: Value): unknown {
    switch (path) {
      case 'get': {
        const key = String(request.key);
        if (!this.plain.has(key)) throw new KvsFailure(404, 'KEY_NOT_FOUND');
        return { key, value: clone(this.plain.get(key)) };
      }
      case 'set':
        this.plain.set(String(request.key), clone(request.value));
        return undefined;
      case 'entity/get':
        return this.get(request);
      case 'entity/set':
        this.set(request);
        return undefined;
      case 'entity/query':
        return this.query(request);
      case 'transaction':
        this.transact(request);
        return undefined;
      default:
        throw new KvsFailure(404, 'NOT_FOUND');
    }
  }

  private get(request: Value): unknown {
    const found = this.table(this.tables, String(request.entityName)).get(String(request.key));
    if (!found) throw new KvsFailure(404, 'KEY_NOT_FOUND');
    return { key: request.key, value: clone(found) };
  }

  private set(request: Value): void {
    const rows = this.table(this.tables, String(request.entityName));
    const key = String(request.key);
    const policy = (request.options as { keyPolicy?: string } | undefined)?.keyPolicy;
    if (policy === 'FAIL_IF_EXISTS' && rows.has(key)) throw new KvsFailure(409, 'KEY_CONFLICT');
    this.store(rows, key, request.value as Value);
  }

  private store(rows: Map<string, Value>, key: string, value: Value): void {
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > 240 * 1024) throw new KvsFailure(413, 'MAX_SIZE');
    rows.set(key, clone(value));
    if (!this.lagging) this.syncIndexes();
  }

  private transact(request: Value): void {
    const sets = (request.set as Value[] | undefined) ?? [];
    const checks = (request.check as Value[] | undefined) ?? [];
    const keys = [...sets, ...checks].map((op) => `${String(op.entityName)}|${String(op.key)}`);
    if (keys.length > 25) throw new KvsFailure(400, 'TOO_MANY_OPERATIONS');
    if (new Set(keys).size !== keys.length) throw new KvsFailure(400, 'DUPLICATE_KEYS');
    for (const op of [...sets, ...checks]) {
      const stored = this.table(this.tables, String(op.entityName)).get(String(op.key));
      if (!conditionsHold(stored, op.conditions)) throw new KvsFailure(409, 'CONDITIONAL_CHECK_FAILED');
    }
    for (const op of sets)
      this.store(this.table(this.tables, String(op.entityName)), String(op.key), op.value as Value);
  }

  private query(request: Value): unknown {
    const entityName = String(request.entityName);
    const byKey = request.indexName === BY_KEY;
    const index = byKey ? { partition: [], range: '' } : INDEXES[entityName]?.[String(request.indexName)];
    if (!index) throw new KvsFailure(400, 'INDEX_NOT_FOUND');
    const partition = (request.partition as unknown[] | undefined) ?? [];
    const range = request.range as Condition | undefined;
    const limit = Math.min(Number(request.limit ?? DEFAULT_QUERY_LIMIT), MAX_QUERY_LIMIT);
    const rangeOf = (key: string, v: Value): unknown => (byKey ? key : v[index.range]);
    const rows = [...this.table(this.lagging ? this.indexView : this.tables, entityName)]
      .filter(([, v]) => index.partition.every((attr, i) => v[attr] === partition[i]))
      .filter(([k, v]) => rangeOf(k, v) !== undefined)
      .filter(([k, v]) => !range || matches(rangeOf(k, v), range))
      .sort(([ka, a], [kb, b]) => compare(rangeOf(ka, a), rangeOf(kb, b)) || compare(ka, kb));
    if (request.sort === 'DESC') rows.reverse();
    const start = request.cursor === undefined ? 0 : Number(request.cursor);
    const page = rows.slice(start, start + limit);
    const end = start + page.length;
    return {
      data: page.map(([key, value]) => ({ key, value: clone(value) })),
      ...(end < rows.length ? { cursor: String(end) } : {}),
    };
  }
}
