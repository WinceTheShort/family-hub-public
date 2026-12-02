// STOPPING THE API.
//
// `app.close()` takes no new requests, and then waits for every connection to
// close. By itself, that can take very long:
//   - A connection that's busy when stopping starts stays open for reuse after
//     its answer, for 72 seconds with Fastify's settings.
//   - A paused download, such as a paused video, or half a request, was still
//     open after 90 seconds.
// Docker waits 10 seconds by default, and then kills the app before it has
// closed the database.
//
// With `HOST=localhost`, Fastify may start a second server for the other
// address, which this doesn't reach. The default and Docker use a number.
import type { FastifyInstance } from 'fastify';

/**
 * How long requests that are under way get to finish. Keep it well below the
 * time that Docker waits.
 */
export const CUT_AFTER_MS = 5000;

export async function stopApp(
  app: FastifyInstance,
  { cutAfterMs = CUT_AFTER_MS }: { cutAfterMs?: number } = {},
): Promise<void> {
  // A connection now closes soon after its answer has gone out, instead of
  // waiting to be used again. Node reads this when each answer ends, so it
  // works for those under way. Not 0, which means no time limit.
  app.server.keepAliveTimeout = 1;
  const cut = setTimeout(() => {
    app.log.info('Closing the connections that are still open');
    app.server.closeAllConnections();
  }, cutAfterMs);
  try {
    await app.close();
  } finally {
    clearTimeout(cut);
  }
}
