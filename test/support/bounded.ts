import { Worker } from 'node:worker_threads';

// Runs the evaluator in a worker thread that is terminated after a deadline, so a
// non-terminating evaluation fails the test instead of hanging the suite. The worker loads the
// TypeScript sources with Node's built-in type stripping; the hook only adds the `.ts`
// extension to relative imports. The page travels as JSON text, as it does from the REST API:
// structured cloning would itself overflow on deeply nested pages. The deadline starts once the
// worker has loaded the engine, so a busy machine slows start-up without failing the bound.

const RESOLVE_HOOK = `export async function resolve(specifier, context, next) {
  if (/^\\.\\.?\\//.test(specifier) && !/\\.[a-z]+$/.test(specifier)) {
    try { return await next(specifier + '.ts', context); } catch {}
  }
  return next(specifier, context);
}`;

const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const { register } = require('node:module');
register('data:text/javascript,' + encodeURIComponent(workerData.hook));
(async () => {
  const { normalise } = await import(workerData.adf);
  const { evaluateTest } = await import(workerData.evaluate);
  parentPort.postMessage({ ready: true });
  const started = performance.now();
  const result = evaluateTest(normalise(JSON.parse(workerData.json)), workerData.test);
  parentPort.postMessage({ ok: true, ms: performance.now() - started, outcomes: result.assertions.map((a) => [a.outcome, a.reason]) });
})().catch((error) => parentPort.postMessage({ ok: false, error: String(error && error.message) }));
`;

const engine = (file: string): string => new URL(`../../src/engine/${file}`, import.meta.url).href;

/** Start-up allowance: loading the engine is not part of what the deadline measures. */
const STARTUP_MS = 9_000;

export type BoundedResult =
  | { readonly ok: true; readonly ms: number; readonly outcomes: readonly [string, string][] }
  | { readonly ok: false; readonly error: string };

/** Evaluates `test` (a parsed TestRevision) against the ADF JSON text, or reports TIMEOUT after `deadlineMs`. */
export function evaluateBounded(json: string, test: unknown, deadlineMs: number): Promise<BoundedResult> {
  return new Promise((resolve) => {
    const worker = new Worker(WORKER, {
      eval: true,
      workerData: {
        hook: RESOLVE_HOOK,
        json,
        test,
        adf: engine('adf.ts'),
        evaluate: engine('evaluate.ts'),
      },
      stderr: true,
    });
    const timeout = (): void => {
      void worker.terminate();
      resolve({ ok: false, error: 'TIMEOUT' });
    };
    let timer = setTimeout(timeout, STARTUP_MS);
    worker.on('message', (message: BoundedResult | { ready: true }) => {
      clearTimeout(timer);
      if ('ready' in message) {
        timer = setTimeout(timeout, deadlineMs);
        return;
      }
      void worker.terminate();
      resolve(message);
    });
    worker.once('error', (error: unknown) => {
      clearTimeout(timer);
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error) });
    });
  });
}
