import type { LoginRequest } from '@family-hub/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';

// How many logins may fail in each window. Windows are fixed, starting at the
// first attempt, so one address can add up to two windows' worth to a single
// username window. Keeping the username limit more than twice the address limit
// means that one address alone can't block an account.
export const MAX_FAILURES_PER_ADDRESS = 10;
export const MAX_FAILURES_PER_USERNAME = 30;
export const LIMIT_WINDOW_MS = 15 * 60 * 1000;

export type LoginAttempt =
  /** `refund` takes the attempt back out of the counts. */
  | { allowed: true; refund: () => Promise<void> }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Limits failed logins per client address and per username. The counts are kept
 * in memory. Needs the `@fastify/rate-limit` plugin to be registered.
 */
export function createLoginLimiter(
  app: Pick<FastifyInstance, 'createRateLimit'>,
) {
  const timeWindow = LIMIT_WINDOW_MS;
  // Each call that is given options gets counters of its own. The default key
  // is the client's address, with IPv6 addresses grouped by their first 64 bits.
  const byAddress = app.createRateLimit({
    max: MAX_FAILURES_PER_ADDRESS,
    timeWindow,
  });
  const byUsername = app.createRateLimit({
    max: MAX_FAILURES_PER_USERNAME,
    timeWindow,
    // Unknown names are counted too, so the limit doesn't reveal which exist.
    keyGenerator: (request) => (request.body as LoginRequest).username,
  });

  return {
    /**
     * Counts an attempt. This must happen before the password is checked:
     * otherwise many requests at once could all pass before any was counted.
     * Needs a validated login request.
     */
    async reserve(request: FastifyRequest): Promise<LoginAttempt> {
      // The address comes first. If it's over its limit, the attempt doesn't
      // count against the username.
      for (const count of [byAddress, byUsername]) {
        const result = await count(request);
        // `isAllowed` only means that the key is on an allow list.
        if (!result.isAllowed && result.isExceeded) {
          return { allowed: false, retryAfterSeconds: result.ttlInSeconds };
        }
      }

      return {
        allowed: true,
        async refund() {
          await byAddress(request, { refund: true });
          await byUsername(request, { refund: true });
        },
      };
    },
  };
}
