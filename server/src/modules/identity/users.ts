import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { hashPassword, passwordProblem } from './passwords.js';

/** An expected problem with the input, with a message that can be shown. */
export class UserError extends Error {}

// The database enforces the same rule (see platform/migrations.ts).
const USERNAME = /^[a-z][a-z0-9_-]{0,31}$/;

/** Throws a `UserError` if an account with this name can't be created. */
export function assertCanCreate(
  db: DatabaseSync,
  dataDir: string,
  username: string,
): void {
  // Must come first: the name becomes part of a path below.
  if (!USERNAME.test(username)) {
    throw new UserError(
      'A username is 1-32 characters: a lowercase letter, then lowercase letters, digits, "_" or "-"',
    );
  }
  if (userExists(db, username)) throw alreadyExists(username);

  const folder = join(dataDir, 'people', username);
  // lstat doesn't follow symlinks, so a link to a folder is rejected too.
  if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new UserError(
      `There is no folder at ${folder}. Create it first (symlinks aren't allowed).`,
    );
  }
}

export function assertUserExists(db: DatabaseSync, username: string): void {
  if (!userExists(db, username)) throw unknownUser(username);
}

export async function createUser(
  db: DatabaseSync,
  dataDir: string,
  username: string,
  password: string,
): Promise<void> {
  assertCanCreate(db, dataDir, username);
  assertPasswordAllowed(password);
  const passwordHash = await hashPassword(password);

  try {
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(
      username,
      passwordHash,
    );
  } catch (error) {
    // Another process may have created it while the password was hashed.
    if (userExists(db, username)) throw alreadyExists(username);
    throw error;
  }
}

/** Changes the password and ends all of the user's sessions. */
export async function resetPassword(
  db: DatabaseSync,
  username: string,
  password: string,
): Promise<void> {
  assertUserExists(db, username);
  assertPasswordAllowed(password);
  // Hashing is slow, so it happens before the database is locked.
  const passwordHash = await hashPassword(password);

  // One transaction: both changes happen, or neither does.
  db.exec('BEGIN IMMEDIATE');
  try {
    const user = db
      .prepare(
        'UPDATE users SET password_hash = ? WHERE username = ? RETURNING id',
      )
      .get(passwordHash, username);
    if (!user) throw unknownUser(username);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function userExists(db: DatabaseSync, username: string): boolean {
  return (
    db.prepare('SELECT 1 FROM users WHERE username = ?').get(username) !==
    undefined
  );
}

function assertPasswordAllowed(password: string): void {
  const problem = passwordProblem(password);
  if (problem) throw new UserError(problem);
}

const alreadyExists = (username: string) =>
  new UserError(`The account "${username}" already exists`);

const unknownUser = (username: string) =>
  new UserError(`There is no account called "${username}"`);
