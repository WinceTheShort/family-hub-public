import { isUtf8 } from 'node:buffer';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { FolderEntry } from '@family-hub/shared';
import { can } from '../access/can.js';
import { inlineType } from './file-types.js';
import { errorCode, openChecked } from './open-checked.js';
import {
  nameProblem,
  PathError,
  resolvePath,
  type FileAddress,
} from './resolve-path.js';
import { fileVersion } from './send-file.js';

export interface FolderContents {
  entries: FolderEntry[];
  /** The names that get a thumbnail, each with its file's version. */
  thumbnailVersions: Map<string, string>;
  /** How many names were left out because they aren't valid UTF-8. */
  unreadableNames: number;
}

/**
 * Lists a folder for a user. Throws a `PathError` if the path is refused. Only
 * what `resolvePath` would accept is listed.
 *
 * Needs Linux: it relies on `/proc`.
 */
export async function listFolder(
  dataDir: string,
  user: { username: string },
  address: FileAddress,
): Promise<FolderContents> {
  const resolved = await resolvePath(dataDir, user, 'read', address);
  if (resolved.kind !== 'folder') throw new PathError('not-folder');

  const folder = await openChecked(
    resolved.absolutePath,
    constants.O_DIRECTORY,
  );
  try {
    // While the folder is open, this path leads to that very folder, whatever
    // happens meanwhile to the names that led to it. So everything is read
    // through it, and never through the names again.
    const pinned = `/proc/self/fd/${folder.fd}`;
    const location = relative(dataDir, resolved.absolutePath).split(sep);
    let unreadableNames = 0;
    const thumbnailVersions = new Map<string, string>();

    // As bytes: Linux allows names that aren't text.
    const names = await readdir(pinned, { encoding: 'buffer' });
    const entries = await Promise.all(
      names.map(async (bytes) => {
        // Turned into text, such a name would no longer match the file.
        if (!isUtf8(bytes)) {
          unreadableNames++;
          return undefined;
        }
        const name = bytes.toString();
        if (nameProblem(name)) return undefined;
        if (!can(user, 'read', [...location, name])) return undefined;
        const stats = await statEntry(`${pinned}/${name}`);
        if (stats?.isFile() && inlineType(name)?.thumbnail) {
          thumbnailVersions.set(name, fileVersion(stats));
        }
        return describe(name, stats);
      }),
    );

    return {
      entries: entries.filter((entry) => entry !== undefined),
      thumbnailVersions,
      unreadableNames,
    };
  } finally {
    await folder.close();
  }
}

/** Describes a symlink itself, not its target. Undefined if it's gone. */
async function statEntry(path: string): Promise<BigIntStats | undefined> {
  try {
    // Exact numbers, the same as for an open file: versions have to match.
    return await lstat(path, { bigint: true });
  } catch (error) {
    // Someone, over Samba for instance, removed it just now.
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** Undefined for anything that isn't listed, such as a symlink. */
function describe(
  name: string,
  stats: BigIntStats | undefined,
): FolderEntry | undefined {
  const modified = stats?.mtime.toISOString();
  if (stats?.isDirectory()) {
    return { name, kind: 'folder', modified: modified! };
  }
  if (stats?.isFile()) {
    return {
      name,
      kind: 'file',
      size: Number(stats.size),
      modified: modified!,
      // From the same list that decides how the file is sent.
      view: inlineType(name)?.kind,
    };
  }
  return undefined;
}
