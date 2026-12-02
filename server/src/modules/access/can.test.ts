import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { can, type Action } from './can.js';

const alice = { username: 'alice' };
const at = (path: string) => (path === '' ? [] : path.split('/'));

describe('can', () => {
  it.each([
    'people/alice',
    'people/alice/photos',
    'people/alice/photos/cat.jpg',
    // A name further down that happens to be another person's.
    'people/alice/bob',
    'shared',
    'shared/movies',
    'shared/music/artist/song.mp3',
    'shared/gallery',
  ])('lets alice read %j', (path) => {
    expect(can(alice, 'read', at(path))).toBe(true);
  });

  it.each([
    ['the data folder itself', ''],
    ['the folder of all homes', 'people'],
    ["another person's folder", 'people/bob'],
    ["something in another person's folder", 'people/bob/diary.txt'],
    ['a name that begins like hers', 'people/alicea'],
    ['a name that begins like hers, further down', 'people/alice-old/file'],
    ['a shorter name', 'people/ma'],
    ['her name in capitals', 'people/Alice'],
    ['a folder that begins like the shared one', 'shared-old'],
    ['the shared folder in capitals', 'Shared'],
    ['the folder of homes in capitals', 'People/alice'],
    ['any other folder', 'backups'],
    ['her name somewhere else', 'backups/alice'],
    ['a shared folder somewhere else', 'people/bob/shared'],
  ])('refuses %s', (_, path) => {
    expect(can(alice, 'read', at(path))).toBe(false);
  });

  it('gives each person their own folder', () => {
    const bob = { username: 'bob' };

    expect(can(bob, 'read', at('people/bob'))).toBe(true);
    expect(can(bob, 'read', at('people/alice'))).toBe(false);
    expect(can(bob, 'read', at('shared'))).toBe(true);
  });

  it.each<string[]>([
    ['shared', '..', 'people', 'bob'],
    ['people', 'alice', '..', 'bob'],
    ['people', 'alice', '..'],
    ['shared', '.'],
    ['shared', ''],
    ['', 'shared'],
    ['shared', '../people/bob'],
    ['people', 'alice', '../bob'],
    ['people', 'alice/../bob'],
    ['shared/movies'],
  ])('refuses the unsafe list %j %j %j %j', (...names) => {
    expect(can(alice, 'read', names)).toBe(false);
  });

  it.each(['write', 'delete', 'Read', ''])(
    'refuses the unknown action %j everywhere',
    (action) => {
      for (const path of ['people/alice', 'shared']) {
        expect(can(alice, action as Action, at(path))).toBe(false);
      }
    },
  );

  it.each([undefined, ''])(
    'gives no home to a user whose name is %j',
    (username) => {
      const nobody = { username: username as string };

      expect(can(nobody, 'read', ['people'])).toBe(false);
      expect(can(nobody, 'read', ['people', ''])).toBe(false);
      expect(can(nobody, 'read', ['people', 'alice'])).toBe(false);
    },
  );

  // Tries every short list of awkward names, instead of only the ones someone
  // thought of.
  it('allows exactly the two folders, in every combination', () => {
    const pieces = [
      'people',
      'alice',
      'alicea',
      'bob',
      'shared',
      'shared-old',
      'photos',
      '',
      '.',
      '..',
      'alice/x',
    ];
    let lists: string[][] = [[]];
    const all: string[][] = [[]];
    for (let length = 1; length <= 4; length++) {
      lists = lists.flatMap((list) => pieces.map((name) => [...list, name]));
      all.push(...lists);
    }

    // Says the same as the rules in another way: by looking at the path text.
    const expected = (names: string[]) => {
      const path = names.join('/');
      const unchanged =
        !names.some((name) => name.includes('/')) &&
        posix.normalize(path) === path &&
        !path.startsWith('..') &&
        !path.endsWith('/');
      return (
        unchanged &&
        ['shared', 'people/alice'].some(
          (folder) => path === folder || path.startsWith(`${folder}/`),
        )
      );
    };

    const wrong = all.filter(
      (names) => can(alice, 'read', names) !== expected(names),
    );

    expect(wrong).toEqual([]);
    // Guards against both sides refusing everything.
    expect(all.filter(expected).length).toBeGreaterThan(100);
  });
});
