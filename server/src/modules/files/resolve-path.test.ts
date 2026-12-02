import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { can } from '../access/can.js';
import {
  PathError,
  resolvePath,
  type PathProblem,
  type RootName,
} from './resolve-path.js';

// The real rules, wrapped so that tests can see and change what they're asked.
vi.mock('../access/can.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../access/can.js')>();
  return { ...original, can: vi.fn(original.can) };
});

const alice = { username: 'alice' };
// 255 bytes, the longest name Linux allows. `é` takes two bytes.
const longestName = `${'é'.repeat(127)}a`;
const composed = 'café.txt';
const decomposed = 'café.txt';

describe('the path resolver', () => {
  let base: string;
  let data: string;

  const at = (...names: string[]) => join(data, ...names);

  function folder(path: string) {
    mkdirSync(at(path), { recursive: true });
  }

  function file(path: string, content = 'x') {
    writeFileSync(at(path), content);
  }

  beforeAll(() => {
    // `realpath`, because the temporary folder itself may be behind a symlink.
    base = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
    data = join(base, 'data');

    folder('people/alice/photos');
    file('people/alice/photos/cat.jpg', 'meow!');
    folder('people/bob');
    file('people/bob/diary.txt');
    folder('shared/movies');
    file('shared/movies/film.mp4');
    mkdirSync(join(base, 'outside'));
    writeFileSync(join(base, 'outside', 'secret.txt'), 'x');

    // Names that look odd but are fine.
    for (const name of [
      'with space.txt',
      'árvíztűrő tükörfúrógép.txt',
      'emoji 😀.txt',
      composed,
      '%2e%2e',
      'a..b',
      'ends with a dot.',
      'back\\slash',
      'question?.txt',
      longestName,
    ]) {
      file(`people/alice/${name}`);
    }
    // The name a lone surrogate would turn into on the way to the disk.
    file('people/alice/odd�name');

    // Hidden names that exist.
    file('people/alice/.secret');
    folder('people/alice/.config');
    file('people/alice/.config/settings');

    // Symlinks, which only someone on the server could make.
    symlinkSync('../bob', at('people/alice/to-bob'));
    symlinkSync('../bob/diary.txt', at('people/alice/to-diary'));
    symlinkSync('photos', at('people/alice/to-own-photos'));
    symlinkSync('nowhere', at('people/alice/dangling'));
    symlinkSync(join(base, 'outside'), at('shared/to-outside'));
    // A whole home folder that is a link to another person's.
    symlinkSync('bob', at('people/dave'));
    // A file where a home folder should be.
    file('people/carol');

    execFileSync('mkfifo', [at('people/alice/pipe')]);
  });

  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const resolve = (path: string, root: RootName = 'home', user = alice) =>
    resolvePath(data, user, 'read', { root, path });

  /** The reason a path was refused. Fails if it wasn't refused that way. */
  async function problem(
    result: Promise<unknown>,
  ): Promise<PathProblem | 'accepted'> {
    try {
      await result;
      return 'accepted';
    } catch (error) {
      if (!(error instanceof PathError)) throw error;
      return error.problem;
    }
  }

  describe('accepts', () => {
    it('a file, and describes it', async () => {
      const result = await resolve('photos/cat.jpg');

      expect(result).toEqual({
        absolutePath: at('people/alice/photos/cat.jpg'),
        kind: 'file',
        size: 5,
        modified: expect.any(Date),
      });
    });

    it.each<[RootName, string, string]>([
      ['home', '', 'people/alice'],
      ['home', 'photos', 'people/alice/photos'],
      ['shared', '', 'shared'],
      ['shared', 'movies', 'shared/movies'],
    ])('the folder %s %j', async (root, path, expected) => {
      const result = await resolve(path, root);

      expect(result.kind).toBe('folder');
      expect(result.absolutePath).toBe(at(expected));
    });

    it('a file in the shared folder', async () => {
      expect((await resolve('movies/film.mp4', 'shared')).kind).toBe('file');
    });

    it.each([
      'with space.txt',
      'árvíztűrő tükörfúrógép.txt',
      'emoji 😀.txt',
      composed,
      '%2e%2e',
      'a..b',
      'ends with a dot.',
      'back\\slash',
      'question?.txt',
      longestName,
      'odd�name',
    ])('the name %j', async (name) => {
      expect((await resolve(name)).absolutePath).toBe(at('people/alice', name));
    });
  });

  it('takes "home" to be the folder of whoever asks', async () => {
    const bob = { username: 'bob' };

    const own = await resolve('diary.txt', 'home', bob);

    expect(own.absolutePath).toBe(at('people/bob/diary.txt'));
    expect(await problem(resolve('diary.txt'))).toBe('missing');
  });

  it.each([
    '/',
    '/etc/passwd',
    '/photos',
    'photos/',
    'photos//cat.jpg',
    '.',
    '..',
    './photos',
    'photos/.',
    'photos/..',
    '../bob/diary.txt',
    'photos/../../bob/diary.txt',
    '../../../outside/secret.txt',
    'to-bob/../photos',
    'photos/cat.jpg\0',
    'odd\uD800name',
    'odd\uDC00name',
    'a'.repeat(256),
    'é'.repeat(128),
    `${'a/'.repeat(2048)}a`,
  ])('refuses %j as invalid', async (path) => {
    expect(await problem(resolve(path))).toBe('invalid');
  });

  it.each([
    '.secret',
    '.config',
    '.config/settings',
    'photos/.not-there',
    '...',
    '..data',
    '.%2e',
  ])('refuses %j as hidden', async (path) => {
    expect(await problem(resolve(path))).toBe('hidden');
  });

  it.each<[string, RootName, string]>([
    ["a link to another person's folder", 'home', 'to-bob'],
    ['a file behind such a link', 'home', 'to-bob/diary.txt'],
    ["a link to another person's file", 'home', 'to-diary'],
    ['a link within the same root', 'home', 'to-own-photos'],
    ['a file behind that one', 'home', 'to-own-photos/cat.jpg'],
    ['a link to nothing', 'home', 'dangling'],
    ['a link out of the data folder', 'shared', 'to-outside'],
    ['a file behind that link', 'shared', 'to-outside/secret.txt'],
  ])('refuses %s', async (_, root, path) => {
    expect(await problem(resolve(path, root))).toBe('symlink');
  });

  it.each(['', 'diary.txt'])(
    'refuses a home folder that is a link (path %j)',
    async (path) => {
      const result = resolve(path, 'home', { username: 'dave' });

      expect(await problem(result)).toBe('symlink');
    },
  );

  it.each(['people', 'shared'])(
    'refuses everything if "%s" is a link',
    async (name) => {
      const other = join(base, `linked-${name}`);
      mkdirSync(other);
      symlinkSync(at(name), join(other, name));
      const root: RootName = name === 'shared' ? 'shared' : 'home';

      const result = resolvePath(other, alice, 'read', { root, path: '' });

      expect(await problem(result)).toBe('symlink');
    },
  );

  it.each([
    'not-there',
    'photos/not-there',
    'photos/cat.jpg/inside-a-file',
    'pipe/inside-a-pipe',
    decomposed,
    'Photos',
  ])('says %j is missing', async (path) => {
    expect(await problem(resolve(path))).toBe('missing');
  });

  it.each(['nobody', 'carol'])(
    'says the home folder of %s is missing',
    async (username) => {
      const result = resolve('', 'home', { username });

      expect(await problem(result)).toBe('missing');
    },
  );

  it('refuses a named pipe', async () => {
    expect(await problem(resolve('pipe'))).toBe('special');
  });

  it.each(['people', 'people/bob', '', '__proto__', 'constructor', 'Home'])(
    'refuses the root %j',
    async (root) => {
      expect(await problem(resolve('', root as RootName))).toBe('invalid');
    },
  );

  it.each([
    ['', 'invalid'],
    ['..', 'invalid'],
    ['alice/../bob', 'invalid'],
    ['alice/photos', 'invalid'],
    ['.hidden', 'hidden'],
  ])('refuses the username %j', async (username, expected) => {
    const result = resolve('', 'home', { username });

    expect(await problem(result)).toBe(expected);
  });

  it('checks the text before looking at the disk', async () => {
    const nowhere = join(base, 'no-data-folder');
    const address = { root: 'home' as const, path: 'fine/..' };

    const result = resolvePath(nowhere, alice, 'read', address);

    expect(await problem(result)).toBe('invalid');
  });

  describe('and permissions', () => {
    // Back to the real rules, with nothing recorded.
    afterEach(() => vi.mocked(can).mockReset());

    it.each<[RootName, string, string[]]>([
      ['home', '', ['people', 'alice']],
      ['home', 'photos/cat.jpg', ['people', 'alice', 'photos', 'cat.jpg']],
      ['shared', 'movies', ['shared', 'movies']],
    ])('asks about the real folder for %s %j', async (root, path, names) => {
      vi.mocked(can).mockClear();

      await resolve(path, root);

      expect(vi.mocked(can).mock.calls).toEqual([[alice, 'read', names]]);
    });

    // A real request can't be refused with today's roots, so the test makes
    // `can` say no.
    it.each([
      ['a file that exists', 'photos/cat.jpg'],
      ['something that is missing', 'not-there'],
      ['a symlink', 'to-bob'],
    ])('obeys a refusal for %s', async (_, path) => {
      vi.mocked(can).mockReturnValueOnce(false);

      expect(await problem(resolve(path))).toBe('forbidden');
    });

    it('refuses before looking at the disk', async () => {
      vi.mocked(can).mockReturnValueOnce(false);
      const nowhere = join(base, 'no-data-folder');
      const address = { root: 'shared' as const, path: '' };

      const result = resolvePath(nowhere, alice, 'read', address);

      // Looking would have said "missing".
      expect(await problem(result)).toBe('forbidden');
    });

    it("doesn't ask about a path that isn't acceptable", async () => {
      vi.mocked(can).mockClear();

      expect(await problem(resolve('../bob'))).toBe('invalid');
      expect(can).not.toHaveBeenCalled();
    });
  });

  // Root ignores permissions, so this can't be tested as root.
  it.skipIf(process.getuid?.() === 0)(
    "passes on errors that aren't about the path",
    async () => {
      folder('shared/locked/inside');
      chmodSync(at('shared/locked'), 0o000);

      try {
        await expect(resolve('locked/inside', 'shared')).rejects.toMatchObject({
          code: 'EACCES',
        });
      } finally {
        // Otherwise the temporary folder couldn't be removed.
        chmodSync(at('shared/locked'), 0o700);
      }
    },
  );

  // Tries every short combination of awkward names, instead of only the ones
  // someone thought of.
  it('never accepts anything outside the root, or hidden', async () => {
    const pieces = [
      '',
      '.',
      '..',
      'photos',
      'cat.jpg',
      'bob',
      'diary.txt',
      'to-bob',
      '.config',
      '%2e%2e',
    ];
    const paths = pieces.flatMap((a) =>
      pieces.flatMap((b) => pieces.map((c) => `${a}/${b}/${c}`)),
    );
    paths.push(...pieces);
    paths.push(...pieces.flatMap((a) => pieces.map((b) => `${a}/${b}`)));
    const home = at('people/alice');
    const escapes: string[] = [];
    let accepted = 0;

    for (const path of paths) {
      const result = await resolve(path).catch((error: unknown) => {
        if (error instanceof PathError) return undefined;
        throw error;
      });
      if (!result) continue;
      accepted++;
      // `realpath` follows every link, so it says where the file truly is.
      const inRoot = relative(home, realpathSync(result.absolutePath));
      const bad = inRoot.split(sep).some((name) => name.startsWith('.'));
      if (bad) escapes.push(path);
    }

    expect(escapes).toEqual([]);
    // Guards against the check passing because everything was refused.
    expect(accepted).toBeGreaterThanOrEqual(4);
  });
});
