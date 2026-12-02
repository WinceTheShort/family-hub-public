// MAKING THUMBNAILS WHEN THEY'RE FIRST ASKED FOR, AND KEEPING THEM.
//
// They're kept in `APP_DIR/thumbnails`, outside the family's files. The folder
// can be deleted at any time: what's needed again is made again. Nothing here
// checks who's asking, so only call it after the file has been opened for them.
//
// A saved one is named after the file's place and version:
// `ab/ab12….<settings>-<version>.webp`. Thumbnails of files that have since been
// deleted or renamed stay behind.
import { createHash, randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { errorCode } from '../files/open-checked.js';
import { fileVersion, type OpenFile } from '../files/send-file.js';
import {
  makeThumbnail,
  PictureRefused,
  SETTINGS_VERSION,
  ToolUnavailable,
} from './make-thumbnail.js';
import { createQueue } from './queue.js';

// How many are made at once. Each runs programs of its own, which use one
// processor core, and a large picture can need hundreds of megabytes of memory.
const AT_ONCE = 2;
// A bigger file gets no thumbnail: it's read into memory whole.
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export type ThumbnailResult =
  | { data: Buffer }
  /**
   * `unmakeable`: this file can't have one. `unavailable`: the tools can't be
   * run. `changed`: it was written to meanwhile. `abandoned`: nobody was
   * waiting any more.
   */
  | { problem: 'unmakeable' | 'unavailable' | 'changed' | 'abandoned' };

/** Which thumbnail is meant: of one version of the file in one place. */
export interface Wanted {
  /** The file's real path, from `openFile`. */
  absolutePath: string;
  /** From `fileVersion`. */
  version: string;
}

export function createThumbnails({
  dataDir,
  appDir,
  log,
}: {
  dataDir: string;
  appDir: string;
  log: FastifyBaseLogger;
}) {
  const folder = join(appDir, 'thumbnails');
  // Files that were refused, so they aren't tried again and again. Only until
  // a restart.
  const unmakeable = new Set<string>();
  // So that missing tools are reported once, not for every picture.
  let saidUnavailable = false;
  const enqueue = createQueue<ThumbnailResult>(AT_ONCE);

  function placeOf({ absolutePath, version }: Wanted) {
    // Below the data folder, so that moving that folder changes nothing.
    const place = createHash('sha256')
      .update(relative(dataDir, absolutePath))
      .digest('hex');
    return {
      directory: join(folder, place.slice(0, 2)),
      place,
      name: `${place}.${SETTINGS_VERSION}-${version}.webp`,
    };
  }

  async function readSaved(wanted: Wanted): Promise<Buffer | undefined> {
    const { directory, name } = placeOf(wanted);
    try {
      const data = await readFile(join(directory, name));
      // Empty if the computer lost power while it was being written.
      return data.length > 0 ? data : undefined;
    } catch (error) {
      // Only saving work: without it, the picture is made again.
      if (errorCode(error) !== 'ENOENT') {
        log.warn({ err: error }, "Couldn't read a saved thumbnail");
      }
      return undefined;
    }
  }

  /** Saves it and removes older ones. A failure is only logged. */
  async function save(wanted: Wanted, data: Buffer) {
    const { directory, place, name } = placeOf(wanted);
    // Written under another name first, so that half a picture is never read.
    const unfinished = join(directory, `${randomUUID()}.tmp`);
    try {
      // For the app's user only: these are people's own pictures.
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(unfinished, data, { mode: 0o600 });
      await rename(unfinished, join(directory, name));
      for (const other of await readdir(directory)) {
        if (other.startsWith(`${place}.`) && other !== name) {
          await rm(join(directory, other), { force: true });
        }
      }
    } catch (error) {
      log.warn({ err: error }, "Couldn't save a thumbnail");
      await rm(unfinished, { force: true }).catch(() => {});
    }
  }

  async function make(
    wanted: Wanted,
    open: () => Promise<OpenFile>,
  ): Promise<ThumbnailResult> {
    // It may have been made while this one waited.
    const saved = await readSaved(wanted);
    if (saved) return { data: saved };

    const { name } = placeOf(wanted);
    const { handle, stats } = await open();
    let picture: Buffer | undefined;
    try {
      if (fileVersion(stats) !== wanted.version) return { problem: 'changed' };
      const size = Number(stats.size);
      if (size > MAX_FILE_BYTES) {
        unmakeable.add(name);
        return { problem: 'unmakeable' };
      }
      picture = await readWhole(handle, size);
      // Written to while being read, it could be half old and half new.
      const after = await handle.stat({ bigint: true });
      if (!picture || fileVersion(after) !== wanted.version) {
        return { problem: 'changed' };
      }
    } finally {
      await handle.close();
    }

    let data: Buffer;
    try {
      data = await makeThumbnail(picture);
    } catch (error) {
      if (error instanceof PictureRefused) {
        unmakeable.add(name);
        // The tools only saw a copy, so the reason names none of the files.
        log.info({ reason: error.message }, "Couldn't make a thumbnail");
        return { problem: 'unmakeable' };
      }
      // Not the file's fault, so it's tried again next time.
      if (error instanceof ToolUnavailable) {
        if (!saidUnavailable) {
          log.warn({ reason: error.message }, 'Thumbnails need the vips tools');
          saidUnavailable = true;
        }
        return { problem: 'unavailable' };
      }
      throw error;
    }
    saidUnavailable = false;
    await save(wanted, data);
    return { data };
  }

  return {
    /**
     * The saved thumbnail, or a new one. `open` opens the file again when it's
     * its turn, so waiting requests hold no files open. `signal` says that
     * whoever asked has left.
     */
    async get(
      wanted: Wanted,
      open: () => Promise<OpenFile>,
      signal: AbortSignal,
    ): Promise<ThumbnailResult> {
      const saved = await readSaved(wanted);
      if (saved) return { data: saved };

      const { name } = placeOf(wanted);
      if (unmakeable.has(name)) return { problem: 'unmakeable' };

      const result = await enqueue(name, signal, () => make(wanted, open));
      return result ?? { problem: 'abandoned' };
    },
  };
}

/** The file's first `size` bytes. Undefined if it has become shorter. */
async function readWhole(
  handle: FileHandle,
  size: number,
): Promise<Buffer | undefined> {
  // No more than `size` is read, even if the file keeps growing.
  const buffer = Buffer.alloc(size);
  let filled = 0;
  while (filled < size) {
    const { bytesRead } = await handle.read(
      buffer,
      filled,
      size - filled,
      filled,
    );
    if (bytesRead === 0) return undefined;
    filled += bytesRead;
  }
  return buffer;
}
