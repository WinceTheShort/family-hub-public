import type { FastifyReply, FastifyRequest } from 'fastify';

// Requests with these methods aren't checked, so they must never change data.
const UNCHECKED_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses a request that could change data unless its `Origin` header names the
 * app itself. Browsers set that header to the page which sent the request, and
 * page scripts can't change it. A missing header is refused too.
 */
export async function checkOrigin(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (UNCHECKED_METHODS.has(request.method)) return;

  const { origin } = request.headers;
  const expected = ownOrigin(request);
  // The header is compared as sent. Parsing it would let through look-alikes:
  // `http://evil.example@localhost` parses as `http://localhost`.
  if (expected !== undefined && origin === expected) return;

  request.log.warn({ origin, expected }, 'Refused by the Origin check');
  return reply.code(403).send({ message: 'Cross-origin request refused' });
}

/**
 * The app's origin as this request used it, written the way browsers write it.
 * Behind a trusted proxy, the scheme comes from the proxy's headers.
 */
function ownOrigin({ protocol, host }: FastifyRequest): string | undefined {
  // The origin of a URL with another scheme can be the text "null", which some
  // browsers also send as a header.
  if (protocol !== 'http' && protocol !== 'https') return undefined;
  try {
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    return undefined;
  }
}
