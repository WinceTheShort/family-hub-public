import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword } from './passwords.js';
import { createSession } from './sessions.js';

/** A hash to check passwords against when there is no such user. */
export function createDecoyHash(): Promise<string> {
  return hashPassword(randomBytes(32).toString('base64url'));
}

/**
 * Checks a username and password and starts a session. Returns undefined if
 * they are wrong, without saying which one.
 */
export async function logIn(
  db: DatabaseSync,
  username: string,
  password: string,
  decoyHash: string,
): Promise<{ username: string; token: string } | undefined> {
  const user = db
    .prepare('SELECT id, password_hash FROM users WHERE username = ?')
    .get(username);

  // An unknown username still costs a password check. Otherwise a quick answer
  // would reveal that the account doesn't exist.
  const passwordHash = user ? String(user.password_hash) : decoyHash;
  const matches = await verifyPassword(passwordHash, password);
  if (!user || !matches) return undefined;

  // Fails if the password was reset while it was being checked.
  const token = createSession(db, Number(user.id), passwordHash);
  return token === undefined ? undefined : { username, token };
}
