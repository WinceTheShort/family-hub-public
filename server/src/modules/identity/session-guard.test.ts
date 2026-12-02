import type { DatabaseSync } from 'node:sqlite';
import type { InjectOptions, RouteOptions } from 'fastify';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildApp } from '../../app.js';
import { openDatabase } from '../../platform/db.js';
import { hashPassword } from './passwords.js';
import { currentUser, SESSION_COOKIE } from './session-guard.js';
import { createSession, deleteSession } from './sessions.js';
import { resetPassword } from './users.js';

// Every route that works without a session. Think twice before adding to it.
const PUBLIC_ROUTES = [
  'GET /api/health',
  'HEAD /api/health',
  'POST /api/auth/login',
  'POST /api/auth/logout',
];

// What a browser sends from the app's own page; `inject` uses the host localhost.
const origin = 'http://localhost';

const names = (routes: RouteOptions[]) =>
  routes
    .flatMap((route) =>
      [route.method].flat().map((method) => `${method} ${route.url}`),
    )
    .sort();

describe('the session check', () => {
  let db: DatabaseSync;
  let app: ReturnType<typeof buildApp>;
  let routes: RouteOptions[];
  let passwordHash: string;
  let userId: number;
  let token: string;

  beforeAll(async () => {
    passwordHash = await hashPassword('correct horse battery');
  });

  // Stands for any route added later: it says nothing about sessions.
  const handler = vi.fn();

  beforeEach(() => {
    db = openDatabase(':memory:');
    // Not the first ID, so that a test can't get it right by accident.
    db.prepare(
      'INSERT INTO users (id, username, password_hash) VALUES (7, ?, ?)',
    ).run('alice', passwordHash);
    userId = 7;
    token = createSession(db, userId, passwordHash) as string;

    app = buildApp({ db, dataDir: '/unused', appDir: '/unused' });
    // The app's own routes are only registered once it starts, so this sees all
    // of them.
    routes = [];
    app.addHook('onRoute', (route) => {
      routes.push(route);
    });

    handler.mockReset();
    handler.mockImplementation(async (request) => currentUser(request));
    // In a plugin, like the routes of every module.
    app.register(async (module) => {
      module.get('/api/test/plain', handler);
      module.post('/api/test/plain', handler);
      module.get(
        '/api/test/not-public',
        { config: { public: false } },
        handler,
      );
      module.get(
        '/api/test/mistyped',
        { config: { public: 'true' as unknown as boolean } },
        handler,
      );
      module.get(
        '/api/test/public-user',
        { config: { public: true } },
        handler,
      );
    });
  });

  // Closing the app also closes the database.
  afterEach(() => app.close());

  const withToken = (value: string) => ({
    cookie: `${SESSION_COOKIE}=${value}`,
  });

  const get = (url: string, headers: Record<string, string> = {}) =>
    app.inject({ url, headers });

  function expectRefused(response: Awaited<ReturnType<typeof get>>) {
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ message: 'Not logged in' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.cookies).toEqual([]);
  }

  it("has no public routes except the ones listed, apart from the test's", async () => {
    await app.ready();

    const open = routes.filter(
      (route) =>
        route.config?.public === true && !route.url.startsWith('/api/test/'),
    );

    expect(names(open)).toEqual(PUBLIC_ROUTES);
  });

  it('refuses every other route without a session', async () => {
    await app.ready();

    const closed = names(routes.filter((r) => r.config?.public !== true));
    // Guards against the loop below having nothing to check.
    expect(closed).toContain('GET /api/auth/me');
    expect(closed).toContain('HEAD /api/auth/me');
    expect(closed).toContain('POST /api/test/plain');

    for (const name of closed) {
      const [method, url] = name.split(' ');
      const response = await app.inject({
        method: method as InjectOptions['method'],
        url,
        headers: { origin },
      });
      expect(response.statusCode, name).toBe(401);
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('gives a protected route the logged-in user', async () => {
    const response = await get('/api/test/plain', withToken(token));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: userId, username: 'alice' });
  });

  it("doesn't carry a user over to the next request", async () => {
    await get('/api/test/plain', withToken(token));

    expectRefused(await get('/api/test/plain'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('finds the session cookie among other cookies', async () => {
    const response = await get('/api/test/plain', {
      cookie: `theme=dark; ${SESSION_COOKIE}=${token}; other=1`,
    });

    expect(response.statusCode).toBe(200);
  });

  it.each<[string, () => void | Promise<void>, (() => string)?]>([
    ['is made up', () => {}, () => 'made-up'],
    ['is empty', () => {}, () => ''],
    [
      'has expired',
      () => db.exec('UPDATE sessions SET expires_at = unixepoch()'),
    ],
    ['was logged out', () => deleteSession(db, token)],
    [
      'ended with a password reset',
      () => resetPassword(db, 'alice', 'a completely new password'),
    ],
  ])('refuses a session that %s', async (_, end, value = () => token) => {
    await end();

    expectRefused(await get('/api/test/plain', withToken(value())));
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses a request without a cookie', async () => {
    expectRefused(await get('/api/test/plain'));
    expect(handler).not.toHaveBeenCalled();
  });

  it('only accepts the token in the session cookie', async () => {
    const attempts: Record<string, string>[] = [
      { cookie: `session=${token}` },
      { authorization: `Bearer ${token}` },
    ];

    for (const headers of attempts) {
      expectRefused(await get('/api/test/plain', headers));
    }
    expectRefused(await get(`/api/test/plain?${SESSION_COOKIE}=${token}`));
  });

  it.each(['/api/test/not-public', '/api/test/mistyped'])(
    'protects %s, because only the value true opens a route',
    async (url) => {
      expectRefused(await get(url));
    },
  );

  it('fails if a public route asks for the user', async () => {
    const response = await get('/api/test/public-user', withToken(token));

    expect(response.statusCode).toBe(500);
    // The error's own message stays on the server.
    expect(response.json()).toEqual({
      message: 'Something went wrong on the server',
    });
  });

  it('protects HEAD requests', async () => {
    const anonymous = await app.inject({
      method: 'HEAD',
      url: '/api/test/plain',
    });
    const loggedIn = await app.inject({
      method: 'HEAD',
      url: '/api/test/plain',
      headers: withToken(token),
    });

    expect(anonymous.statusCode).toBe(401);
    expect(loggedIn.statusCode).toBe(200);
  });

  it.each([
    ['an unknown API URL', 'GET', '/api/nothing'],
    ['an unknown URL outside the API', 'GET', '/nothing'],
    ['the wrong method', 'GET', '/api/auth/login'],
    ['an OPTIONS request', 'OPTIONS', '/api/test/plain'],
  ] as const)('shows %s only to someone logged in', async (_, method, url) => {
    const anonymous = await app.inject({ method, url });
    const loggedIn = await app.inject({
      method,
      url,
      headers: withToken(token),
    });

    expectRefused(anonymous);
    expect(loggedIn.statusCode).toBe(404);
  });

  it('decides by the matched route, however the URL is written', async () => {
    // %65 is the letter e, and %61 is the letter a.
    expectRefused(await get('/api/auth/m%65'));
    expect((await get('/api/he%61lth')).statusCode).toBe(200);
    expectRefused(await get('/api/health/../auth/me'));
    expectRefused(await get('/api/test/plain?config[public]=true'));
  });

  it('refuses before reading the body', async () => {
    const send = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: '/api/test/plain',
        headers: { origin, 'content-type': 'application/json', ...headers },
        payload: '{ not json',
      });

    expectRefused(await send({}));
    // With a session, the body is read and found to be broken.
    expect((await send(withToken(token))).statusCode).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });

  it('comes after the Origin check', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/test/plain',
      headers: { origin: 'https://evil.example' },
    });

    expect(response.statusCode).toBe(403);
  });

  it('leaves public routes working with a dead cookie', async () => {
    const dead = withToken('made-up');

    const health = await get('/api/health', dead);
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin, ...dead },
      payload: { username: 'alice', password: 'correct horse battery' },
    });

    expect(health.statusCode).toBe(200);
    expect(login.statusCode).toBe(200);
  });
});
