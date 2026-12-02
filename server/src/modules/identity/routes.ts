import type { DatabaseSync } from 'node:sqlite';
import { CurrentUser, ErrorResponse, LoginRequest } from '@family-hub/shared';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyRequest } from 'fastify';
import { createLoginLimiter } from './login-limiter.js';
import { createDecoyHash, logIn } from './login.js';
import { currentUser, SESSION_COOKIE } from './session-guard.js';
import {
  deleteExpiredSessions,
  deleteSession,
  SESSION_LIFETIME_SECONDS,
} from './sessions.js';

// Used both to set and to clear the cookie, which have to match.
const cookieOptions = (request: FastifyRequest) => ({
  path: '/',
  httpOnly: true,
  sameSite: 'strict' as const,
  // True only when Fastify knows the request used HTTPS. Behind a proxy, that
  // requires the `trustProxy` setting.
  secure: request.protocol === 'https',
});

export const identityRoutes: FastifyPluginAsyncTypebox<{
  db: DatabaseSync;
}> = async (app, { db }) => {
  const decoyHash = await createDecoyHash();
  const limiter = createLoginLimiter(app);

  // Applies only to the routes in this plugin.
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  app.post(
    '/api/auth/login',
    {
      config: { public: true },
      bodyLimit: 4096,
      schema: {
        body: LoginRequest,
        response: { 200: CurrentUser, 401: ErrorResponse, 429: ErrorResponse },
      },
    },
    async (request, reply) => {
      const attempt = await limiter.reserve(request);
      if (!attempt.allowed) {
        // The password isn't checked, so even the right one is refused.
        return reply
          .code(429)
          .header('retry-after', attempt.retryAfterSeconds)
          .send({ message: 'Too many failed logins. Try again later.' });
      }

      const { username, password } = request.body;
      const login = await logIn(db, username, password, decoyHash);
      if (!login) {
        return reply.code(401).send({ message: 'Wrong username or password' });
      }
      // Only failures stay counted. Earlier ones aren't cleared: otherwise
      // logging in to one account would allow more guesses at another.
      await attempt.refund();

      // The new session replaces the one this browser had.
      const previous = request.cookies[SESSION_COOKIE];
      if (previous) deleteSession(db, previous);
      deleteExpiredSessions(db);

      reply.setCookie(SESSION_COOKIE, login.token, {
        ...cookieOptions(request),
        maxAge: SESSION_LIFETIME_SECONDS,
      });
      return { username: login.username };
    },
  );

  app.get(
    '/api/auth/me',
    { schema: { response: { 200: CurrentUser } } },
    async (request) => ({ username: currentUser(request).username }),
  );

  // Public, so that logging out also works after the session has ended, and
  // always clears the cookie.
  app.post(
    '/api/auth/logout',
    { config: { public: true } },
    async (request, reply) => {
      const token = request.cookies[SESSION_COOKIE];
      if (token) deleteSession(db, token);
      reply.clearCookie(SESSION_COOKIE, cookieOptions(request));
      return reply.code(204).send();
    },
  );
};
