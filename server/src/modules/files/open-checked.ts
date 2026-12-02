import { constants } from 'node:fs';
import { open, readlink, type FileHandle } from 'node:fs/promises';
import { PathError } from './resolve-path.js';

// What opening says if the thing is gone, or is now something else: ENOTDIR for
// a file or link where a folder was, ELOOP for a link where a file was, ENXIO
// for a socket.
const CHANGED = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'ENXIO']);

/**
 * Opens, for reading, what `resolvePath` accepted, and makes sure that it's
 * still there: something may have been swapped for a symlink since the check.
 * Throws a `PathError` if so. The caller has to close it.
 *
 * What's read through the returned handle stays the same file or folder,
 * whatever happens to the names that led to it.
 *
 * Needs Linux: it relies on `/proc`.
 */
export async function openChecked(
  path: string,
  extraFlags = 0,
): Promise<FileHandle> {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
  let handle: FileHandle;
  try {
    // `O_NOFOLLOW` only refuses a link as the last name. `O_NONBLOCK` is for a
    // named pipe swapped in: opening one would otherwise wait for a writer, and
    // a few such waits would stall all of the server's file access.
    handle = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | extraFlags);
  } catch (error) {
    if (CHANGED.has(errorCode(error))) throw new PathError('changed');
    throw error;
  }

  try {
    // Linux says where the open thing really is, with every link followed. If a
    // link took us somewhere else, this differs from what was asked for.
    if ((await readlink(`/proc/self/fd/${handle.fd}`)) !== path) {
      throw new PathError('changed');
    }
  } catch (error) {
    await handle.close();
    throw error;
  }
  return handle;
}

export const errorCode = (error: unknown) =>
  (error as NodeJS.ErrnoException).code ?? '';
