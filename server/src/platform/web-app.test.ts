import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RouteOptions } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { SESSION_COOKIE } from '../modules/identity/session-guard.js';
import { createSession } from '../modules/identity/sessions.js';
import { openDatabase } from './db.js';
import { PAGE_PATHS, readWebBuild } from './web-app.js';

const PAGE = '<!doctype html><title>Test build</title>';

// A made-up build with one file of every accepted kind. The bytes of the fonts
// aren't valid text, which a text conversion would damage.
const FILES: Record<string, string | Buffer> = {
  'index.html': PAGE,
  'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'assets/index-Ab_1.js': 'console.log("ő");',
  'assets/index-Cd-2.css': 'body { color: red }',
  'assets/font-Ef3.woff': Buffer.from([0, 255, 128, 10, 13]),
  'assets/font-Gh4.woff2': Buffer.from([200, 0, 1]),
};

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  svg: 'image/svg+xml',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

const FOREVER = 'public, max-age=31536000, immutable';

// Each public address of the made-up build, with the file it should give.
const ADDRESSES = [
  ...PAGE_PATHS.map((url) => [url, 'index.html']),
  ...Object.keys(FILES)
    .filter((path) => path !== 'index.html')
    .map((path) => [`/${path}`, path]),
];

let root: string;
let webDir: string;

function write(path: string, body: string | Buffer = '') {
  mkdirSync(dirname(join(webDir, path)), { recursive: true });
  writeFileSync(join(webDir, path), body);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'family-hub-'));
  webDir = join(root, 'web');
  mkdirSync(webDir);
  for (const [path, body] of Object.entries(FILES)) write(path, body);
  // Next to the build, so it must never be sent.
  writeFileSync(join(root, 'secret.txt'), 'top secret');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the web app', () => {
  let app: ReturnType<typeof buildApp>;
  let cookie: string;

  beforeEach(() => {
    const db = openDatabase(':memory:');
    db.prepare(
      'INSERT INTO users (id, username, password_hash) VALUES (7, ?, ?)',
    ).run('alice', 'unused');
    cookie = `${SESSION_COOKIE}=${createSession(db, 7, 'unused')}`;
    app = buildApp({ db, dataDir: '/unused', appDir: '/unused', webDir });
  });

  afterEach(() => app.close());

  it.each(ADDRESSES)('sends %s without a session', async (url, path) => {
    const response = await app.inject(url);

    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(Buffer.from(FILES[path]));
    expect(response.headers).toMatchObject({
      'content-type': TYPES[path.split('.').at(-1) as string],
      'content-length': String(Buffer.byteLength(FILES[path])),
      'cache-control': path.startsWith('assets/') ? FOREVER : 'no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "frame-ancestors 'none'",
    });
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it.each(ADDRESSES)('answers HEAD %s without a session', async (url) => {
    const get = await app.inject(url);
    const head = await app.inject({ method: 'HEAD', url });

    expect(head.statusCode).toBe(200);
    expect(head.body).toBe('');
    // Everything but the time of the answer.
    expect({ ...head.headers, date: '' }).toEqual({
      ...get.headers,
      date: '',
    });
  });

  it('sends the page whatever the query says', async () => {
    const response = await app.inject('/login?from=%2Ffiles');

    expect(response.body).toBe(PAGE);
  });

  it('opens no other routes', async () => {
    const openRoutes = async (target: ReturnType<typeof buildApp>) => {
      const routes: RouteOptions[] = [];
      target.addHook('onRoute', (route) => {
        routes.push(route);
      });
      await target.ready();
      return routes
        .filter((route) => route.config?.public === true)
        .map((route) => `${String(route.method)} ${route.url}`);
    };
    const apiOnly = buildApp({
      db: openDatabase(':memory:'),
      dataDir: '/unused',
      appDir: '/unused',
    });
    const withoutWeb = await openRoutes(apiOnly);
    const withWeb = await openRoutes(app);
    await apiOnly.close();

    const web = ADDRESSES.flatMap(([url]) => [`GET ${url}`, `HEAD ${url}`]);
    expect(withWeb.sort()).toEqual([...withoutWeb, ...web].sort());
  });

  // The owner of the project chose this over sending the app for every unknown
  // address, so that unknown URLs still need a session.
  it.each([
    '/fils',
    '/files/',
    '/files/photos',
    '/Files',
    '/index.html',
    '/assets',
    '/assets/',
    '/assets/index-old.js',
    '/api',
    '/api/nothing',
  ])('treats %s as an unknown URL', async (url) => {
    const anonymous = await app.inject(url);
    const loggedIn = await app.inject({ url, headers: { cookie } });

    expect(anonymous.statusCode).toBe(401);
    expect(loggedIn.statusCode).toBe(404);
    expect(loggedIn.body).not.toContain(PAGE);
  });

  it('leaves the API protected', async () => {
    expect((await app.inject('/api/auth/me')).statusCode).toBe(401);
  });

  // Sent over a real connection, because `inject` tidies up a path first.
  it.each([
    '/../secret.txt',
    '/assets/../../secret.txt',
    '/assets/%2e%2e/%2e%2e/secret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/%2e%2e%2fsecret.txt',
    `//etc/hostname`,
  ])('sends nothing from outside the build for %s', async (path) => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;

    const { status, body } = await new Promise<{
      status: number | undefined;
      body: string;
    }>((resolve, reject) => {
      request({ port, host: '127.0.0.1', path, headers: { cookie } }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: text }));
      })
        .on('error', reject)
        .end();
    });

    expect(status).toBe(404);
    expect(body).not.toContain('top secret');
  });

  it('keeps sending what it read at startup', async () => {
    await app.ready();
    write('index.html', 'changed');
    write('assets/new.js', 'new');
    rmSync(join(webDir, 'favicon.svg'));
    symlinkSync(join(root, 'secret.txt'), join(webDir, 'favicon.svg'));

    expect((await app.inject('/')).body).toBe(PAGE);
    expect((await app.inject('/favicon.svg')).body).toBe(FILES['favicon.svg']);
    expect((await app.inject('/assets/new.js')).statusCode).toBe(401);
  });
});

describe('reading a web build', () => {
  const read = () => readWebBuild(webDir);

  it('reads every file, also in folders', () => {
    expect(
      read()
        .map((file) => file.path)
        .sort(),
    ).toEqual(Object.keys(FILES).sort());
  });

  it('needs index.html at the top', () => {
    rmSync(join(webDir, 'index.html'));
    write('assets/index.html', PAGE);

    expect(read).toThrow('no index.html');
  });

  it.each([
    ['a file', 'secret.txt'],
    ['a folder', '.'],
    ['nothing', 'missing'],
  ])('refuses a symlink to %s', (_, target) => {
    symlinkSync(join(root, target), join(webDir, 'assets', 'link.js'));

    expect(read).toThrow('not a plain file: assets/link.js');
  });

  it.each([
    '.env',
    'assets/.hidden.js',
    '.well-known/page.html',
    // To the router, these would match many addresses.
    'assets/:name.js',
    'assets/all*.js',
    'with space.js',
    'képek.svg',
  ])('refuses the name of %s', (path) => {
    write(path);

    expect(read).toThrow('unusual characters');
  });

  it.each(['family.db', 'photo.jpg', 'notes.txt', 'assets/app.js.map', 'LOGO'])(
    'refuses the kind of %s',
    (path) => {
      write(path);

      expect(read).toThrow(`unexpected kind of file: ${path}`);
    },
  );

  it('stops the app from being built', () => {
    write('family.db');
    const db = openDatabase(':memory:');

    expect(() =>
      buildApp({ db, dataDir: '/unused', appDir: '/unused', webDir }),
    ).toThrow('unexpected kind of file');
    db.close();
  });
});

describe('the list of pages', () => {
  it("matches the web app's routes", () => {
    const source = readFileSync(
      new URL('../../../web/src/app/App.tsx', import.meta.url),
      'utf8',
    );
    const paths = [...source.matchAll(/\spath="([^"]*)"/g)].map((m) => m[1]);
    // A path written some other way would be missed by the line above.
    expect(source.match(/\spath=/g)).toHaveLength(paths.length);

    // `/` is the index route. `*` catches mistyped addresses inside the app.
    const pages = ['/', ...paths.filter((p) => p !== '*').map((p) => `/${p}`)];
    expect([...PAGE_PATHS].sort()).toEqual(pages.sort());
  });
});
