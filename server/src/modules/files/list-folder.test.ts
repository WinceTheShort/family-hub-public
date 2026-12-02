// What happens if the disk changes while a folder is being listed, as it can
// through Samba or on the server itself. The tests make each change at an exact
// moment, by doing it right after one of the listing's own steps.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { open, readdir, readlink, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listFolder } from './list-folder.js';
import { resolvePath } from './resolve-path.js';

// The real functions, wrapped so that a test can act right after one of them.
vi.mock('./resolve-path.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./resolve-path.js')>();
  return { ...original, resolvePath: vi.fn(original.resolvePath) };
});
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...original,
    open: vi.fn(original.open),
    readlink: vi.fn(original.readlink),
    readdir: vi.fn(original.readdir),
  };
});

/** Makes `change` happen once, right after the next call of `step`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function after(step: (...args: any[]) => Promise<unknown>, change: () => void) {
  const mock = vi.mocked(step);
  const real = mock.getMockImplementation()!;
  mock.mockImplementationOnce(async (...args) => {
    const result = await real(...args);
    change();
    return result;
  });
}

const alice = { username: 'alice' };

describe('listing a folder while the disk changes', () => {
  let base: string;
  let data: string;

  const at = (path: string) => join(data, path);

  function write(path: string) {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), 'x');
  }

  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'family-hub-')));
    data = join(base, 'data');
    write('people/alice/albums/summer/mine.jpg');
    write('people/bob/albums/summer/PRIVATE.jpg');
  });

  afterEach(() => {
    vi.mocked(resolvePath).mockReset();
    vi.mocked(open).mockReset();
    vi.mocked(readlink).mockReset();
    vi.mocked(readdir).mockReset();
    rmSync(base, { recursive: true, force: true });
  });

  const list = (path = 'albums/summer') =>
    listFolder(data, alice, { root: 'home', path });

  const names = async (path?: string) =>
    (await list(path)).entries.map((entry) => entry.name).sort();

  /** Moves a folder away and puts a link to bob's in its place. */
  function swapForLink(path: string, target: string) {
    renameSync(at(path), at(`${path}-moved`));
    symlinkSync(at(target), at(path));
  }

  const swaps: [string, () => void][] = [
    [
      'the folder',
      () =>
        swapForLink('people/alice/albums/summer', 'people/bob/albums/summer'),
    ],
    [
      'a folder above it',
      () => swapForLink('people/alice/albums', 'people/bob/albums'),
    ],
    ['the whole home', () => swapForLink('people/alice', 'people/bob')],
  ];

  it('lists the folder when nothing changes', async () => {
    expect(await names()).toEqual(['mine.jpg']);
  });

  // Guards against the next tests passing because the swap leads nowhere.
  it.each(swaps)(
    'would show private files by name, if %s were swapped',
    async (_, swap) => {
      swap();

      expect(readdirSync(at('people/alice/albums/summer'))).toEqual([
        'PRIVATE.jpg',
      ]);
    },
  );

  it.each(swaps)(
    'refuses if %s is swapped right after the path was checked',
    async (_, swap) => {
      after(resolvePath, swap);

      await expect(list()).rejects.toMatchObject({ problem: 'changed' });
    },
  );

  it.each(swaps)(
    'lists the original if %s is swapped after the folder was opened',
    async (_, swap) => {
      // `readlink` is the last step of checking the open folder.
      after(readlink, swap);

      expect(await names()).toEqual(['mine.jpg']);
    },
  );

  it.each([
    [
      'removed',
      () => rmSync(at('people/alice/albums/summer'), { recursive: true }),
    ],
    [
      'replaced by a file',
      () => {
        rmSync(at('people/alice/albums/summer'), { recursive: true });
        write('people/alice/albums/summer');
      },
    ],
  ])(
    'refuses a folder %s right after the path was checked',
    async (_, change) => {
      after(resolvePath, change);

      await expect(list()).rejects.toMatchObject({ problem: 'changed' });
    },
  );

  it('leaves out an entry removed during the listing', async () => {
    write('people/alice/albums/summer/going.jpg');
    after(readdir, () =>
      unlinkSync(at('people/alice/albums/summer/going.jpg')),
    );

    expect(await names()).toEqual(['mine.jpg']);
  });

  it('leaves out an entry that became a link during the listing', async () => {
    write('people/alice/albums/summer/going.jpg');
    after(readdir, () => {
      unlinkSync(at('people/alice/albums/summer/going.jpg'));
      symlinkSync(
        at('people/bob/albums/summer/PRIVATE.jpg'),
        at('people/alice/albums/summer/going.jpg'),
      );
    });

    expect(await names()).toEqual(['mine.jpg']);
  });

  // Counting the process's open files wouldn't be reliable: Node closes a
  // forgotten one by itself, whenever it happens to collect garbage. Holding on
  // to each one prevents that, so each can be asked whether it was closed.
  describe('closes the folder', () => {
    let opened: FileHandle[];

    beforeEach(() => {
      opened = [];
      const real = vi.mocked(open).getMockImplementation()!;
      vi.mocked(open).mockImplementation(async (...args) => {
        const folder = await real(...args);
        opened.push(folder);
        return folder;
      });
    });

    /** A closed one has no file descriptor any more. */
    const expectOneClosed = () =>
      expect(opened.map((folder) => folder.fd)).toEqual([-1]);

    it('after listing it', async () => {
      await list();

      expectOneClosed();
    });

    it("when it isn't where it should be", async () => {
      after(resolvePath, swaps[1][1]);

      await expect(list()).rejects.toThrow('changed');

      expectOneClosed();
    });

    it('when listing it fails', async () => {
      vi.mocked(readdir).mockRejectedValueOnce(new Error('disk trouble'));

      await expect(list()).rejects.toThrow('disk trouble');

      expectOneClosed();
    });
  });
});
