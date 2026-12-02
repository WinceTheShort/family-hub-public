import type { DatabaseSync } from 'node:sqlite';
import type { FastifyServerOptions } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { openDatabase } from '../../platform/db.js';
import { hashPassword } from './passwords.js';
import { SESSION_COOKIE } from './session-guard.js';
import { SESSION_LIFETIME_SECONDS } from './sessions.js';
import { resetPassword } from './users.js';

const password = 'correct horse battery';
// What a browser sends from the app's own page; `inject` uses the host localhost.
const origin = 'http://localhost';

describe('authentication routes', () => {
  let db: DatabaseSync;
  let app: ReturnType<typeof buildApp>;
  let passwordHash: string;

  beforeAll(async () => {
    passwordHash = await hashPassword(password);
  });

  function start(options?: FastifyServerOptions) {
    db = openDatabase(':memory:');
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(
      'alice',
      passwordHash,
    );
    app = buildApp({ db, dataDir: '/unused', appDir: '/unused' }, options);
  }

  beforeEach(() => start());

  // Closing the app also closes the database.
  afterEach(() => app.close());

  const login = (
    body: object = { username: 'alice', password },
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: body,
      headers: { origin, ...headers },
    });

  const cookieHeader = (token: string) => ({
    cookie: `${SESSION_COOKIE}=${token}`,
  });

  const me = (token?: string) =>
    app.inject({
      url: '/api/auth/me',
      headers: token === undefined ? {} : cookieHeader(token),
    });

  const logout = (token?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin, ...(token === undefined ? {} : cookieHeader(token)) },
    });

  const sessionCount = () =>
    db.prepare('SELECT count(*) AS n FROM sessions').get()?.n;

  async function loggedInToken(): Promise<string> {
    const response = await login();
    return response.cookies[0].value;
  }

  describe("when an account's saved hash is damaged", () => {
    // Cut short. It has no large numbers: there's no guard in this file.
    const damage = () =>
      db
        .prepare('UPDATE users SET password_hash = ?')
        .run(passwordHash.slice(0, -5));

    it('says only that something went wrong, and logs why', async () => {
      await app.close();
      const logs: string[] = [];
      start({ logger: { stream: { write: (line) => logs.push(line) } } });
      damage();

      const response = await login();

      expect(response.statusCode).toBe(500);
      expect(response.json()).toStrictEqual({
        message: 'Something went wrong on the server',
      });
      expect(response.cookies).toEqual([]);
      expect(sessionCount()).toBe(0);
      const log = logs.join('');
      expect(log).toContain('Resetting that password replaces it');
      expect(log).not.toContain(passwordHash.split('$')[4]);
      expect(log).not.toContain(password);
    });

    it('works again once the password is reset', async () => {
      damage();
      await resetPassword(db, 'alice', 'a new password for alice');

      const response = await login({
        username: 'alice',
        password: 'a new password for alice',
      });

      expect(response.statusCode).toBe(200);
    });

    it('leaves other accounts working', async () => {
      db.prepare(
        'INSERT INTO users (username, password_hash) VALUES (?, ?)',
      ).run('bob', passwordHash);
      db.prepare("UPDATE users SET password_hash = 'x' WHERE username = ?").run(
        'alice',
      );

      expect((await login()).statusCode).toBe(500);
      expect((await login({ username: 'bob', password })).statusCode).toBe(200);
    });
  });

  it('logs in and sets a protected cookie', async () => {
    const response = await login();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ username: 'alice' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.cookies).toEqual([
      {
        name: SESSION_COOKIE,
        value: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        path: '/',
        httpOnly: true,
        sameSite: 'Strict',
        maxAge: SESSION_LIFETIME_SECONDS,
      },
    ]);
  });

  it('marks the cookie Secure when a trusted proxy reports HTTPS', async () => {
    await app.close();
    start({ trustProxy: true });

    // A browser leaves the default port out of Host. `inject` would send
    // `localhost:80`, which over HTTPS isn't the default.
    const response = await login(undefined, {
      host: 'localhost',
      'x-forwarded-proto': 'https',
      origin: 'https://localhost',
    });

    expect(response.cookies[0].secure).toBe(true);
  });

  it("doesn't believe that header without a trusted proxy", async () => {
    const response = await login(undefined, { 'x-forwarded-proto': 'https' });

    expect(response.cookies[0].secure).toBeUndefined();
  });

  it('answers a wrong password and an unknown user the same way', async () => {
    const wrong = await login({ username: 'alice', password: 'wrong' });
    const unknown = await login({ username: 'ghost', password: 'wrong' });

    for (const response of [wrong, unknown]) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        message: 'Wrong username or password',
      });
      expect(response.cookies).toEqual([]);
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect({ ...unknown.headers, date: '' }).toEqual({
      ...wrong.headers,
      date: '',
    });
  });

  it('says who is logged in', async () => {
    const response = await me(await loggedInToken());

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ username: 'alice' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 401 without a cookie', async () => {
    const response = await me();

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ message: 'Not logged in' });
    expect(response.cookies).toEqual([]);
  });

  // A late 401 mustn't delete the cookie that a newer login has set.
  it.each(['', 'made-up'])(
    'leaves the cookie %j alone when answering 401',
    async (value) => {
      const response = await me(value);

      expect(response.statusCode).toBe(401);
      expect(response.cookies).toEqual([]);
    },
  );

  it('logs out, after which the old cookie is useless', async () => {
    const token = await loggedInToken();

    const response = await logout(token);

    expect(response.statusCode).toBe(204);
    expect(response.cookies).toMatchObject([
      { name: SESSION_COOKIE, value: '', path: '/', expires: new Date(0) },
    ]);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(sessionCount()).toBe(0);
    expect((await me(token)).statusCode).toBe(401);
  });

  it("doesn't let another site log the user out", async () => {
    const token = await loggedInToken();

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { origin: 'https://evil.example', ...cookieHeader(token) },
    });

    expect(response.statusCode).toBe(403);
    expect((await me(token)).statusCode).toBe(200);
  });

  it.each([undefined, 'made-up'])(
    'accepts a logout with the cookie %j',
    async (value) => {
      expect((await logout(value)).statusCode).toBe(204);
    },
  );

  it("replaces the browser's old session when it logs in again", async () => {
    const first = await loggedInToken();

    const response = await login(undefined, cookieHeader(first));

    expect(sessionCount()).toBe(1);
    expect((await me(first)).statusCode).toBe(401);
    expect((await me(response.cookies[0].value)).statusCode).toBe(200);
  });

  it('keeps the old session if the new login fails', async () => {
    const token = await loggedInToken();

    await login({ username: 'alice', password: 'wrong' }, cookieHeader(token));

    expect((await me(token)).statusCode).toBe(200);
  });

  it('never adopts a token sent by the browser', async () => {
    const response = await login(undefined, cookieHeader('chosen-by-attacker'));

    expect(response.cookies[0].value).not.toBe('chosen-by-attacker');
    expect((await me('chosen-by-attacker')).statusCode).toBe(401);
  });

  it('removes expired sessions when someone logs in', async () => {
    await loggedInToken();
    db.exec('UPDATE sessions SET expires_at = unixepoch() - 1');

    await login();

    expect(sessionCount()).toBe(1);
  });

  it.each([
    ['a missing password', { username: 'alice' }],
    ['a number as the username', { username: 1, password }],
    ['a list as the password', { username: 'alice', password: [password] }],
    ['a long username', { username: 'a'.repeat(33), password }],
    ['a long password', { username: 'alice', password: 'a'.repeat(1025) }],
  ])('rejects %s', async (_, body) => {
    const response = await login(body);

    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain(password);
    expect(sessionCount()).toBe(0);
  });

  it.each([
    ['text/plain', 400],
    ['application/x-www-form-urlencoded', 415],
    ['multipart/form-data; boundary=x', 415],
  ])('rejects a %s body', async (type, status) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin, 'content-type': type },
      payload: JSON.stringify({ username: 'alice', password }),
    });

    expect(response.statusCode).toBe(status);
    expect(sessionCount()).toBe(0);
  });

  it('rejects a large request body', async () => {
    const response = await login({
      username: 'alice',
      password,
      padding: 'a'.repeat(5000),
    });

    expect(response.statusCode).toBe(413);
  });
});
