import type { FastifyServerOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDatabase } from './db.js';

describe('the Origin check', () => {
  let app: ReturnType<typeof buildApp>;

  function start(options?: FastifyServerOptions) {
    app = buildApp(
      { db: openDatabase(':memory:'), dataDir: '/unused', appDir: '/unused' },
      options,
    );
  }

  afterEach(() => app.close());

  // Logging out is a harmless POST: it answers 204 even without a session.
  const post = (headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: '/api/auth/logout', headers });

  const host = 'localhost:5173';

  it('allows a request from the app itself', async () => {
    start();

    const response = await post({ host, origin: 'http://localhost:5173' });

    expect(response.statusCode).toBe(204);
  });

  it.each([
    ['another site', 'https://evil.example'],
    ['another port', 'http://localhost:8080'],
    ['another scheme', 'https://localhost:5173'],
    ['another name for the same machine', 'http://127.0.0.1:5173'],
    ['the text "null"', 'null'],
    ['an empty header', ''],
    ['a look-alike with a user part', 'http://evil.example@localhost:5173'],
    ['a longer name', 'http://localhost:5173.evil.example'],
    ['a trailing slash', 'http://localhost:5173/'],
  ])('refuses %s', async (_, origin) => {
    start();

    const response = await post({ host, origin });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      message: 'Cross-origin request refused',
    });
    expect(response.cookies).toEqual([]);
  });

  it('refuses a request without the header', async () => {
    start();

    expect((await post({ host })).statusCode).toBe(403);
  });

  it.each([
    ['localhost:80', 'http://localhost'],
    ['192.168.1.10:3000', 'http://192.168.1.10:3000'],
    ['[::1]:3000', 'http://[::1]:3000'],
    ['Server.Local:3000', 'http://server.local:3000'],
  ])('matches the host %s with %s', async (address, origin) => {
    start();

    expect((await post({ host: address, origin })).statusCode).toBe(204);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
    'covers %s requests to routes that do not exist',
    async (method) => {
      start();

      const response = await app.inject({ method, url: '/api/anything' });

      expect(response.statusCode).toBe(403);
    },
  );

  it.each(['GET', 'HEAD', 'OPTIONS'] as const)(
    "doesn't check %s requests",
    async (method) => {
      start();

      const response = await app.inject({ method, url: '/api/health' });

      expect(response.statusCode).not.toBe(403);
    },
  );

  it('runs before the body is read', async () => {
    start();

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: 'username=alice',
    });

    // Without the check, this content type would get 415.
    expect(response.statusCode).toBe(403);
  });

  const throughProxy = {
    host: 'server.tailnet.ts.net',
    'x-forwarded-proto': 'https',
  };

  it('expects HTTPS when a trusted proxy reports it', async () => {
    start({ trustProxy: '127.0.0.1' });

    const secure = await post({
      ...throughProxy,
      origin: 'https://server.tailnet.ts.net',
    });
    const plain = await post({
      ...throughProxy,
      origin: 'http://server.tailnet.ts.net',
    });

    expect(secure.statusCode).toBe(204);
    expect(plain.statusCode).toBe(403);
  });

  it.each([
    ['no proxy is trusted', undefined],
    ['the trusted proxy is another address', '10.0.0.1'],
  ])("doesn't believe proxy headers if %s", async (_, trustProxy) => {
    start({ trustProxy });

    const response = await post({
      ...throughProxy,
      origin: 'https://server.tailnet.ts.net',
    });

    expect(response.statusCode).toBe(403);
  });

  it("can't be fooled by a made-up forwarded host", async () => {
    start();

    const response = await post({
      host,
      'x-forwarded-host': 'evil.example',
      origin: 'http://evil.example',
    });

    expect(response.statusCode).toBe(403);
  });

  it('refuses a "null" origin when a proxy reports an odd scheme', async () => {
    start({ trustProxy: '127.0.0.1' });

    const response = await post({
      host,
      'x-forwarded-proto': 'odd',
      origin: 'null',
    });

    expect(response.statusCode).toBe(403);
  });
});
