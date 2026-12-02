// What every call to the API shares.

// Without a limit, a request that never gets an answer would spin forever.
const TIMEOUT_MS = 15_000;

/** The server answered, but not with success. */
export class ApiError extends Error {
  readonly status: number;
  /** From the `Retry-After` header, if there was one. */
  readonly retryAfterSeconds: number | undefined;

  constructor(response: Response) {
    super(`The server answered ${response.status}`);
    this.status = response.status;
    const retryAfter = Number(response.headers.get('retry-after') ?? NaN);
    this.retryAfterSeconds = Number.isFinite(retryAfter)
      ? retryAfter
      : undefined;
  }
}

// The browser sends the session cookie and the `Origin` header by itself.
export const call = (path: string, init?: RequestInit) =>
  fetch(path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
