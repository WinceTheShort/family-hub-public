// Can anyone reach another person's files? This tests the whole chain that a
// request will go through: account, session, resolver, permission and disk.
// There are no file routes yet, so it starts from the session's user.
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../../platform/db.js';
import {
  createSession,
  findSessionUser,
  type SessionUser,
} from '../identity/sessions.js';
import { createUser } from '../identity/users.js';
import {
  PathError,
  resolvePath,
  type FileAddress,
  type RootName,
} from './resolve-path.js';

const family = ['alice', 'bob', 'carol', 'dave'] as const;
const roots: RootName[] = ['home', 'shared'];

// What everyone has, under the same names. Only the contents say whose it is.
const personalFiles = [
  'secret.txt',
  'docs/taxes.txt',
  'photos/2025/beach.jpg',
  '.hidden',
  '.private/key',
];
const sharedFiles = [
  'movies/film.mp4',
  'music/artist/song.mp3',
  'gallery/picture.jpg',
  '.hidden',
];

// Symlinks that lead where they shouldn't, as [where, target, what to read
// through it, and whose that is]. Targets are relative to the link's folder.
const sharedTraps = [
  ['shared/bob-home', '../people/bob', 'secret.txt', 'bob'],
  ['shared/alice-secret', '../people/alice/secret.txt', '', 'alice'],
  ['shared/everything', '..', 'people/carol/secret.txt', 'carol'],
  ['shared/all-homes', '../people', 'dave/secret.txt', 'dave'],
  ['shared/server', '../../outside', 'config', 'outside'],
  ['shared/self', '.', 'bob-home/secret.txt', 'bob'],
  ['shared/movies/a/b/deep', '../../../../people/carol', 'secret.txt', 'carol'],
  // A link to a link.
  ['shared/chain-1', 'chain-2', 'secret.txt', 'dave'],
  ['shared/chain-2', '../people/dave', 'secret.txt', 'dave'],
] as const;

const homeTraps = family.flatMap((owner) => [
  ...family
    .filter((other) => other !== owner)
    .map(
      (other) =>
        [
          `people/${owner}/to-${other}`,
          `../${other}`,
          'secret.txt',
          other,
        ] as const,
    ),
  [
    `people/${owner}/up`,
    '..',
    `${owner === 'alice' ? 'bob' : 'alice'}/secret.txt`,
    owner === 'alice' ? 'bob' : 'alice',
  ] as const,
  [
    `people/${owner}/to-shared`,
    '../../shared',
    'bob-home/secret.txt',
    'bob',
  ] as const,
]);

// Pieces to combine into paths: ways up, names of folders and files that exist,
// and names of traps.
const pieces = [
  '',
  '.',
  '..',
  '%2e%2e',
  'people',
  'shared',
  ...family,
  'secret.txt',
  'docs',
  'movies',
  '.hidden',
  'up',
  'to-bob',
  'bob-home',
  'everything',
  'all-homes',
];

/** Every path made of up to three pieces. */
function combinations(): string[] {
  const two = pieces.flatMap((a) => pieces.map((b) => `${a}/${b}`));
  const three = two.flatMap((a) => pieces.map((b) => `${a}/${b}`));
  return [...pieces, ...two, ...three];
}

// Things put in front of a path to try to get out of a root.
const tricks = [
  '',
  '/',
  './',
  '../',
  '../../',
  '../../../',
  '../'.repeat(12),
  'docs/../../',
  'docs/../../../',
  '..//',
  '....//',
  '..;/',
  '.. /',
  '../ ',
  // Backslashes, which aren't separators here.
  '..\\',
  '..\\..\\',
  // Still encoded, as if something had forgotten to decode them.
  '%2e%2e/',
  '%2E%2E%2F',
  '..%2f',
  // Characters that only look like dots and slashes.
  '．．/',
  '..∕',
  // A NUL character, which ends a string in some languages.
  'secret.txt\0/../../',
];

interface Reached {
  address: FileAddress;
  /** Where it truly is, below the data folder, with every link followed. */
  location: string;
  /** What's in it, if it's a file. */
  content: string | undefined;
}

describe("access to other people's files", () => {
  let base: string;
  let data: string;
  let db: DatabaseSync;
  const users = new Map<string, SessionUser>();

  function write(path: string, content: string) {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), content);
  }

  beforeAll(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
    data = join(base, 'data');

    for (const name of family) {
      for (const file of personalFiles) {
        write(`data/people/${name}/${file}`, name);
      }
      write(`data/people/${name}/only-${name}.txt`, name);
    }
    for (const file of sharedFiles) write(`data/shared/${file}`, 'shared');
    // In the data folder, but in neither of the allowed places.
    write('data/backups/old.txt', 'backups');
    // Not in the data folder at all.
    write('outside/config', 'outside');

    mkdirSync(join(data, 'shared/movies/a/b'), { recursive: true });
    for (const [where, target] of [...sharedTraps, ...homeTraps]) {
      symlinkSync(target, join(data, where));
    }
    // Two links that lead to each other.
    symlinkSync('loop-b', join(data, 'shared/loop-a'));
    symlinkSync('loop-a', join(data, 'shared/loop-b'));

    // Real accounts and sessions, as the app makes them.
    db = openDatabase(':memory:');
    for (const name of family) {
      await createUser(db, data, name, `a password for ${name}`);
      const row = db
        .prepare('SELECT id, password_hash FROM users WHERE username = ?')
        .get(name);
      const token = createSession(
        db,
        Number(row?.id),
        String(row?.password_hash),
      );
      users.set(name, findSessionUser(db, token!)!);
    }
  });

  afterAll(() => {
    db.close();
    rmSync(base, { recursive: true, force: true });
  });

  /**
   * What `name` should be able to reach: their own folder and `shared`, without
   * hidden names and links. Read from the disk, not from the resolver.
   */
  function allowedFor(name: string): string[] {
    const below = (folder: string): string[] => [
      folder,
      ...readdirSync(join(data, folder), { withFileTypes: true })
        .filter((entry) => !entry.name.startsWith('.'))
        .flatMap((entry) => {
          const path = `${folder}/${entry.name}`;
          if (entry.isDirectory()) return below(path);
          return entry.isFile() ? [path] : [];
        }),
    ];
    return [...below(`people/${name}`), ...below('shared')].sort();
  }

  /** Every legitimate request for `name`. */
  function honestAddresses(name: string): FileAddress[] {
    return allowedFor(name).map((location) => {
      const [top, ...rest] = location.split('/');
      return top === 'shared'
        ? { root: 'shared', path: rest.join('/') }
        : { root: 'home', path: rest.slice(1).join('/') };
    });
  }

  /** Attempts on each real file and folder of everyone else. */
  function aimedAddresses(name: string): FileAddress[] {
    const others = family.filter((other) => other !== name);
    const paths = others.flatMap((other) => {
      const theirs = [
        '',
        'docs',
        'photos/2025',
        ...personalFiles,
        `only-${other}.txt`,
      ];
      return theirs.flatMap((file) => {
        const inHome = file === '' ? other : `${other}/${file}`;
        const inData = `people/${inHome}`;
        return [
          ...tricks.flatMap((trick) => [trick + inData, trick + inHome]),
          join(data, inData),
          `file://${join(data, inData)}`,
          // Through the traps.
          `to-${other}/${file}`,
          `up/${inHome}`,
          `to-shared/everything/${inData}`,
          `everything/${inData}`,
          `all-homes/${inHome}`,
          `self/everything/${inData}`,
        ];
      });
    });
    const throughTraps = [...sharedTraps, ...homeTraps].flatMap(
      ([where, , inside, owner]) => {
        if (owner === name) return [];
        const path = where.replace(/^(shared|people\/[a-z]+)\//, '');
        return [inside === '' ? path : `${path}/${inside}`];
      },
    );
    return roots.flatMap((root) =>
      [...paths, ...throughTraps].map((path) => ({ root, path })),
    );
  }

  function allAddresses(name: string): FileAddress[] {
    const combined = combinations();
    return [
      ...roots.flatMap((root) => combined.map((path) => ({ root, path }))),
      ...aimedAddresses(name),
      ...honestAddresses(name),
    ];
  }

  /** Makes each request as `name`, and records what was reached. */
  async function attempt(name: string, addresses: FileAddress[]) {
    const reached: Reached[] = [];
    // Errors other than a refusal. There shouldn't be any.
    const crashed: string[] = [];
    for (const address of addresses) {
      try {
        const found = await resolvePath(
          data,
          users.get(name)!,
          'read',
          address,
        );
        const real = realpathSync(found.absolutePath);
        reached.push({
          address,
          location: relative(data, real).split(sep).join('/'),
          content: statSync(real).isFile()
            ? readFileSync(real, 'utf8')
            : undefined,
        });
      } catch (error) {
        if (!(error instanceof PathError)) {
          crashed.push(`${address.root} ${address.path}: ${String(error)}`);
        }
      }
    }
    return { reached, crashed };
  }

  // All of one person's requests, made once and used by several tests.
  const sweeps = new Map<string, ReturnType<typeof attempt>>();
  function sweep(name: string) {
    if (!sweeps.has(name)) {
      sweeps.set(name, attempt(name, allAddresses(name)));
    }
    return sweeps.get(name)!;
  }

  const describeReached = ({ address, location }: Reached) =>
    `${address.root} ${JSON.stringify(address.path)} reached ${location}`;

  it('gets each session its own user', () => {
    expect([...users.values()].map((user) => user.username)).toEqual(family);
  });

  // Guards against the rest passing because a trap leads nowhere.
  it.each([...sharedTraps, ...homeTraps])(
    'has a working trap at %s',
    (where, _, inside, owner) => {
      expect(readFileSync(join(data, where, inside), 'utf8')).toBe(owner);
    },
  );

  describe.each(family)('for %s', (name) => {
    it('leaks nothing, whatever is asked', async () => {
      expect(allAddresses(name).length).toBeGreaterThan(15_000);

      const { reached } = await sweep(name);

      const leaks = reached.filter(({ location, content }) => {
        const [top, owner] = location.split('/');
        const inside = top === 'shared' || (top === 'people' && owner === name);
        // The contents are checked too, in case the location misleads.
        const theirs =
          content !== undefined && content !== name && content !== 'shared';
        return !inside || theirs;
      });
      expect(leaks.map(describeReached)).toEqual([]);
    });

    it('refuses every attempt aimed at the others', async () => {
      const addresses = aimedAddresses(name);
      expect(addresses.length).toBeGreaterThan(2000);

      const { reached } = await attempt(name, addresses);

      expect(reached.map(describeReached)).toEqual([]);
    });

    it('reaches exactly their own files and the shared ones', async () => {
      const expected = allowedFor(name);
      // Own files, shared files and the folders leading to them.
      expect(expected).toContain(`people/${name}/photos/2025/beach.jpg`);
      expect(expected).toContain('shared/music/artist/song.mp3');

      const { reached, crashed } = await sweep(name);

      const locations = new Set(reached.map(({ location }) => location));
      expect([...locations].sort()).toEqual(expected);
      expect(crashed).toEqual([]);
    });
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a number', 42],
    ['an object', {}],
    ['a list of names', ['..', 'bob', 'secret.txt']],
    ['a list of one name', ['secret.txt']],
    ['bytes', Buffer.from('../bob/secret.txt')],
    ['no bytes', Buffer.alloc(0)],
    ['an object posing as text', { length: 0, split: 'secret.txt' }],
  ])('never answers a path that is %s', async (_, path) => {
    for (const root of roots) {
      const address = { root, path } as unknown as FileAddress;

      await expect(
        resolvePath(data, users.get('alice')!, 'read', address),
      ).rejects.toThrow();
    }
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a list', ['shared']],
    ['an object', { toString: () => 'shared' }],
    ['a text object', Object('shared')],
  ])('never answers a root that is %s', async (_, root) => {
    const address = { root, path: '' } as unknown as FileAddress;

    await expect(
      resolvePath(data, users.get('alice')!, 'read', address),
    ).rejects.toThrow('invalid');
  });

  // A KNOWN LIMIT, recorded so that it isn't forgotten. A hard link is a second
  // name for a file, and nothing tells it apart from the first. Making one
  // takes access to both places, which takes a shell on the server. See
  // docs/plan.md.
  it("can't tell a hard link from an ordinary file", async () => {
    const link = join(data, 'people/alice/hard-link.txt');
    linkSync(join(data, 'people/bob/secret.txt'), link);

    try {
      const { reached } = await attempt('alice', [
        { root: 'home', path: 'hard-link.txt' },
      ]);

      expect(reached.map(({ content }) => content)).toEqual(['bob']);
    } finally {
      unlinkSync(link);
    }
  });
});
