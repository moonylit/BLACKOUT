import { useEffect, useState } from 'react';
import type { RunbookListItem } from '../../../src/domain/records';
import { call, messageOf } from './api';

// Global page: runbooks the user can view, with their latest health.

export function Overview() {
  const [items, setItems] = useState<RunbookListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<RunbookListItem[]>('listRunbooks')
      .then(setItems)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, []);

  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p>Loading…</p>;
  return (
    <main>
      <h1>Runbooks</h1>
      {items.length === 0 ? (
        <p>No runbooks with tests yet. Open a runbook page and add a test from the BLACKOUT byline.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Runbook</th>
              <th>Status</th>
              <th>Passed</th>
              <th>Failed</th>
              <th>Review</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.pageId}>
                <td>{r.title}</td>
                <td>{r.status}</td>
                <td>{r.health.pass}</td>
                <td>{r.health.fail}</td>
                <td>{r.health.review}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
