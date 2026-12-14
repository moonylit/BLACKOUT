import { Worker } from 'node:worker_threads';

// Runs the evaluator in a worker thread that is terminated after a deadline, so a
// non-terminating evaluation fails the test instead of hanging the suite. The worker loads the
// TypeScript sources with Node's built-in type stripping; the hook only adds the `.ts`
// extension to relative imports. The page travels as JSON text, as it does from the REST API:
// structured cloning would itself overflow on deeply nested pages.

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
  const started = performance.now();
  const result = evaluateTest(normalise(JSON.parse(workerData.json)), workerData.test);
  parentPort.postMessage({ ok: true, ms: performance.now() - started, outcomes: result.assertions.map((a) => [a.outcome, a.reason]) });
})().catch((error) => parentPort.postMessage({ ok: false, error: String(error && error.message) }));
`;

const engine = (file: string): string => new URL(`../../src/engine/${file}`, import.meta.url).href;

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
    const timer = setTimeout(() => {
      void worker.terminate();
      resolve({ ok: false, error: 'TIMEOUT' });
    }, deadlineMs);
    worker.once('message', (message: BoundedResult) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(message);
    });
    worker.once('error', (error: unknown) => {
      clearTimeout(timer);
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error) });
    });
  });
}
