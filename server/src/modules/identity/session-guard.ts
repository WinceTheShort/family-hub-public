import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { findSessionUser, type SessionUser } from './sessions.js';

// Specific, because browsers share cookies between all ports of a host.
export const SESSION_COOKIE = 'family_hub_session';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Set on a route that works without a session. */
    public?: boolean;
  }

  interface FastifyRequest {
    /** Who is logged in. Null on public routes. */
    user: SessionUser | null;
  }
}

/**
 * Refuses every request without a valid session, unless its route is declared
 * public with `config: { public: true }`. That includes unknown URLs.
 *
 * Needs the cookie plugin to be registered before this is called.
 */
export function requireSessions(app: FastifyInstance, db: DatabaseSync): void {
  app.decorateRequest('user', null);
  // `onRequest` runs before the body is read.
  app.addHook('onRequest', async (request, reply) => {
    // This is the setting of the route Fastify matched. Deciding by the URL's
    // text could disagree with how the router reads it.
    if (request.routeOptions.config?.public === true) return;

    const token = request.cookies[SESSION_COOKIE];
    const user = token ? findSessionUser(db, token) : undefined;
    if (!user) {
      // The cookie is left alone. A late answer to a request with an old token
      // could otherwise delete the cookie that a newer login has set.
      return reply
        .code(401)
        .header('cache-control', 'no-store')
        .send({ message: 'Not logged in' });
    }
    request.user = user;
  });
}

/** The logged-in user. Only for routes that aren't public. */
export function currentUser(request: FastifyRequest): SessionUser {
  if (!request.user) {
    throw new Error('currentUser() was called on a public route');
  }
  return request.user;
}
