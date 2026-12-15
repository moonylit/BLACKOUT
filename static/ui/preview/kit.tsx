import '@atlaskit/css-reset';
import '@fontsource-variable/jetbrains-mono';
import '../src/styles/base.css';
import '../src/ui/shell.css';
import '../src/ui/components.css';
import '../src/ui/timeline.css';
import { view } from '@forge/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AnchorChip } from '../src/ui/AnchorChip';
import { CheckRow } from '../src/ui/CheckRow';
import { CoverageStrip } from '../src/ui/CoverageStrip';
import { EmptyState, Skeleton } from '../src/ui/EmptyState';
import { EvidenceQuote } from '../src/ui/EvidenceQuote';
import { EvidenceTrace } from '../src/ui/EvidenceTrace';
import { Facts } from '../src/ui/Facts';
import { PanelShell } from '../src/ui/PanelShell';
import { RecoveredRow, RegressionCard } from '../src/ui/RegressionCard';
import { StatusLight } from '../src/ui/StatusLight';
import { timelineOf } from '../src/ui/timeline';
import { VersionDots } from '../src/ui/VersionDots';
import { VersionTimeline } from '../src/ui/VersionTimeline';
import { pageReport } from './fixtures';

// Every component on one sheet, for visual checks in both themes and at each width.

const report = pageReport('remediation');
const TITLES = new Map(report.state.tests.map((t) => [t.testId, t.title]));
const STATUSES = ['pass', 'fail', 'gap', 'review', 'remediation', 'pending', 'none'] as const;

function Kit() {
  return (
    <PanelShell context="page" title="Components" meta="Fixture: remediation">
      <p className="bk-caption">Status lights</p>
      <div className="bk-actions">
        {STATUSES.map((s) => (
          <StatusLight key={s} status={s} label={s} />
        ))}
      </div>
      <p className="bk-caption">Anchor chips</p>
      <div className="bk-actions">
        <AnchorChip>v8</AnchorChip>
        <AnchorChip tone="fail">v9</AnchorChip>
        <AnchorChip tone="remediation" onOpen={() => undefined} openLabel="Open BLK-42">
          BLK-42
        </AnchorChip>
        <AnchorChip tone="pass">tc-drain</AnchorChip>
      </div>
      <p className="bk-caption">Version timeline</p>
      <VersionTimeline
        nodes={timelineOf(report.history.versions, report.state.latestRun)}
        titles={TITLES}
        onOpenIssue={() => undefined}
      />
      <VersionTimeline
        nodes={timelineOf(pageReport('episodes').history.versions, pageReport('episodes').state.latestRun)}
        titles={TITLES}
        onOpenIssue={() => undefined}
      />
      <p className="bk-caption">Version dots and coverage</p>
      <VersionDots
        versions={[
          { version: 5, status: 'pass' },
          { version: 6, status: 'pass' },
          { version: 7, status: 'gap' },
          { version: 8, status: 'pass' },
          { version: 9, status: 'fail' },
          { version: 10, status: 'pending' },
        ]}
      />
      <CoverageStrip
        segments={STATUSES.slice(0, 4).map((s, i) => ({ key: String(i), status: s, label: s }))}
      />
      <p className="bk-caption">Regression card</p>
      <RegressionCard
        title="Drain the payment queue"
        kind="regression"
        facts={
          <Facts
            items={[
              { label: 'Last passing version', value: 'v8' },
              { label: 'First failing version', value: 'v9' },
            ]}
          />
        }
        actions={
          <button type="button" className="bk-button--primary">
            Create remediation ticket
          </button>
        }
      >
        <p>Drain the payment queue before any restart so no captures are lost.</p>
      </RegressionCard>
      <RecoveredRow title="Drain the payment queue" version={10} regressedIn={9} />
      <p className="bk-caption">Checks</p>
      <ul className="bk-checks">
        <CheckRow status="pass" title="Restart the payments deployment" note="Matched" id="tc-restart" />
        <CheckRow status="fail" title="Drain the payment queue" note="Not found" id="tc-drain" open>
          <EvidenceTrace
            steps={[
              { key: 'src', caption: 'Source', content: <AnchorChip>BLK-31</AnchorChip> },
              {
                key: 'chk',
                caption: 'Check',
                content: <p>the page instructs the action “drain the payment queue”</p>,
              },
              { key: 'now', caption: 'In v9', status: 'fail', content: <p>Not found in the runbook.</p> },
            ]}
          />
        </CheckRow>
      </ul>
      <EvidenceQuote
        text="Drained the payment queue first so no captures were lost during the restart."
        highlight="payment queue"
        source="From the description"
      />
      <EmptyState title="No approved tests yet">
        <p>Open a runbook and add a test from the BLACKOUT byline.</p>
      </EmptyState>
      <EmptyState
        title="BLACKOUT could not load this runbook"
        tone="error"
        action={<button type="button">Try again</button>}
      />
      <Skeleton />
    </PanelShell>
  );
}

void view.theme.enable().then(() => {
  const root = document.getElementById('root');
  if (root)
    createRoot(root).render(
      <StrictMode>
        <Kit />
      </StrictMode>,
    );
});
