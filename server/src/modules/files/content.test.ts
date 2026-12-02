// File links and sending files, over HTTP.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RootName } from '@family-hub/shared';
import {
  afterAll,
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
import { SESSION_COOKIE } from '../identity/session-guard.js';
import { createSession } from '../identity/sessions.js';
import { createUser } from '../identity/users.js';
import { resolvePath } from './resolve-path.js';

// The real functions, wrapped: to see what's opened, and to change the disk at
// an exact moment.
vi.mock('./resolve-path.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./resolve-path.js')>();
  return { ...original, resolvePath: vi.fn(original.resolvePath) };
});
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return { ...original, open: vi.fn(original.open) };
});

const origin = 'http://localhost';
// Every byte differs from its neighbours, so a wrong part would be noticed.
const film = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));

describe('file links and contents', () => {
  let base: string;
  let data: string;
  let app: ReturnType<typeof buildApp>;
  const logs: string[] = [];
  const cookies: Record<string, string> = {};

  const at = (path: string) => join(data, path);

  function write(path: string, content: Buffer | string) {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), content);
  }

  const databaseFile = () => join(base, 'app.db');

  function start() {
    app = buildApp(
      {
        db: openDatabase(databaseFile()),
        dataDir: data,
        appDir: join(base, 'app'),
      },
      { logger: { level: 'trace', stream: { write: (l) => logs.push(l) } } },
    );
  }

  beforeAll(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
    data = join(base, 'data');
    mkdirSync(at('people/alice'), { recursive: true });
    mkdirSync(at('people/bob'), { recursive: true });

    const db = openDatabase(databaseFile());
    for (const name of ['alice', 'bob']) {
      await createUser(db, data, name, `a password for ${name}`);
      const row = db
        .prepare('SELECT id, password_hash FROM users WHERE username = ?')
        .get(name);
      const token = createSession(
        db,
        Number(row?.id),
        String(row?.password_hash),
      );
      cookies[name] = `${SESSION_COOKIE}=${token}`;
    }
    db.close();
  });

  afterAll(() => rmSync(base, { recursive: true, force: true }));

  beforeEach(() => {
    rmSync(data, { recursive: true, force: true });
    write('people/alice/notes.txt', 'alice notes');
    write('people/alice/empty.bin', '');
    write('people/alice/folder/inside.txt', 'x');
    write('people/alice/.hidden', 'x');
    write('people/bob/notes.txt', 'bob PRIVATE');
    write('shared/movies/film.mp4', film);
    symlinkSync('../bob/notes.txt', at('people/alice/to-bob'));
    execFileSync('mkfifo', [at('people/alice/pipe')]);
    logs.length = 0;
    start();
  });

  afterEach(async () => {
    vi.mocked(resolvePath).mockReset();
    vi.mocked(open).mockReset();
    await app.close();
  });

  const askForLink = (body: object, as = 'alice') =>
    app.inject({
      method: 'POST',
      url: '/api/files/link',
      headers: { origin, cookie: cookies[as] },
      payload: body,
    });

  async function linkTo(root: RootName, path: string, as = 'alice') {
    const response = await askForLink({ root, path }, as);
    expect(response.statusCode).toBe(200);
    return response.json().url as string;
  }

  const fetchFile = (
    url: string,
    headers: Record<string, string> = {},
    method: 'GET' | 'HEAD' = 'GET',
    // Null sends no cookie. (`undefined` would mean the default.)
    as: string | null = 'alice',
  ) =>
    app.inject({
      method,
      url,
      headers: { ...(as ? { cookie: cookies[as] } : {}), ...headers },
    });

  type Response = Awaited<ReturnType<typeof fetchFile>>;

  function expectNotFound(response: Response) {
    expect(response.statusCode).toBe(404);
    expect(response.body).toBe('{"message":"Not found"}');
    expect(response.headers['cache-control']).toBe('no-store');
  }

  function expectSafe(response: Response) {
    expect(response.headers['content-disposition']).toMatch(/^attachment; /);
    expect(response.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'no-store',
      'accept-ranges': 'bytes',
    });
  }

  describe('making a link', () => {
    it('gives a short ID that shows nothing of the path', async () => {
      const url = await linkTo('shared', 'movies/film.mp4');

      expect(url).toMatch(/^\/api\/files\/content\/[A-Za-z0-9_-]{16}$/);
    });

    it('gives the same file the same link, also all at once', async () => {
      const urls = await Promise.all(
        Array.from({ length: 10 }, () => linkTo('home', 'notes.txt')),
      );

      expect(new Set(urls).size).toBe(1);
    });

    it('gives different files, roots and people different links', async () => {
      write('shared/notes.txt', 'shared notes');

      const urls = [
        await linkTo('home', 'notes.txt'),
        await linkTo('home', 'folder/inside.txt'),
        await linkTo('shared', 'notes.txt'),
        await linkTo('home', 'notes.txt', 'bob'),
        await linkTo('shared', 'notes.txt', 'bob'),
      ];

      expect(new Set(urls).size).toBe(5);
    });

    it.each<[string, RootName, string]>([
      ['a folder', 'home', 'folder'],
      ['a root', 'home', ''],
      ['something missing', 'home', 'not-there'],
      ['a hidden file', 'home', '.hidden'],
      ['a symlink', 'home', 'to-bob'],
      ['a named pipe', 'home', 'pipe'],
      ["another person's file", 'home', '../bob/notes.txt'],
      ['the same through shared', 'shared', '../people/bob/notes.txt'],
    ])('refuses %s, and saves nothing', async (_, root, path) => {
      expectNotFound(await askForLink({ root, path }));

      const db = openDatabase(databaseFile());
      const saved = db
        .prepare('SELECT count(*) AS n FROM file_links WHERE path = ?')
        .get(path);
      db.close();
      expect(saved?.n).toBe(0);
    });

    it('needs a session and the right Origin', async () => {
      const body = { root: 'shared', path: 'movies/film.mp4' };
      const send = (headers: Record<string, string>) =>
        app.inject({
          method: 'POST',
          url: '/api/files/link',
          headers,
          payload: body,
        });

      expect((await send({ origin })).statusCode).toBe(401);
      const foreign = await send({
        origin: 'https://evil.example',
        cookie: cookies.alice,
      });
      expect(foreign.statusCode).toBe(403);
    });

    it('stores only the root and path, whatever else is sent', async () => {
      const response = await askForLink({
        root: 'home',
        path: 'notes.txt',
        username: 'bob',
        userId: 2,
      });

      const sent = await fetchFile(response.json().url);

      expect(sent.body).toBe('alice notes');
    });
  });

  describe('sending a file', () => {
    let url: string;

    beforeEach(async () => {
      url = await linkTo('shared', 'movies/film.mp4');
    });

    it('sends the whole file', async () => {
      const response = await fetchFile(url);

      expect(response.statusCode).toBe(200);
      expect(response.rawPayload.equals(film)).toBe(true);
      expect(response.headers['content-length']).toBe('1000');
      expect(response.headers['content-range']).toBeUndefined();
      expect(response.headers.etag).toMatch(/^"[0-9a-z-]+"$/);
      expect(response.headers['last-modified']).toBe(
        statSync(at('shared/movies/film.mp4')).mtime.toUTCString(),
      );
    });

    const script = '<script>alert(1)</script>';
    const strict = "default-src 'none'; sandbox";
    const images = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    const player =
      "default-src 'none'; media-src 'self'; sandbox allow-same-origin";

    /** The headers that say what the browser may do with a file. */
    const treatment = ({ headers }: Response) => [
      // `inline` or `attachment`, without the file's name.
      String(headers['content-disposition']).split(';')[0],
      headers['content-type'],
      headers['content-security-policy'],
    ];

    async function linkToNew(name: string) {
      write(`shared/${name}`, script);
      return linkTo('shared', name);
    }

    it.each([
      'page.html',
      'page.HTM',
      'page.xhtml',
      'data.xml',
      'drawing.svg',
      'drawing.SvG',
      'script.js',
      'archive.zip',
      'no-ending',
      'jpg',
      'photo.jpg.html',
      'x.constructor',
      'x.__proto__',
      'x.toString',
      'photo.jpg ',
      'photo.jpg.',
    ])('sends %j only as a download', async (name) => {
      const response = await fetchFile(await linkToNew(name));

      expect(response.statusCode).toBe(200);
      expectSafe(response);
    });

    it.each([
      ['a.jpg', 'image/jpeg', images],
      ['a.PNG', 'image/png', images],
      ['a.pdf', 'application/pdf', strict],
      ['a.txt', 'text/plain; charset=utf-8', strict],
      ['page.html.txt', 'text/plain; charset=utf-8', strict],
      ['a.mp4', 'video/mp4', player],
      ['a.Mp3', 'audio/mpeg', player],
    ])('lets the browser show %j', async (name, type, rules) => {
      const link = await linkToNew(name);

      for (const [headers, method, status] of [
        [{}, 'GET', 200],
        [{ range: 'bytes=0-3' }, 'GET', 206],
        [{}, 'HEAD', 200],
      ] as const) {
        const response = await fetchFile(link, headers, method);

        expect(response.statusCode).toBe(status);
        expect(treatment(response)).toEqual(['inline', type, rules]);
        expect(response.headers).toMatchObject({
          'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'same-origin',
          'cache-control': 'no-store',
        });
      }
    });

    // Asked for by the user: can adding something to a link make the browser
    // show a file?
    it.each(['page.html', 'drawing.svg', 'a.jpg'])(
      "doesn't let the request change how %s is treated",
      async (name) => {
        const link = await linkToNew(name);
        const normal = treatment(await fetchFile(link));
        const queries = [
          '?inline',
          '?inline=true',
          '?disposition=inline',
          '?response-content-disposition=inline',
          '?response-content-type=text/html',
          '?type=text/html',
          '?raw=1',
        ];
        const headers: Record<string, string>[] = [
          { accept: 'text/html' },
          { 'content-disposition': 'inline', 'content-type': 'text/html' },
          { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' },
        ];

        for (const query of queries) {
          expect(treatment(await fetchFile(link + query)), query).toEqual(
            normal,
          );
        }
        for (const extra of headers) {
          expect(treatment(await fetchFile(link, extra))).toEqual(normal);
        }
      },
    );

    it.each([
      ['bytes=0-99', 0, 99],
      ['bytes=500-', 500, 999],
      ['bytes=-10', 990, 999],
      ['bytes=999-999', 999, 999],
      ['bytes=900-100000', 900, 999],
    ])('sends the part %j', async (range, start, end) => {
      const response = await fetchFile(url, { range });

      expect(response.statusCode).toBe(206);
      expect(response.rawPayload.equals(film.subarray(start, end + 1))).toBe(
        true,
      );
      expect(response.headers['content-length']).toBe(String(end - start + 1));
      expect(response.headers['content-range']).toBe(
        `bytes ${start}-${end}/1000`,
      );
      expect(response.headers['content-type']).toBe('video/mp4');
    });

    it('can be put back together from parts', async () => {
      const parts: Buffer[] = [];
      for (let start = 0; start < 1000; start += 64) {
        const range = `bytes=${start}-${start + 63}`;
        parts.push((await fetchFile(url, { range })).rawPayload);
      }

      expect(Buffer.concat(parts).equals(film)).toBe(true);
    });

    it('answers 416 to a part past the end, with the size', async () => {
      const response = await fetchFile(url, { range: 'bytes=1000-' });

      expect(response.statusCode).toBe(416);
      expect(response.headers['content-range']).toBe('bytes */1000');
      expect(response.json()).toEqual({ message: 'Range not satisfiable' });
    });

    it('sends everything when asked for several parts', async () => {
      const response = await fetchFile(url, { range: 'bytes=0-1,5-6' });

      expect(response.statusCode).toBe(200);
      expect(response.rawPayload.equals(film)).toBe(true);
    });

    it('sends an empty file', async () => {
      const empty = await linkTo('home', 'empty.bin');

      const response = await fetchFile(empty);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-length']).toBe('0');
      expect(response.rawPayload).toHaveLength(0);
      expectSafe(response);
      const part = await fetchFile(empty, { range: 'bytes=0-' });
      expect(part.statusCode).toBe(416);
    });

    describe('resuming', () => {
      const range = 'bytes=500-';
      let tag: string;
      // Whole seconds, which can be set again exactly. A time read from a file
      // has nanoseconds, and a `Date` can't hold those.
      const time = new Date('2026-02-11T18:30:00Z');
      const setTime = () =>
        utimesSync(at('shared/movies/film.mp4'), time, time);

      beforeEach(async () => {
        setTime();
        tag = (await fetchFile(url)).headers.etag as string;
      });

      const resume = (ifRange: string) =>
        fetchFile(url, { range, 'if-range': ifRange });

      it('sends the rest if the file is the same', async () => {
        const response = await resume(tag);

        expect(response.statusCode).toBe(206);
        expect(response.rawPayload.equals(film.subarray(500))).toBe(true);
      });

      const changes: [string, () => void][] = [
        [
          'rewritten with the same size and time',
          () => {
            const path = at('shared/movies/film.mp4');
            const look = () => {
              const { ino, size, mtimeNs } = statSync(path, { bigint: true });
              return [ino, size, mtimeNs];
            };
            const old = look();
            writeFileSync(path, randomBytes(1000));
            setTime();
            // Only the time of the last change can tell the two apart.
            expect(look()).toEqual(old);
          },
        ],
        [
          'replaced by another file',
          () => {
            write('shared/movies/new.tmp', randomBytes(1000));
            renameSync(
              at('shared/movies/new.tmp'),
              at('shared/movies/film.mp4'),
            );
          },
        ],
        [
          'made longer',
          () => write('shared/movies/film.mp4', randomBytes(1001)),
        ],
      ];

      it.each(changes)(
        'sends the whole new file if it was %s',
        async (_, change) => {
          // Some file systems record times in steps of a few milliseconds.
          await new Promise((done) => setTimeout(done, 20));
          change();

          const response = await resume(tag);

          expect(response.statusCode).toBe(200);
          expect(response.headers.etag).not.toBe(tag);
          expect(response.headers['content-range']).toBeUndefined();
        },
      );

      it.each(['"other"', 'Thu, 01 Jan 2026 00:00:00 GMT', '', 'W/"x"'])(
        'sends the whole file for the tag %j',
        async (other) => {
          expect((await resume(other)).statusCode).toBe(200);
        },
      );
    });

    it('answers HEAD with the headers only', async () => {
      const response = await fetchFile(url, { range: 'bytes=0-9' }, 'HEAD');

      // A range means nothing for `HEAD`.
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-length']).toBe('1000');
      expect(response.headers['content-range']).toBeUndefined();
      expect(response.rawPayload).toHaveLength(0);
      expect(response.headers['content-type']).toBe('video/mp4');
    });

    it('never reads the file for HEAD', async () => {
      const read = vi.fn();
      const real = vi.mocked(open).getMockImplementation()!;
      vi.mocked(open).mockImplementation(async (...args) => {
        const handle = await real(...args);
        for (const method of [
          'createReadStream',
          'read',
          'readFile',
        ] as const) {
          vi.spyOn(handle, method).mockImplementation(read);
        }
        return handle;
      });

      const response = await fetchFile(url, {}, 'HEAD');

      expect(response.statusCode).toBe(200);
      expect(open).toHaveBeenCalledTimes(1);
      expect(read).not.toHaveBeenCalled();
    });

    it.each(['GET', 'HEAD'] as const)(
      'needs a session for %s',
      async (method) => {
        const response = await fetchFile(url, {}, method, null);
        // Guards against the request carrying a session after all.
        expect(response.raw.req.headers.cookie).toBeUndefined();

        expect(response.statusCode).toBe(401);
        expect(response.headers['content-length']).not.toBe('1000');
      },
    );

    it("doesn't work for anyone else, not even for a shared file", async () => {
      expectNotFound(await fetchFile(url, {}, 'GET', 'bob'));
    });

    it.each([
      'AAAAAAAAAAAAAAAA',
      'x',
      'a'.repeat(90),
      '%27%20OR%201=1--',
      'movies%2Ffilm.mp4',
    ])('says the made-up link %j is not found', async (id) => {
      expectNotFound(await fetchFile(`/api/files/content/${id}`));
    });

    it('still works after a restart', async () => {
      await app.close();
      start();

      expect((await fetchFile(url)).rawPayload.equals(film)).toBe(true);
      expect(await linkTo('shared', 'movies/film.mp4')).toBe(url);
    });

    it('sends whatever file is at the path now', async () => {
      write('shared/movies/film.mp4', 'a different file');

      expect((await fetchFile(url)).body).toBe('a different file');
    });

    const gone: [string, () => void][] = [
      ['removed', () => unlinkSync(at('shared/movies/film.mp4'))],
      ['renamed', () => renameSync(at('shared/movies'), at('shared/films'))],
      [
        'replaced by a folder',
        () => {
          unlinkSync(at('shared/movies/film.mp4'));
          mkdirSync(at('shared/movies/film.mp4'));
        },
      ],
      [
        "replaced by a link to another person's file",
        () => {
          unlinkSync(at('shared/movies/film.mp4'));
          symlinkSync(at('people/bob/notes.txt'), at('shared/movies/film.mp4'));
        },
      ],
    ];

    it.each(gone)('stops working once the file is %s', async (_, change) => {
      change();

      expectNotFound(await fetchFile(url));
    });

    it('keeps paths out of the logs and the answers', async () => {
      write('shared/Zebra-Folder/Zebra-File.txt', 'contents');
      logs.length = 0;

      const zebra = await linkTo('shared', 'Zebra-Folder/Zebra-File.txt');
      const sent = await fetchFile(zebra);
      await askForLink({ root: 'shared', path: 'Zebra-Folder/Zebra-Missing' });
      unlinkSync(at('shared/Zebra-Folder/Zebra-File.txt'));
      const refused = await fetchFile(zebra);

      expect(logs.join('')).not.toContain('Zebra');
      expect(logs.join('')).toContain(zebra);
      expect(JSON.stringify([sent.headers, refused.body])).not.toContain(base);
    });
  });

  describe('names and downloads', () => {
    /** The exact name a browser is given. */
    function savedAs({ headers }: Response): string {
      const header = String(headers['content-disposition']);
      return decodeURIComponent(header.split("filename*=UTF-8''")[1]);
    }

    const kind = ({ headers }: Response) =>
      String(headers['content-disposition']).split(';')[0];

    const awkward = [
      'árvíztűrő tükörfúrógép.txt',
      'őszi gyűrű.jpg',
      'photo 😀.png',
      'say "hi".zip',
      "Alice's notes (final)*.pdf",
      '100% sure; really.txt',
      'two\nlines.txt',
      // 240 bytes: longer names are shortened.
      `${'ő'.repeat(118)}.txt`,
    ];

    it('shortens a very long name for the browser', async () => {
      const name = `${'ő'.repeat(125)}.txt`;
      write(`shared/${name}`, 'contents');

      const response = await fetchFile(await linkTo('shared', name));

      expect(response.body).toBe('contents');
      expect(savedAs(response)).toBe(`${'ő'.repeat(118)}.txt`);
    });

    it.each(awkward)('sends %j under its own name', async (name) => {
      write(`shared/Zebra-Folder/${name}`, 'contents');
      const link = await linkTo('shared', `Zebra-Folder/${name}`);

      for (const url of [link, `${link}?download`]) {
        const response = await fetchFile(url);

        expect(response.statusCode).toBe(200);
        expect(response.body).toBe('contents');
        // The file's name only: nothing of the folders above it.
        expect(savedAs(response)).toBe(name);
        expect(response.headers['content-disposition']).not.toContain('Zebra');
      }
    });

    // `inject` doesn't use a real connection, where Node checks and encodes.
    it('sends such names over a real connection', async () => {
      await app.listen({ port: 0, host: '127.0.0.1' });
      const { port } = app.server.address() as AddressInfo;

      for (const name of awkward) {
        write(`shared/${name}`, 'contents');
        const link = await linkTo('shared', name);

        const response = await fetch(`http://127.0.0.1:${port}${link}`, {
          headers: { cookie: cookies.alice },
        });

        expect(response.status, name).toBe(200);
        const header = String(response.headers.get('content-disposition'));
        expect(header).toMatch(/^[\x20-\x7e]+$/);
        expect(decodeURIComponent(header.split("filename*=UTF-8''")[1])).toBe(
          name,
        );
        expect(await response.text()).toBe('contents');
      }
    });

    it.each([
      '?download',
      '?download=',
      '?download=1',
      '?download=false',
      '?download&download',
      '?x=1&download',
      '?inline&download',
    ])('downloads a photo when asked with %j', async (query) => {
      write('shared/photo.jpg', 'x');

      const response = await fetchFile(
        (await linkTo('shared', 'photo.jpg')) + query,
      );

      expect(kind(response)).toBe('attachment');
      expect(savedAs(response)).toBe('photo.jpg');
      expectSafe(response);
      expect(response.headers['content-security-policy']).toBe(
        "default-src 'none'; sandbox",
      );
    });

    it.each(['', '?Download', '?downloads', '?x=download', '?download%20'])(
      'shows the photo when asked with %j',
      async (query) => {
        write('shared/photo.jpg', 'x');

        const response = await fetchFile(
          (await linkTo('shared', 'photo.jpg')) + query,
        );

        expect(kind(response)).toBe('inline');
        expect(response.headers['content-type']).toBe('image/jpeg');
      },
    );

    it('keeps downloading for parts, HEAD and resuming', async () => {
      const url = `${await linkTo('shared', 'movies/film.mp4')}?download`;
      const whole = await fetchFile(url);
      const part = await fetchFile(url, {
        range: 'bytes=500-',
        'if-range': String(whole.headers.etag),
      });
      const head = await fetchFile(url, {}, 'HEAD');

      expect(part.statusCode).toBe(206);
      expect(part.rawPayload.equals(film.subarray(500))).toBe(true);
      expect(head.headers['content-length']).toBe('1000');
      for (const response of [whole, part, head]) {
        expectSafe(response);
        expect(savedAs(response)).toBe('film.mp4');
      }
    });

    it('gives no more access than without it', async () => {
      const url = `${await linkTo('home', 'notes.txt')}?download`;

      expectNotFound(await fetchFile(url, {}, 'GET', 'bob'));
      expect((await fetchFile(url, {}, 'GET', null)).statusCode).toBe(401);
    });

    it('keeps names out of the logs', async () => {
      write('shared/Zebra-File.jpg', 'x');
      logs.length = 0;

      const link = await linkTo('shared', 'Zebra-File.jpg');
      await fetchFile(link);
      await fetchFile(`${link}?download`);

      expect(logs.join('')).not.toContain('Zebra');
      expect(logs.join('')).toContain(`${link}?download`);
    });
  });

  describe('while the disk changes', () => {
    let url: string;
    let opened: FileHandle[];

    beforeEach(async () => {
      write('people/alice/albums/photo.jpg', 'alice photo');
      write('people/bob/albums/photo.jpg', 'bob PRIVATE');
      url = await linkTo('home', 'albums/photo.jpg');

      // Holding on to each handle keeps Node from closing a forgotten one by
      // itself, so that each can be asked whether it was closed.
      opened = [];
      vi.mocked(open).mockReset();
      const real = vi.mocked(open).getMockImplementation()!;
      vi.mocked(open).mockImplementation(async (...args) => {
        const handle = await real(...args);
        opened.push(handle);
        return handle;
      });
    });

    const isOpen = () => opened.filter((handle) => handle.fd !== -1).length;

    /** Makes `change` right after the path has been checked. */
    function afterTheCheck(change: () => void) {
      const real = vi.mocked(resolvePath).getMockImplementation()!;
      vi.mocked(resolvePath).mockImplementationOnce(async (...args) => {
        const result = await real(...args);
        change();
        return result;
      });
    }

    const photo = 'people/alice/albums/photo.jpg';
    const swaps: [string, () => void][] = [
      [
        'a link to a private file',
        () => {
          unlinkSync(at(photo));
          symlinkSync(at('people/bob/albums/photo.jpg'), at(photo));
        },
      ],
      [
        'reached through a link above it',
        () => {
          renameSync(at('people/alice/albums'), at('people/alice/moved'));
          symlinkSync(at('people/bob/albums'), at('people/alice/albums'));
        },
      ],
      [
        // Opening a pipe the usual way would wait forever for a writer.
        'a named pipe',
        () => {
          unlinkSync(at(photo));
          execFileSync('mkfifo', [at(photo)]);
        },
      ],
      [
        'a folder',
        () => {
          unlinkSync(at(photo));
          mkdirSync(at(photo));
        },
      ],
      ['gone', () => unlinkSync(at(photo))],
    ];

    it.each(swaps)(
      'refuses if the file is %s right after the check',
      async (_, swap) => {
        afterTheCheck(swap);

        const response = await fetchFile(url);

        expectNotFound(response);
        expect(logs.join('')).toContain('"problem":"changed"');
        expect(isOpen()).toBe(0);
      },
      2000,
    );

    it.each([
      ['a whole file', {}, 'GET'],
      ['a part', { range: 'bytes=0-2' }, 'GET'],
      ['a HEAD', {}, 'HEAD'],
      ['a part past the end', { range: 'bytes=500-' }, 'GET'],
    ] as const)('closes the file after %s', async (_, headers, method) => {
      await fetchFile(url, headers, method);

      expect(opened).toHaveLength(1);
      await vi.waitFor(() => expect(isOpen()).toBe(0));
    });

    // These need a real connection.
    describe('over a real connection', () => {
      // Far more than fits in the buffers between server and client.
      const size = 64 * 1024 * 1024;
      let address: string;
      let bigUrl: string;

      beforeEach(async () => {
        write('shared/big.bin', '');
        truncateSync(at('shared/big.bin'), size);
        bigUrl = await linkTo('shared', 'big.bin');
        await app.listen({ port: 0, host: '127.0.0.1' });
        address = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      });

      /** Starts a download, and stops reading after the first piece. */
      const begin = () =>
        new Promise<IncomingMessage>((done, fail) => {
          get(
            address + bigUrl,
            { headers: { cookie: cookies.alice } },
            (res) => {
              res.once('data', () => {
                res.pause();
                done(res);
              });
            },
          ).on('error', fail);
        });

      it('cuts the connection if the file gets shorter', async () => {
        const response = await begin();
        truncateSync(at('shared/big.bin'), 1000);
        let received = 0;

        // Without the cut, this would never end.
        await new Promise<void>((done) => {
          response.on('data', (piece: Buffer) => (received += piece.length));
          response.on('error', () => {});
          response.on('close', done);
          response.resume();
        });

        expect(response.complete).toBe(false);
        expect(received).toBeLessThan(size);
        await vi.waitFor(() => expect(isOpen()).toBe(0));
        // The server carries on.
        expect((await fetch(`${address}/api/health`)).status).toBe(200);
      }, 10_000);

      it('closes the file if the client leaves early', async () => {
        const response = await begin();
        expect(isOpen()).toBe(1);

        response.destroy();

        await vi.waitFor(() => expect(isOpen()).toBe(0));
      });

      it("doesn't send more than promised if the file grows", async () => {
        const response = await begin();
        writeFileSync(at('shared/big.bin'), Buffer.alloc(1000, 1), {
          flag: 'a',
        });
        const hash = createHash('sha256');
        let received = 0;

        await new Promise<void>((done) => {
          response.on('data', (piece: Buffer) => {
            received += piece.length;
            hash.update(piece);
          });
          response.on('end', done);
          response.resume();
        });

        // The first piece was read before counting began.
        expect(received).toBeLessThanOrEqual(size);
        expect(response.complete).toBe(true);
      }, 10_000);
    });
  });
});
