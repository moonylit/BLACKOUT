import { afterEach, expect, test, vi } from 'vitest';
import { handler } from './privacy';
import { redactHistory } from '../services/redactHistory';
import { privacySweep } from '../services/privacy';

vi.mock('@forge/api', () => ({
  getAppContext: () => ({ installationAri: { installationId: 'runtime-installation' } }),
  privacy: {},
}));
vi.mock('../services/redactHistory', () => ({ redactHistory: vi.fn(() => Promise.resolve('skip')) }));
vi.mock('../services/privacy', () => ({ privacySweep: vi.fn(), cleanHistory: vi.fn() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

test('queue bodies cannot authorize redaction or override the installation', async () => {
  const invoke: (event: unknown) => Promise<void> = handler;
  vi.stubEnv('BLACKOUT_REDACTION', undefined);
  await invoke({ installation: 'caller', revision: 1 });
  expect(redactHistory).not.toHaveBeenCalled();
  vi.stubEnv('BLACKOUT_REDACTION', JSON.stringify({ revision: 2 }));
  await invoke({ installation: 'caller', revision: 1 });
  expect(redactHistory).toHaveBeenCalledExactlyOnceWith(
    { revision: 2 },
    'runtime-installation',
    expect.any(Number),
  );
});
test('invalid operator configuration fails closed without interrupting reporting', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubEnv('BLACKOUT_REDACTION', 'malformed synthetic input');
  await handler();
  expect(redactHistory).not.toHaveBeenCalled();
  expect(privacySweep).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledExactlyOnceWith('Historical redaction requires review');
});
