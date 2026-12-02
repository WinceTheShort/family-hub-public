import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FolderEntry, RootName } from '@family-hub/shared';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildApp } from '../../app.js';
import { openDatabase } from '../../platform/db.js';
import { can } from '../access/can.js';
import { SESSION_COOKIE } from '../identity/session-guard.js';
import { createUser } from '../identity/users.js';
import { resolvePath } from './resolve-path.js';

// The real rules, wrapped so that one test can refuse something.
vi.mock('../access/can.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../access/can.js')>();
  return { ...original, can: vi.fn(original.can) };
});

const origin = 'http://localhost';
const people = ['alice', 'bob'] as const;
type Person = (typeof people)[number];
const other = (person: Person): Person =>
  person === 'alice' ? 'bob' : 'alice';
const modified = expect.stringMatching(
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
);

describe('POST /api/files/list', () => {
  let base: string;
  let data: string;
  let app: ReturnType<typeof buildApp>;
  const logs: string[] = [];
  const cookies = {} as Record<Person, string>;

  function write(path: string, content: string) {
    mkdirSync(dirname(join(data, path)), { recursive: true });
    writeFileSync(join(data, path), content);
  }

  beforeAll(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
    data = join(base, 'data');

    for (const name of people) {
      // The same in both homes, plus one name that only this person has.
      write(`people/${name}/notes.txt`, name);
      write(`people/${name}/photos/cat.jpg`, 'meow!');
      write(`people/${name}/only-${name}.txt`, name);
      write(`people/${name}/.hidden`, name);
    }
    write('shared/movies/film.mp4', 'film');
    write('shared/.hidden', 'x');
    mkdirSync(join(data, 'shared/empty'));

    // Things that mustn't be listed or opened.
    symlinkSync('../bob', join(data, 'people/alice/to-bob'));
    symlinkSync('../people/bob', join(data, 'shared/bob-home'));
    execFileSync('mkfifo', [join(data, 'people/alice/pipe')]);

    const db = openDatabase(':memory:');
    for (const name of people) {
      await createUser(db, data, name, `a password for ${name}`);
    }
    app = buildApp(
      { db, dataDir: data, appDir: join(base, 'app') },
      { logger: { level: 'trace', stream: { write: (l) => logs.push(l) } } },
    );

    for (const name of people) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin },
        payload: { username: name, password: `a password for ${name}` },
      });
      cookies[name] = `${SESSION_COOKIE}=${response.cookies[0].value}`;
    }
  });

  afterAll(async () => {
    await app.close();
    rmSync(base, { recursive: true, force: true });
  });

  afterEach(() => vi.mocked(can).mockReset());

  const send = (
    payload: unknown,
    as: Person | undefined = 'alice',
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/files/list',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(as ? { cookie: cookies[as] } : {}),
        ...headers,
      },
      // As text, so that a test can send exactly what it wants.
      payload:
        typeof payload === 'string' ? payload : JSON.stringify(payload ?? {}),
    });

  const list = (root: RootName, path: string, as: Person = 'alice') =>
    send({ root, path }, as);

  const entriesOf = (response: Awaited<ReturnType<typeof send>>) =>
    (response.json().entries as FolderEntry[]).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    );

  const namesOf = (response: Awaited<ReturnType<typeof send>>) =>
    entriesOf(response).map((entry) => entry.name);

  function expectNotFound(response: Awaited<ReturnType<typeof send>>) {
    expect(response.statusCode).toBe(404);
    expect(response.body).toBe('{"message":"Not found"}');
    expect(response.headers['cache-control']).toBe('no-store');
  }

  it.each(people)("lists %s's own folder", async (name) => {
    const response = await list('home', '', name);

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    // Exactly this: no hidden names, links or pipes, and no other fields.
    expect(entriesOf(response)).toStrictEqual([
      {
        name: 'notes.txt',
        kind: 'file',
        size: name.length,
        modified,
        view: 'text',
      },
      {
        name: `only-${name}.txt`,
        kind: 'file',
        size: name.length,
        modified,
        view: 'text',
      },
      { name: 'photos', kind: 'folder', modified },
    ]);
  });

  it.each(people)('lets %s list the shared folder', async (name) => {
    expect(namesOf(await list('shared', '', name))).toEqual([
      'empty',
      'movies',
    ]);
    expect(entriesOf(await list('shared', 'movies', name))).toStrictEqual([
      { name: 'film.mp4', kind: 'file', size: 4, modified, view: 'video' },
    ]);
    expect(entriesOf(await list('shared', 'empty', name))).toEqual([]);
  });

  it('says how each file can be shown, if at all', async () => {
    const files = {
      'a.JPG': 'image',
      'b.webm': 'video',
      'c.flac': 'audio',
      'd.pdf': 'pdf',
      'e.md': 'text',
      'f.html': undefined,
      'g.svg': undefined,
      'h.avi': undefined,
      'i.zip': undefined,
      'no-ending': undefined,
      'x.constructor': undefined,
    };
    for (const file of Object.keys(files)) write(`shared/kinds/${file}`, 'x');
    // A folder's name decides nothing.
    mkdirSync(join(data, 'shared/kinds/holiday.jpg'));

    const entries = entriesOf(await list('shared', 'kinds'));
    // Other tests list the shared folder.
    rmSync(join(data, 'shared/kinds'), { recursive: true });

    expect(
      Object.fromEntries(entries.map((entry) => [entry.name, entry.view])),
    ).toStrictEqual({ ...files, 'holiday.jpg': undefined });
    // Left out altogether, not sent as null.
    expect(entries.find((e) => e.name === 'f.html')).not.toHaveProperty('view');
    expect(entries.find((e) => e.name === 'holiday.jpg')).not.toHaveProperty(
      'view',
    );
  });

  describe('thumbnail addresses', () => {
    const ADDRESS =
      /^\/api\/thumbnails\/([\w-]{16})\?v=[0-9a-z]+(-[0-9a-z]+){3}$/;

    beforeAll(() => {
      for (const file of ['a.jpg', 'b.PNG', 'c.bmp', 'd.txt', 'e.svg']) {
        write(`shared/pictures/${file}`, 'x');
      }
      mkdirSync(join(data, 'shared/pictures/album.jpg'));
      symlinkSync('a.jpg', join(data, 'shared/pictures/link.jpg'));
    });

    // Other tests list the shared folder.
    afterAll(() => {
      rmSync(join(data, 'shared/pictures'), { recursive: true });
    });

    const thumbnails = async (person: Person = 'alice') => {
      const response = await list('shared', 'pictures', person);
      return Object.fromEntries(
        entriesOf(response).map((entry) => [entry.name, entry.thumbnail]),
      );
    };
    const idOf = (address: string | undefined) => address?.match(ADDRESS)?.[1];

    it('go to pictures that get one, and to nothing else', async () => {
      expect(await thumbnails()).toStrictEqual({
        'a.jpg': expect.stringMatching(ADDRESS),
        'b.PNG': expect.stringMatching(ADDRESS),
        'c.bmp': undefined,
        'd.txt': undefined,
        'e.svg': undefined,
        'album.jpg': undefined,
      });
    });

    it('stay the same while the files do', async () => {
      expect(await thumbnails()).toStrictEqual(await thumbnails());
    });

    it('change when a file does, keeping its ID', async () => {
      const before = await thumbnails();
      writeFileSync(join(data, 'shared/pictures/a.jpg'), 'another picture');
      const after = await thumbnails();

      expect(after['a.jpg']).not.toBe(before['a.jpg']);
      expect(idOf(after['a.jpg'])).toBe(idOf(before['a.jpg']));
      expect(after['b.PNG']).toBe(before['b.PNG']);
    });

    it("use the file's own link, one for each person", async () => {
      const [mine, theirs] = [await thumbnails(), await thumbnails('bob')];
      const link = await app.inject({
        method: 'POST',
        url: '/api/files/link',
        headers: { origin, cookie: cookies.alice },
        payload: { root: 'shared', path: 'pictures/a.jpg' },
      });

      expect(link.json().url).toBe(`/api/files/content/${idOf(mine['a.jpg'])}`);
      expect(idOf(theirs['a.jpg'])).not.toBe(idOf(mine['a.jpg']));
    });

    it('add links for new pictures to the ones there are', async () => {
      const before = await thumbnails();
      writeFileSync(join(data, 'shared/pictures/new.jpg'), 'x');
      const after = await thumbnails();
      unlinkSync(join(data, 'shared/pictures/new.jpg'));

      expect(idOf(after['new.jpg'])).toBeDefined();
      expect(idOf(after['a.jpg'])).toBe(idOf(before['a.jpg']));
      expect(new Set(Object.values(after).filter(Boolean)).size).toBe(3);
    });
  });

  it('lists a folder further down', async () => {
    expect(namesOf(await list('home', 'photos'))).toEqual(['cat.jpg']);
  });

  it.each(people)(
    "doesn't let %s list the other person's folder",
    async (name) => {
      const them = other(name);
      const attempts: [RootName, string][] = [
        ['home', `../${them}`],
        ['home', `photos/../../${them}`],
        ['home', them],
        ['home', `people/${them}`],
        ['home', `/people/${them}`],
        ['home', join(data, 'people', them)],
        ['home', `%2e%2e/${them}`],
        ['home', `to-${them}`],
        ['shared', `../people/${them}`],
        ['shared', `movies/../../people/${them}`],
        ['shared', 'bob-home'],
        ['shared', 'bob-home/photos'],
        ['shared', `people/${them}`],
      ];

      for (const [root, path] of attempts) {
        const response = await list(root, path, name);

        expectNotFound(response);
        expect(response.body).not.toContain(`only-${them}`);
      }
    },
  );

  it.each<[string, RootName, string]>([
    ['something missing', 'home', 'not-there'],
    ['a file', 'home', 'notes.txt'],
    ['a hidden file', 'home', '.hidden'],
    ['a symlink', 'home', 'to-bob'],
    ['a named pipe', 'home', 'pipe'],
    ['a bad path', 'home', 'photos/'],
  ])('gives the same "not found" for %s', async (_, root, path) => {
    expectNotFound(await list(root, path));
  });

  it('gives "not found" for half of a two-part character', async () => {
    // Sent as an escape, which JSON turns into the lone character.
    expectNotFound(await send('{"root":"home","path":"odd\\ud800name"}'));
  });

  it.each([
    ['an unknown root', { root: 'people', path: '' }],
    ['no root', { path: '' }],
    ['no path', { root: 'home' }],
    ['a number as the path', { root: 'home', path: 1 }],
    ['a list as the path', { root: 'home', path: ['..'] }],
    ['a list as the root', { root: ['home'], path: '' }],
    ['a null path', { root: 'home', path: null }],
    ['a very long path', { root: 'home', path: 'a'.repeat(4097) }],
    ['broken JSON', '{ "root": '],
    ['a list as the body', []],
  ])('answers 400 to %s', async (_, body) => {
    const response = await send(body);

    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain('entries');
    expect(response.body).not.toContain(base);
  });

  it('takes the user from the session, whatever the body says', async () => {
    const response = await send({
      root: 'home',
      path: '',
      username: 'bob',
      user: { username: 'bob' },
    });

    expect(namesOf(response)).toContain('only-alice.txt');
    expect(namesOf(response)).not.toContain('only-bob.txt');
  });

  it('needs a session', async () => {
    const response = await send({ root: 'shared', path: '' }, undefined, {
      cookie: `${SESSION_COOKIE}=made-up`,
    });

    expect(response.statusCode).toBe(401);
    expect(response.body).not.toContain('movies');
  });

  it('refuses a request from another website', async () => {
    const response = await send({ root: 'shared', path: '' }, 'alice', {
      origin: 'https://evil.example',
    });

    expect(response.statusCode).toBe(403);
    expect(response.body).not.toContain('movies');
  });

  it('refuses a large body', async () => {
    const response = await send({
      root: 'home',
      path: '',
      padding: 'a'.repeat(40_000),
    });

    expect(response.statusCode).toBe(413);
  });

  it('has no GET form, which would put the path in the URL', async () => {
    const response = await app.inject({
      url: '/api/files/list?root=home&path=',
      headers: { cookie: cookies.alice },
    });

    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('entries');
  });

  it('only lists what can be opened', async () => {
    for (const root of ['home', 'shared'] as const) {
      for (const name of namesOf(await list(root, ''))) {
        await expect(
          resolvePath(data, { username: 'alice' }, 'read', {
            root,
            path: name,
          }),
        ).resolves.toBeDefined();
      }
    }
  });

  it('leaves out an entry that the user may not read', async () => {
    const real = vi.mocked(can).getMockImplementation()!;
    vi.mocked(can).mockImplementation((user, action, location) =>
      location.at(-1) === 'movies' ? false : real(user, action, location),
    );

    expect(namesOf(await list('shared', ''))).toEqual(['empty']);
  });

  it("leaves out names that aren't valid UTF-8, and logs how many", async () => {
    write('shared/latin/fine.txt', 'x');
    // `café` as an old Windows computer might have written it: one byte for é.
    writeFileSync(
      Buffer.concat([
        Buffer.from(join(data, 'shared/latin/caf')),
        Buffer.from([0xe9]),
      ]),
      'x',
    );
    logs.length = 0;

    const response = await list('shared', 'latin');

    expect(namesOf(response)).toEqual(['fine.txt']);
    expect(logs.join('')).toContain('"unreadableNames":1');
  });

  it('lists a large folder', async () => {
    for (let i = 0; i < 3000; i++) write(`shared/large/IMG_${i}.jpg`, '');

    const response = await list('shared', 'large');

    expect(entriesOf(response)).toHaveLength(3000);
  });

  it('keeps requested paths out of the logs', async () => {
    write('shared/Zebra-Folder/Zebra-File.txt', 'x');
    logs.length = 0;

    await list('shared', 'Zebra-Folder');
    await list('shared', 'Zebra-Folder/Zebra-Missing');
    await list('home', '../Zebra-Escape');
    await send({ root: 'home', path: ['Zebra-List'] });
    await send('{ "root": "home", "path": "Zebra-Broken');

    const text = logs.join('');
    expect(text).not.toContain('Zebra');
    // The logging did happen, with the reasons.
    expect(text).toContain('"url":"/api/files/list"');
    expect(text).toContain('"problem":"missing"');
    expect(text).toContain('"problem":"invalid"');
  });

  // Root ignores permissions, so this can't be tested as root.
  it.skipIf(process.getuid?.() === 0)(
    "doesn't send the details of an unexpected error",
    async () => {
      mkdirSync(join(data, 'shared/locked'));
      chmodSync(join(data, 'shared/locked'), 0o000);
      logs.length = 0;

      try {
        const response = await list('shared', 'locked');

        expect(response.statusCode).toBe(500);
        expect(response.body).toBe(
          '{"message":"Something went wrong on the server"}',
        );
        // The server's own log has what's needed to fix it.
        expect(logs.join('')).toContain('EACCES');
        expect(logs.join('')).toContain(join(data, 'shared/locked'));
      } finally {
        chmodSync(join(data, 'shared/locked'), 0o700);
        rmSync(join(data, 'shared/locked'), { recursive: true });
      }
    },
  );
});
