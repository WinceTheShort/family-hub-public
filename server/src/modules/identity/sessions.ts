import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/** How long a session lasts, counted from login. Using it doesn't extend it. */
export const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

export interface SessionUser {
  id: number;
  username: string;
}

/**
 * Starts a session and returns its token. Returns undefined if the user's
 * password hash is no longer `passwordHash`, which is the one that was checked.
 */
export function createSession(
  db: DatabaseSync,
  userId: number,
  passwordHash: string,
): string | undefined {
  const token = randomBytes(32).toString('base64url');
  // A single statement, so a password reset can't happen between the check and
  // the insert.
  const { changes } = db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       SELECT ?, id, unixepoch() + ? FROM users
       WHERE id = ? AND password_hash = ?`,
    )
    .run(hashToken(token), SESSION_LIFETIME_SECONDS, userId, passwordHash);
  return changes ? token : undefined;
}

/** Returns who a token belongs to, if its session exists and hasn't expired. */
export function findSessionUser(
  db: DatabaseSync,
  token: string,
): SessionUser | undefined {
  const row = db
    .prepare(
      `SELECT users.id, users.username FROM sessions
       JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = ? AND sessions.expires_at > unixepoch()`,
    )
    .get(hashToken(token));
  return row && { id: Number(row.id), username: String(row.username) };
}

export function deleteSession(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function deleteExpiredSessions(db: DatabaseSync): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= unixepoch()').run();
}

// A fast hash is enough here: unlike a password, a random 32-byte token can't
// be guessed.
function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
