import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyBaseLogger, InjectOptions, RouteOptions } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { hashPassword } from '../modules/identity/passwords.js';
import { SESSION_COOKIE } from '../modules/identity/session-guard.js';
import { createSession } from '../modules/identity/sessions.js';
import { createDataDisk } from './data-disk.js';
import { openDatabase } from './db.js';

const MARKER = '.family-hub-disk';

// Every protected route that works without the data disk. Anything else has to
// answer 503: think twice before adding to this.
const WORKS_WITHOUT_DISK = [
  'GET /api/auth/me',
  'GET /api/data-disk',
  'HEAD /api/auth/me',
  'HEAD /api/data-disk',
];

let dataDir: string;
const mount = () => writeFileSync(join(dataDir, MARKER), '');
const unmount = () => rmSync(join(dataDir, MARKER), { recursive: true });

beforeEach(() => {
  dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
});

afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

describe('looking for the data disk', () => {
  const log = { info: vi.fn(), warn: vi.fn() };
  const check = (marker: string | undefined = MARKER, folder = dataDir) => {
    const disk = createDataDisk(folder, marker);
    return () => disk.isAvailable(log as unknown as FastifyBaseLogger);
  };

  beforeEach(() => vi.clearAllMocks());

  it('finds the disk by its marker', async () => {
    mount();

    expect(await check()()).toBe(true);
  });

  // An empty folder is what's left behind when the disk isn't mounted.
  it('misses it in an empty folder', async () => {
    expect(await check()()).toBe(false);
  });

  it("isn't satisfied with folders that look like the family's", async () => {
    mkdirSync(join(dataDir, 'people'));
    mkdirSync(join(dataDir, 'shared'));

    expect(await check()()).toBe(false);
  });

  it('only takes a plain file as the marker', async () => {
    mkdirSync(join(dataDir, MARKER));
    expect(await check()()).toBe(false);

    unmount();
    writeFileSync(join(dataDir, 'other'), '');
    symlinkSync(join(dataDir, 'other'), join(dataDir, MARKER));
    expect(await check()()).toBe(false);
  });

  it.each(['missing', 'a-file'])(
    'misses it if the data folder is %s',
    async (name) => {
      writeFileSync(join(dataDir, 'a-file'), '');

      expect(await check(MARKER, join(dataDir, name))()).toBe(false);
    },
  );

  it('checks nothing without a marker', async () => {
    const disk = createDataDisk(join(dataDir, 'missing'), undefined);

    expect(await disk.isAvailable(log as unknown as FastifyBaseLogger)).toBe(
      true,
    );
  });

  it('looks every time, and logs each change once', async () => {
    const isAvailable = check();

    const answers = [];
    for (const change of [null, null, mount, null, unmount, null]) {
      change?.();
      answers.push(await isAvailable());
    }

    expect(answers).toEqual([false, false, true, true, false, false]);
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenCalledWith(
      { problem: 'ENOENT', marker: MARKER },
      'The data disk is not available',
    );
    expect(log.info).toHaveBeenCalledTimes(1);
  });
});

describe('the app without its data disk', () => {
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof buildApp>;
  let routes: RouteOptions[];
  let headers: Record<string, string>;
  let appDir: string;
  let passwordHash: string;

  const origin = 'http://localhost';

  beforeEach(async () => {
    passwordHash ??= await hashPassword('correct horse battery');
    appDir = mkdtempSync(join(tmpdir(), 'family-hub-app-'));
    mkdirSync(join(dataDir, 'shared'));
    writeFileSync(join(dataDir, 'shared', 'notes.txt'), 'hello');

    db = openDatabase(':memory:');
    db.prepare(
      'INSERT INTO users (id, username, password_hash) VALUES (7, ?, ?)',
    ).run('alice', passwordHash);
    const token = createSession(db, 7, passwordHash);
    headers = { origin, cookie: `${SESSION_COOKIE}=${token}` };

    app = buildApp({ db, dataDir, appDir, dataMarker: MARKER });
    routes = [];
    app.addHook('onRoute', (route) => {
      routes.push(route);
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    rmSync(appDir, { recursive: true, force: true });
  });

  const protectedRoutes = () =>
    routes
      .filter((route) => route.config?.public !== true)
      .flatMap((route) =>
        [route.method].flat().map((method) => `${method} ${route.url}`),
      );

  const send = (name: string, withHeaders: Record<string, string>) => {
    const [method, url] = name.split(' ');
    return app.inject({
      method: method as InjectOptions['method'],
      url: url.replace(':id', 'Xb3kQ9_vT2mLpR8a'),
      headers: withHeaders,
    });
  };

  const list = () =>
    app.inject({
      method: 'POST',
      url: '/api/files/list',
      headers,
      payload: { root: 'shared', path: '' },
    });

  const diskStatus = async () =>
    (await app.inject({ url: '/api/data-disk', headers })).json();

  it('answers 503 on every route that needs the disk', async () => {
    const needDisk = protectedRoutes().filter(
      (name) => !WORKS_WITHOUT_DISK.includes(name),
    );
    // Guards against the loop below having nothing to check.
    expect(needDisk).toEqual(
      expect.arrayContaining([
        'POST /api/files/list',
        'POST /api/files/link',
        'GET /api/files/content/:id',
        'HEAD /api/files/content/:id',
        'GET /api/thumbnails/:id',
      ]),
    );

    for (const name of needDisk) {
      const response = await send(name, headers);

      expect(response.statusCode, name).toBe(503);
      expect(response.headers['cache-control'], name).toBe('no-store');
    }
    expect((await list()).json()).toEqual({
      message: 'The data disk is not available',
    });
  });

  it('works on the routes that do without it', async () => {
    for (const name of WORKS_WITHOUT_DISK) {
      expect((await send(name, headers)).statusCode, name).toBe(200);
    }
    expect((await app.inject('/api/health')).statusCode).toBe(200);
  });

  it('tells nobody about the disk without a session', async () => {
    for (const name of protectedRoutes()) {
      expect((await send(name, { origin })).statusCode, name).toBe(401);
    }
  });

  it('still lets people log in and out', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin },
      payload: { username: 'alice', password: 'correct horse battery' },
    });
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers,
    });

    expect(login.statusCode).toBe(200);
    expect(logout.statusCode).toBe(204);
  });

  // The folder under a missing disk may not be empty. Nothing in it is the
  // family's, so nothing in it is shown.
  it('shows nothing from the folder, even if there are files', async () => {
    const response = await list();

    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('notes.txt');
  });

  it('follows the disk without a restart', async () => {
    expect(await diskStatus()).toEqual({ available: false });

    mount();
    expect(await diskStatus()).toEqual({ available: true });
    expect((await list()).statusCode).toBe(200);
    const link = await app.inject({
      method: 'POST',
      url: '/api/files/link',
      headers,
      payload: { root: 'shared', path: 'notes.txt' },
    });
    const { url } = link.json();
    expect((await app.inject({ url, headers })).body).toBe('hello');

    unmount();
    expect(await diskStatus()).toEqual({ available: false });
    expect((await app.inject({ url, headers })).statusCode).toBe(503);
  });
});
