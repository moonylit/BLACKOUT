import { invoke } from '@forge/bridge';
import { z } from 'zod';

// Resolver calls. Every response uses the { ok, data } / { ok, error } envelope; errors carry
// a message that is safe to show.

const EnvelopeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
]);

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(name: string, payload?: Record<string, unknown>): Promise<T> {
  const parsed = EnvelopeSchema.safeParse(await invoke(name, payload));
  if (!parsed.success) throw new ApiError('INVALID_RESPONSE', 'BLACKOUT returned an unexpected response.');
  if (!parsed.data.ok) throw new ApiError(parsed.data.error.code, parsed.data.error.message);
  return parsed.data.data as T;
}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong. Try again.';
