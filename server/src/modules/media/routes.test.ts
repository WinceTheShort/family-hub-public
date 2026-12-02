// Thumbnails through the real app, with real pictures made for each run.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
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
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FolderEntry, RootName } from '@family-hub/shared';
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
import { can } from '../access/can.js';
import { fileVersion, openFile } from '../files/send-file.js';
import { SESSION_COOKIE } from '../identity/session-guard.js';
import { createSession } from '../identity/sessions.js';
import { createUser } from '../identity/users.js';
import { makeThumbnail } from './make-thumbnail.js';
import { claimsToBe, dots, examine, picture } from './pictures.fixtures.js';
import { createThumbnails, MAX_FILE_BYTES } from './thumbnails.js';

// The real functions, wrapped so that tests can count, delay or refuse.
vi.mock('../access/can.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../access/can.js')>();
  return { ...original, can: vi.fn(original.can) };
});
vi.mock('./make-thumbnail.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./make-thumbnail.js')>();
  return { ...original, makeThumbnail: vi.fn(original.makeThumbnail) };
});

const origin = 'http://localhost';
type Person = 'alice' | 'bob';

describe('thumbnails', () => {
  let base: string;
  let data: string;
  let appDir: string;
  let app: ReturnType<typeof buildApp>;
  let jpeg: Buffer;
  const logs: string[] = [];
  const cookies = {} as Record<Person, string>;
  const realMake = vi.mocked(makeThumbnail).getMockImplementation()!;
  const realCan = vi.mocked(can).getMockImplementation()!;

  const at = (path: string) => join(data, path);

  function write(path: string, content: Buffer | string) {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), content);
  }

  beforeAll(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
    data = join(base, 'data');
    appDir = join(base, 'app');
    mkdirSync(appDir);
    for (const name of ['alice', 'bob']) {
      mkdirSync(at(`people/${name}`), { recursive: true });
    }
    mkdirSync(at('shared'));
    jpeg = dots('jpg', 800, 400);
  });

  afterAll(() => rmSync(base, { recursive: true, force: true }));

  // A new app and an empty `shared` for every test: failures are remembered by
  // a running app.
  beforeEach(async () => {
    rmSync(at('shared'), { recursive: true, force: true });
    mkdirSync(at('shared'));
    rmSync(join(appDir, 'thumbnails'), { recursive: true, force: true });
    logs.length = 0;

    const db = openDatabase(':memory:');
    for (const name of ['alice', 'bob'] as const) {
      await createUser(db, data, name, `a password for ${name}`);
      const row = db
        .prepare('SELECT id, password_hash FROM users WHERE username = ?')
        .get(name);
      cookies[name] = `${SESSION_COOKIE}=${createSession(
        db,
        Number(row?.id),
        String(row?.password_hash),
      )}`;
    }
    app = buildApp(
      { db, dataDir: data, appDir },
      { logger: { level: 'info', stream: { write: (l) => logs.push(l) } } },
    );
    await app.ready();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.mocked(makeThumbnail).mockReset().mockImplementation(realMake);
    vi.mocked(can).mockReset().mockImplementation(realCan);
    await app.close();
  });

  async function listing(root: RootName, path = '', as: Person = 'alice') {
    const response = await app.inject({
      method: 'POST',
      url: '/api/files/list',
      headers: { origin, cookie: cookies[as] },
      payload: { root, path },
    });
    return response.json().entries as FolderEntry[];
  }

  /** The address that a listing gives for a picture in `shared`. */
  async function addressOf(name: string, as: Person = 'alice') {
    const entry = (await listing('shared', '', as)).find(
      (e) => e.name === name,
    );
    expect(entry?.thumbnail).toBeDefined();
    return entry!.thumbnail!;
  }

  const get = (
    url: string,
    as: Person | null = 'alice',
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      url,
      headers: { ...(as ? { cookie: cookies[as] } : {}), ...headers },
    });

  /** Writes a picture to `shared` and asks for its thumbnail. */
  async function thumbnailOf(name: string, content: Buffer | string) {
    write(`shared/${name}`, content);
    return get(await addressOf(name));
  }

  /** The saved thumbnails, with their full paths. */
  function saved(): string[] {
    const folder = join(appDir, 'thumbnails');
    try {
      return readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));
    } catch {
      return [];
    }
  }

  /** How many of this process's open files are in the data folder. */
  const openInData = () =>
    readdirSync('/proc/self/fd').filter((fd) => {
      try {
        return readlinkSync(`/proc/self/fd/${fd}`).startsWith(`${data}/`);
      } catch {
        return false;
      }
    }).length;

  const reasons = () =>
    logs
      .map((line) => JSON.parse(line) as { msg: string; reason?: string })
      .filter((line) => line.msg === "Couldn't make a thumbnail")
      .map((line) => line.reason);

  function expectNone(response: Awaited<ReturnType<typeof get>>) {
    expect(response.statusCode).toBe(404);
    expect(response.json()).toStrictEqual({ message: 'Not found' });
    expect(response.headers['cache-control']).toBe('no-store');
  }

  // How the pictures look is tested in make-thumbnail.test.ts.
  describe('the picture', () => {
    it.each(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'])(
      'is a small WebP of a .%s',
      async (ending) => {
        const response = await thumbnailOf(
          `a.${ending}`,
          picture(ending, 800, 400),
        );

        expect(response.statusCode).toBe(200);
        expect(response.headers['content-type']).toBe('image/webp');
        expect(examine(response.rawPayload)).toMatchObject({
          width: 320,
          height: 160,
          reader: 'webpload',
        });
      },
    );

    it('comes with headers that keep it private and harmless', async () => {
      const response = await thumbnailOf('a.jpg', jpeg);

      expect(response.headers).toMatchObject({
        'cache-control': 'private, no-cache',
        etag: expect.stringMatching(/^"2-[0-9a-z-]+"$/),
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
        'content-security-policy':
          "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
    });
  });

  describe('files that get none', () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30">' +
        '<rect width="40" height="30" fill="red"/></svg>',
    );

    // The tools can read both of these. The name `.jpg` doesn't decide.
    it.each([
      ['an SVG', () => svg],
      ['a TIFF', () => picture('tif', 40, 30)],
      ['junk', () => Buffer.from('not a picture at all')],
      ['an empty file', () => Buffer.alloc(0)],
    ])("doesn't decode %s that is named like a picture", async (_, file) => {
      expectNone(await thumbnailOf('sneaky.jpg', file()));
      expect(reasons()).toEqual(['Not an accepted picture format']);
      expect(saved()).toEqual([]);
    });

    it('gives none for half a picture, and logs why', async () => {
      expectNone(
        await thumbnailOf('broken.jpg', jpeg.subarray(0, jpeg.length / 2)),
      );

      expect(reasons()).toEqual([expect.stringMatching(/premature end/i)]);
      // The tools only saw a copy: the log names no file of the family's.
      expect(reasons()[0]).not.toContain('broken.jpg');
      expect(saved()).toEqual([]);
    });

    it('refuses a picture with too many pixels', async () => {
      expectNone(await thumbnailOf('huge.png', claimsToBe(30000, 30000)));
      expect(reasons()).toEqual(['More pixels than the limit']);
    });

    // Not the picture's fault, so nothing is remembered.
    it('does without the tools, says so once, and recovers', async () => {
      write('shared/a.jpg', jpeg);
      write('shared/b.jpg', jpeg);
      const addresses = [await addressOf('a.jpg'), await addressOf('b.jpg')];
      vi.stubEnv('PATH', join(base, 'nothing-here'));

      for (const address of [...addresses, ...addresses]) {
        expectNone(await get(address));
      }
      const warnings = logs.filter((line) =>
        line.includes('Thumbnails need the vips tools'),
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("Couldn't run vipsheader: ENOENT");
      // The rest of the app is fine.
      expect(await listing('shared')).toHaveLength(2);

      vi.unstubAllEnvs();
      expect((await get(addresses[0])).statusCode).toBe(200);
    });

    it("doesn't read a file over the size limit", async () => {
      // A good picture followed by nothing: it would decode, if it were read.
      write('shared/heavy.jpg', jpeg);
      truncateSync(at('shared/heavy.jpg'), MAX_FILE_BYTES + 1);

      expectNone(await get(await addressOf('heavy.jpg')));
      expect(makeThumbnail).not.toHaveBeenCalled();
    });

    it("doesn't try a broken picture again, until it changes", async () => {
      write('shared/broken.jpg', 'junk');
      const address = await addressOf('broken.jpg');

      expectNone(await get(address));
      expectNone(await get(address));
      expect(makeThumbnail).toHaveBeenCalledTimes(1);

      write('shared/broken.jpg', jpeg);
      expect((await get(await addressOf('broken.jpg'))).statusCode).toBe(200);
    });

    it.each(['notes.txt', 'old.bmp'])(
      'gives none through the link of %s',
      async (name) => {
        write(`shared/${name}`, jpeg);
        const link = await app.inject({
          method: 'POST',
          url: '/api/files/link',
          headers: { origin, cookie: cookies.alice },
          payload: { root: 'shared', path: name },
        });
        const id = (link.json().url as string).split('/').pop();

        expectNone(await get(`/api/thumbnails/${id}`));
        expect(makeThumbnail).not.toHaveBeenCalled();
      },
    );

    it('gives none for an ID that stands for nothing', async () => {
      expectNone(await get('/api/thumbnails/AAAAAAAAAAAAAAAA'));
    });
  });

  describe('keeping them', () => {
    it("saves it outside the family's files, for the app only", async () => {
      await thumbnailOf('a.jpg', jpeg);

      const [file] = saved();
      expect(saved()).toHaveLength(1);
      expect(file.startsWith(`${appDir}/thumbnails/`)).toBe(true);
      expect(file).toMatch(
        /\/([0-9a-f]{2})\/\1[0-9a-f]{62}\.2-[0-9a-z-]+\.webp$/,
      );
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
      expect(statSync(join(appDir, 'thumbnails')).mode & 0o777).toBe(0o700);
      expect(readdirSync(at('shared'))).toEqual(['a.jpg']);
    });

    it('sends the saved one the next time', async () => {
      write('shared/a.jpg', jpeg);
      const address = await addressOf('a.jpg');
      await get(address);
      // A marker shows where the next answer comes from.
      writeFileSync(saved()[0], 'the saved one');

      expect((await get(address)).body).toBe('the saved one');
      expect(makeThumbnail).toHaveBeenCalledTimes(1);
    });

    it('makes one again if the saved one is empty', async () => {
      write('shared/a.jpg', jpeg);
      const address = await addressOf('a.jpg');
      const first = await get(address);
      truncateSync(saved()[0], 0);

      expect((await get(address)).rawPayload).toEqual(first.rawPayload);
      expect(makeThumbnail).toHaveBeenCalledTimes(2);
    });

    it('makes a new one when the file changes, and drops the old', async () => {
      write('shared/a.jpg', jpeg);
      const before = await addressOf('a.jpg');
      const first = await get(before);
      const [oldFile] = saved();

      write('shared/a.jpg', picture('jpg', 400, 800));
      const after = await addressOf('a.jpg');
      const second = await get(after);

      expect(after).not.toBe(before);
      expect(second.headers.etag).not.toBe(first.headers.etag);
      expect(examine(second.rawPayload)).toMatchObject({
        width: 160,
        height: 320,
      });
      expect(saved()).toHaveLength(1);
      expect(saved()[0]).not.toBe(oldFile);
    });

    it('notices a change that keeps the size and the date', async () => {
      write('shared/a.jpg', jpeg);
      const date = new Date('2025-01-01T00:00:00Z');
      utimesSync(at('shared/a.jpg'), date, date);
      const before = await addressOf('a.jpg');

      const other = Buffer.from(jpeg);
      other[other.length - 10] ^= 1;
      writeFileSync(at('shared/a.jpg'), other);
      utimesSync(at('shared/a.jpg'), date, date);

      expect(await addressOf('a.jpg')).not.toBe(before);
    });

    it("keeps other pictures' thumbnails", async () => {
      await thumbnailOf('a.jpg', jpeg);
      await thumbnailOf('b.jpg', jpeg);
      write('shared/a.jpg', picture('jpg', 30, 30));
      await get(await addressOf('a.jpg'));

      expect(saved()).toHaveLength(2);
    });

    it('keeps one for a shared picture, whoever asks', async () => {
      write('shared/a.jpg', jpeg);
      const mine = await get(await addressOf('a.jpg', 'alice'), 'alice');
      const theirs = await get(await addressOf('a.jpg', 'bob'), 'bob');

      expect(theirs.rawPayload).toEqual(mine.rawPayload);
      expect(saved()).toHaveLength(1);
      expect(makeThumbnail).toHaveBeenCalledTimes(1);
    });

    it('still sends it when its own folder cannot be used', async () => {
      // A file where the folder should be: nothing can be read or saved.
      writeFileSync(join(appDir, 'thumbnails'), 'in the way');

      const response = await thumbnailOf('a.jpg', jpeg);
      rmSync(join(appDir, 'thumbnails'));

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/webp');
      expect(logs.join('')).toContain("Couldn't read a saved thumbnail");
      expect(logs.join('')).toContain("Couldn't save a thumbnail");
    });

    it("doesn't keep one of a file that changed while being read", async () => {
      write('shared/a.jpg', jpeg);
      const user = { username: 'alice' };
      const address = { root: 'shared', path: 'a.jpg' } as const;
      const first = await openFile(data, user, address);
      await first.handle.close();

      const result = await createThumbnails({
        dataDir: data,
        appDir,
        log: app.log,
      }).get(
        {
          absolutePath: first.absolutePath,
          version: fileVersion(first.stats),
        },
        async () => {
          const file = await openFile(data, user, address);
          const read = file.handle.read.bind(file.handle);
          // Someone writes to it right after it has been read.
          file.handle.read = (async (...args: Parameters<typeof read>) => {
            const answer = await read(...args);
            writeFileSync(at('shared/a.jpg'), 'more', { flag: 'a' });
            return answer;
          }) as typeof file.handle.read;
          return file;
        },
        new AbortController().signal,
      );

      expect(result).toEqual({ problem: 'changed' });
      expect(makeThumbnail).not.toHaveBeenCalled();
      expect(saved()).toEqual([]);
      expect(openInData()).toBe(0);
    });
  });

  describe('who may have one', () => {
    /** A picture whose thumbnail is saved already, and how to ask for it. */
    async function savedPicture() {
      write('shared/a.jpg', jpeg);
      const address = await addressOf('a.jpg');
      const first = await get(address);
      expect(saved()).toHaveLength(1);
      return { address, tag: String(first.headers.etag) };
    }

    /** Neither the picture, nor word that the browser's copy is still good. */
    async function expectRefused(address: string, tag: string) {
      expectNone(await get(address));
      expectNone(await get(address, 'alice', { 'if-none-match': tag }));
    }

    it('lets the browser reuse its copy, after checking', async () => {
      const { address, tag } = await savedPicture();

      for (const header of [tag, `W/${tag}`, `"other", ${tag}`]) {
        const response = await get(address, 'alice', {
          'if-none-match': header,
        });
        expect(response.statusCode).toBe(304);
        expect(response.rawPayload).toHaveLength(0);
        expect(response.headers).toMatchObject({
          etag: tag,
          'cache-control': 'private, no-cache',
        });
      }
      const stale = await get(address, 'alice', { 'if-none-match': '"old"' });
      expect(stale.statusCode).toBe(200);
    });

    it('asks for a session, also for a saved one', async () => {
      const { address, tag } = await savedPicture();

      const plain: Record<string, string> = {};
      for (const headers of [plain, { 'if-none-match': tag }]) {
        const response = await get(address, null, headers);
        expect(response.statusCode).toBe(401);
        expect(response.rawPayload.includes('WEBP')).toBe(false);
      }
    });

    it("refuses someone else's link, even to the same picture", async () => {
      const { address, tag } = await savedPicture();

      expectNone(await get(address, 'bob'));
      expectNone(await get(address, 'bob', { 'if-none-match': tag }));
    });

    it('asks `can` every time', async () => {
      const { address, tag } = await savedPicture();
      vi.mocked(can).mockReturnValue(false);

      await expectRefused(address, tag);
    });

    it.each([
      ['has been deleted', () => unlinkSync(at('shared/a.jpg'))],
      [
        'has been renamed',
        () => renameSync(at('shared/a.jpg'), at('shared/b.jpg')),
      ],
      [
        'has become a link to a private picture',
        () => {
          write('people/bob/private.jpg', jpeg);
          unlinkSync(at('shared/a.jpg'));
          symlinkSync('../people/bob/private.jpg', at('shared/a.jpg'));
        },
      ],
    ])('refuses a saved one once the file %s', async (_, change) => {
      const { address, tag } = await savedPicture();
      change();

      await expectRefused(address, tag);
    });
  });

  describe('many at once', () => {
    /** Holds every thumbnail back until `release` is called. */
    function holdBack() {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const state = { running: 0, most: 0, release };
      vi.mocked(makeThumbnail).mockImplementation(async (picture) => {
        state.most = Math.max(state.most, ++state.running);
        await held;
        state.running--;
        return realMake(picture);
      });
      return state;
    }

    async function pictures(count: number) {
      for (let i = 0; i < count; i++) write(`shared/${i}.jpg`, jpeg);
      const entries = await listing('shared');
      return entries.map((entry) => entry.thumbnail!);
    }

    const pause = () => new Promise((resolve) => setTimeout(resolve, 300));

    it('makes two at a time, holding no files open', async () => {
      const addresses = await pictures(8);
      const state = holdBack();
      const all = Promise.all(addresses.map((address) => get(address)));
      await pause();

      expect(state.running).toBe(2);
      // Two are being decoded, from memory; six wait. None has its file open.
      expect(openInData()).toBe(0);
      state.release();

      expect((await all).map((r) => r.statusCode)).toEqual(Array(8).fill(200));
      expect(state.most).toBe(2);
      expect(openInData()).toBe(0);
    });

    it('makes a picture once, however many ask at the same time', async () => {
      const [address] = await pictures(1);
      const state = holdBack();
      const all = Promise.all(Array.from({ length: 6 }, () => get(address)));
      await pause();
      state.release();

      expect((await all).map((r) => r.statusCode)).toEqual(Array(6).fill(200));
      expect(makeThumbnail).toHaveBeenCalledTimes(1);
    });

    // With a real connection: this depends on noticing that it was closed.
    it('skips the waiting ones whose browser has left', async () => {
      const addresses = await pictures(6);
      const server = await app.listen({ port: 0, host: '127.0.0.1' });
      const state = holdBack();
      const leaving = new AbortController();
      const ask = (address: string, signal?: AbortSignal) =>
        fetch(server + address, {
          headers: { cookie: cookies.alice },
          signal,
        }).then(
          (response) => response.status,
          () => 'left',
        );

      // Two start, two wait and then leave, two wait and stay.
      const running = addresses.slice(0, 2).map((a) => ask(a));
      await pause();
      const left = addresses.slice(2, 4).map((a) => ask(a, leaving.signal));
      await pause();
      const stayed = addresses.slice(4).map((a) => ask(a));
      await pause();
      leaving.abort();
      await pause();
      state.release();

      expect(await Promise.all([...running, ...stayed])).toEqual(
        Array(4).fill(200),
      );
      expect(await Promise.all(left)).toEqual(['left', 'left']);
      await pause();
      expect(makeThumbnail).toHaveBeenCalledTimes(4);
      expect(saved()).toHaveLength(4);
    });
  });

  it('sends the same picture that was saved', async () => {
    const response = await thumbnailOf('a.jpg', jpeg);

    expect(readFileSync(saved()[0])).toEqual(response.rawPayload);
  });
});
