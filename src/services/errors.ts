// Errors that resolvers turn into user-facing messages. Messages never contain page content.

export type ServiceErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'INVALID' | 'UNAVAILABLE';

export class ServiceError extends Error {
  constructor(
    readonly code: ServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

/** A dependency failed in a way that is worth retrying later (HTTP 429 or 5xx). */
export class TransientError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(`transient failure (HTTP ${String(status)})`);
    this.name = 'TransientError';
  }
}

export const isTransientStatus = (status: number): boolean => status === 429 || status >= 500;
