import type { FastifyServerOptions } from 'fastify';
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
import {
  LIMIT_WINDOW_MS,
  MAX_FAILURES_PER_ADDRESS,
  MAX_FAILURES_PER_USERNAME,
} from './login-limiter.js';
import { hashPassword, verifyPassword } from './passwords.js';
import { SESSION_COOKIE } from './session-guard.js';

// The real functions, wrapped so that password checks can be counted.
vi.mock('./passwords.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./passwords.js')>();
  return { ...original, verifyPassword: vi.fn(original.verifyPassword) };
});

const password = 'correct horse battery';
const minute = 60 * 1000;

interface Options {
  username?: string;
  correct?: boolean;
  from?: string;
  headers?: Record<string, string>;
}

describe('login rate limits', () => {
  let app: ReturnType<typeof buildApp>;
  let passwordHash: string;
  let now: number;

  beforeAll(async () => {
    passwordHash = await hashPassword(password);
  });

  function start(options?: FastifyServerOptions) {
    const db = openDatabase(':memory:');
    for (const username of ['alice', 'carol']) {
      db.prepare(
        'INSERT INTO users (username, password_hash) VALUES (?, ?)',
      ).run(username, passwordHash);
    }
    app = buildApp({ db, dataDir: '/unused', appDir: '/unused' }, options);
  }

  beforeEach(() => {
    // Only the clock is faked, so the tests can move through the windows.
    vi.useFakeTimers({ toFake: ['Date'] });
    now = Date.now();
    start();
    vi.mocked(verifyPassword).mockClear();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  const at = (elapsedMs: number) => vi.setSystemTime(now + elapsedMs);

  const login = ({
    username = 'alice',
    correct = false,
    from = '192.168.1.10',
    headers = {},
  }: Options = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: from,
      headers: { origin: 'http://localhost', ...headers },
      payload: { username, password: correct ? password : 'wrong' },
    });

  /** Makes attempts one after another and returns their status codes. */
  async function attempts(count: number, options?: Options) {
    const statuses: number[] = [];
    for (let i = 0; i < count; i++) {
      statuses.push((await login(options)).statusCode);
    }
    return statuses;
  }

  const times = (count: number, status: number) =>
    Array<number>(count).fill(status);

  const useUp = (options?: Options) =>
    attempts(MAX_FAILURES_PER_ADDRESS, options);

  it('uses the agreed limits', () => {
    expect(MAX_FAILURES_PER_ADDRESS).toBe(10);
    expect(MAX_FAILURES_PER_USERNAME).toBe(30);
    expect(LIMIT_WINDOW_MS).toBe(15 * minute);
  });

  it('refuses an address after 10 failures and says when to retry', async () => {
    expect(await useUp()).toEqual(times(10, 401));

    const response = await login();

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({
      message: 'Too many failed logins. Try again later.',
    });
    expect(response.headers['retry-after']).toBe('900');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('refuses even the right password, without checking it', async () => {
    await useUp();

    const response = await login({ correct: true });

    expect(response.statusCode).toBe(429);
    expect(response.cookies).toEqual([]);
    expect(verifyPassword).toHaveBeenCalledTimes(10);
  });

  it("doesn't affect other addresses", async () => {
    await useUp();

    expect(
      (await login({ correct: true, from: '192.168.1.11' })).statusCode,
    ).toBe(200);
  });

  it('allows attempts again after the window, however often one retried', async () => {
    await useUp();
    at(14 * minute);
    await attempts(20);

    at(15 * minute - 1000);
    const early = await login({ correct: true });
    expect(early.statusCode).toBe(429);
    expect(early.headers['retry-after']).toBe('1');

    at(15 * minute);
    expect((await login({ correct: true })).statusCode).toBe(200);
  });

  it("doesn't count successful logins", async () => {
    expect(await attempts(35, { correct: true })).toEqual(times(35, 200));
    expect(await useUp()).toEqual(times(10, 401));
  });

  it('keeps earlier failures after a successful login to another account', async () => {
    await attempts(9, { username: 'carol' });
    expect((await login({ username: 'alice', correct: true })).statusCode).toBe(
      200,
    );

    expect(await attempts(2, { username: 'carol' })).toEqual([401, 429]);
  });

  /** 30 failures for one name, from three addresses in the given block. */
  async function useUpUsername(username: string, block = '10.0.0') {
    for (const host of [1, 2, 3]) {
      const from = `${block}.${host}`;
      expect(await useUp({ username, from })).toEqual(times(10, 401));
    }
  }

  it('refuses a username after 30 failures from several addresses', async () => {
    await useUpUsername('alice');

    const from = '10.0.0.4';
    expect((await login({ correct: true, from })).statusCode).toBe(429);
    expect(
      (await login({ username: 'carol', correct: true, from })).statusCode,
    ).toBe(200);
  });

  it('treats an unknown username like a real one', async () => {
    await useUpUsername('alice');
    const real = await login({ from: '10.0.0.4' });
    await useUpUsername('ghost', '10.0.1');
    const unknown = await login({ username: 'ghost', from: '10.0.1.4' });

    expect(unknown.statusCode).toBe(429);
    expect(unknown.body).toBe(real.body);
    expect({ ...unknown.headers, date: '' }).toEqual({
      ...real.headers,
      date: '',
    });
  });

  it("doesn't count refused attempts against the username", async () => {
    await attempts(50, { from: '10.0.0.1' });

    expect(await useUp({ from: '10.0.0.2' })).toEqual(times(10, 401));
  });

  it("can't have an account blocked by one address, even across windows", async () => {
    // The worst case: the end of one address window and the start of the next
    // both fall inside one username window.
    await login({ username: 'someone-else' });
    at(15 * minute - 1000);
    expect(await attempts(9)).toEqual(times(9, 401));
    at(15 * minute);
    expect(await attempts(30)).toEqual([...times(10, 401), ...times(20, 429)]);

    const response = await login({ correct: true, from: '192.168.1.11' });

    expect(response.statusCode).toBe(200);
  });

  it("doesn't count malformed requests", async () => {
    for (let i = 0; i < 20; i++) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '192.168.1.10',
        headers: { origin: 'http://localhost' },
        payload: { username: 'alice' },
      });
      expect(response.statusCode).toBe(400);
    }

    expect(await useUp()).toEqual(times(10, 401));
  });

  it("doesn't count requests refused by the Origin check", async () => {
    await attempts(20, { headers: { origin: 'https://evil.example' } });

    expect(await useUp()).toEqual(times(10, 401));
  });

  const statusCounts = async (requests: ReturnType<typeof login>[]) => {
    const counts: Record<number, number> = {};
    for (const { statusCode } of await Promise.all(requests)) {
      counts[statusCode] = (counts[statusCode] ?? 0) + 1;
    }
    return counts;
  };

  it('holds the address limit when many attempts arrive at once', async () => {
    const counts = await statusCounts(
      Array.from({ length: 40 }, () => login()),
    );

    expect(counts).toEqual({ 401: 10, 429: 30 });
    expect(verifyPassword).toHaveBeenCalledTimes(10);
  });

  it('holds the username limit when many addresses try at once', async () => {
    const counts = await statusCounts(
      Array.from({ length: 60 }, (_, i) => login({ from: `10.0.0.${i}` })),
    );

    expect(counts).toEqual({ 401: 30, 429: 30 });
    expect(verifyPassword).toHaveBeenCalledTimes(30);
  });

  it('leaves existing sessions working', async () => {
    const token = (await login({ correct: true })).cookies[0].value;
    await useUp();

    const response = await app.inject({
      url: '/api/auth/me',
      remoteAddress: '192.168.1.10',
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    });

    expect(response.statusCode).toBe(200);
  });

  it("doesn't limit other routes", async () => {
    for (let i = 0; i < 40; i++) {
      expect((await app.inject('/api/health')).statusCode).toBe(200);
    }
  });

  it('counts IPv6 addresses that share their first 64 bits together', async () => {
    await useUp({ from: '2001:db8:1:2::1' });

    expect((await login({ from: '2001:db8:1:2:ffff::9' })).statusCode).toBe(
      429,
    );
    expect((await login({ from: '2001:db8:1:3::1' })).statusCode).toBe(401);
  });

  describe('behind a proxy', () => {
    const proxy = '127.0.0.1';
    const forwarded = (value: string) => ({
      from: proxy,
      headers: { 'x-forwarded-for': value },
    });

    async function restart(options: FastifyServerOptions) {
      await app.close();
      start(options);
    }

    it('gives each client of a trusted proxy its own allowance', async () => {
      await restart({ trustProxy: proxy });
      await useUp(forwarded('100.64.0.5'));

      expect((await login(forwarded('100.64.0.5'))).statusCode).toBe(429);
      expect((await login(forwarded('100.64.0.6'))).statusCode).toBe(401);
    });

    it('ignores addresses a client adds in front of its own', async () => {
      await restart({ trustProxy: proxy });

      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        const options = forwarded(`203.0.113.${i}, 100.64.0.5`);
        statuses.push((await login(options)).statusCode);
      }

      expect(statuses).toEqual([...times(10, 401), 429, 429]);
    });

    it("doesn't give a new allowance for a header from an untrusted sender", async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        statuses.push((await login(forwarded(`203.0.113.${i}`))).statusCode);
      }

      expect(statuses).toEqual([...times(10, 401), 429, 429]);
    });
  });
});
