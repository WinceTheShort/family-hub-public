import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RootName } from '@family-hub/shared';
import { can, type Action } from '../access/can.js';

export type { RootName };

/** A file or folder, the way a client names it. */
export interface FileAddress {
  root: RootName;
  /** Names separated by `/`, inside the root. Empty for the root itself. */
  path: string;
}

export interface ResolvedPath {
  /** Where it is on disk. Never send this to a client. */
  absolutePath: string;
  kind: 'file' | 'folder';
  /** In bytes. For a folder, this says nothing about what's in it. */
  size: number;
  modified: Date;
}

/**
 * Why a path was refused. This is for logs and tests: tell clients "not found"
 * for all of them, so the answer reveals nothing about what's on disk.
 */
export type PathProblem =
  /** Not a path this app accepts, whatever is on disk. */
  | 'invalid'
  /** `can()` says the user may not do this there. */
  | 'forbidden'
  /** A name starts with a dot. */
  | 'hidden'
  | 'symlink'
  | 'missing'
  /** Something that's neither a file nor a folder, such as a named pipe. */
  | 'special'
  /** A folder was asked for, and this is a file. */
  | 'not-folder'
  /** A file was asked for, and this is a folder. */
  | 'not-file'
  /** It was replaced or removed while the request was being answered. */
  | 'changed';

export class PathError extends Error {
  readonly problem: PathProblem;

  constructor(problem: PathProblem) {
    super(`Path refused: ${problem}`);
    this.name = 'PathError';
    this.problem = problem;
  }
}

// What Linux allows. The first is for one name, the second for the whole path.
const MAX_NAME_BYTES = 255;
const MAX_PATH_BYTES = 4096;

/**
 * The only way to turn a client's `FileAddress` into a path on disk. It also
 * asks `can()` whether the user may do `action` there, so a caller can't forget
 * to. Throws a `PathError` if the path is refused. Other errors, such as the
 * disk denying access, are passed on: they mean something is wrong on the
 * server.
 *
 * The result only describes the disk as it was during the check: whatever opens
 * the file has to allow for it changing.
 *
 * `dataDir` must be a real path, without symlinks, as `loadConfig` returns it.
 */
export async function resolvePath(
  dataDir: string,
  user: { username: string },
  action: Action,
  { root, path }: FileAddress,
): Promise<ResolvedPath> {
  // The text is checked, and permission too, before the disk is touched.
  const rootNames = namesOfRoot(root, user.username);
  const names = [...rootNames, ...namesInPath(path)];
  // `can` is asked about the real folder, not about `home` or `shared`. With
  // those two roots it should always agree; it's there in case something above
  // is wrong. A refused user can't learn whether anything exists.
  if (!can(user, action, names)) throw new PathError('forbidden');

  // One name at a time, so that every part is checked before going further.
  // Together with the checks on the names, this keeps the result in the root.
  let current = dataDir;
  let stats: Stats | undefined;
  for (const [index, name] of names.entries()) {
    current = join(current, name);
    stats = await statItself(current);
    // Refused even if it points somewhere inside the same root.
    if (stats.isSymbolicLink()) throw new PathError('symlink');
    const isRoot = index === rootNames.length - 1;
    if (isRoot && !stats.isDirectory()) throw new PathError('missing');
  }

  // There is always at least the root's name, so `stats` is set.
  const found = stats!;
  // Opening a named pipe, for one, can wait forever.
  if (!found.isFile() && !found.isDirectory()) throw new PathError('special');

  return {
    absolutePath: current,
    kind: found.isDirectory() ? 'folder' : 'file',
    size: found.size,
    modified: found.mtime,
  };
}

/** Where a root is, as names below `dataDir`. */
function namesOfRoot(root: RootName, username: string): string[] {
  // The type says there are only two, but the value comes from a client.
  if (root === 'shared') return ['shared'];
  if (root !== 'home') throw new PathError('invalid');

  // The database already restricts usernames. This is checked again because the
  // name becomes part of a path.
  if (username.includes('/')) throw new PathError('invalid');
  checkName(username);
  return ['people', username];
}

/**
 * Splits a client's path into names. A bad path is refused, never repaired:
 * nothing is trimmed, decoded or normalized, so a name has to match the disk
 * exactly. `%2e%2e`, for example, is just a name with six characters.
 */
function namesInPath(path: string): string[] {
  if (Buffer.byteLength(path) > MAX_PATH_BYTES) throw new PathError('invalid');
  if (path === '') return [];

  const names = path.split('/');
  names.forEach(checkName);
  return names;
}

function checkName(name: string): void {
  const problem = nameProblem(name);
  if (problem) throw new PathError(problem);
}

/**
 * Why a single name isn't accepted, or undefined if it is. Folder listings use
 * this too, so that they only show what can be opened.
 */
export function nameProblem(name: string): 'invalid' | 'hidden' | undefined {
  // An empty name means a leading, trailing or double slash. A trailing slash
  // matters: with one, `lstat` follows a symlink.
  if (name === '' || name === '.' || name === '..') return 'invalid';
  if (name.startsWith('.')) return 'hidden';
  // Node refuses NUL. A lone surrogate (half of a two-part character) would be
  // replaced on the way to the disk, and could then match a different name.
  if (name.includes('\0') || /\p{Surrogate}/u.test(name)) return 'invalid';
  if (Buffer.byteLength(name) > MAX_NAME_BYTES) return 'invalid';
  return undefined;
}

// Errors that mean there's nothing at the path. ENOTDIR: a file was used as a
// folder.
const MISSING = new Set(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG']);

/** Like `stat`, but describes a symlink itself instead of its target. */
async function statItself(path: string): Promise<Stats> {
  try {
    return await lstat(path);
  } catch (error) {
    if (MISSING.has((error as NodeJS.ErrnoException).code ?? '')) {
      throw new PathError('missing');
    }
    throw error;
  }
}
