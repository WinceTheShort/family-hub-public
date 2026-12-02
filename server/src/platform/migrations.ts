import type { DatabaseSync } from 'node:sqlite';

/**
 * SQL scripts that build the database, applied in order. Only append to this
 * list: never edit, reorder or remove a script that has been applied.
 */
export const migrations: readonly string[] = [
  // 1: Accounts. The username is also the name of the person's folder under
  // `people/`, so only characters that are safe in a path are allowed.
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE CHECK (
       length(username) BETWEEN 1 AND 32
       AND username GLOB '[a-z]*'
       AND username NOT GLOB '*[^a-z0-9_-]*'
       -- The checks above stop reading at a NUL character; this one doesn't.
       AND octet_length(username) = length(username)
     ),
     password_hash TEXT NOT NULL,
     created_at INTEGER NOT NULL DEFAULT (unixepoch())
   ) STRICT`,

  // 2: Login sessions. Only a SHA-256 hash of the cookie's token is stored.
  // Times are in seconds since 1970.
  `CREATE TABLE sessions (
     token_hash BLOB NOT NULL PRIMARY KEY CHECK (length(token_hash) = 32),
     user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL DEFAULT (unixepoch()),
     expires_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX sessions_user_id ON sessions (user_id)`,

  // 3: Short IDs that stand for a file, so that its path isn't in any URL. An
  // ID gives no access by itself. It names a place, not particular contents.
  `CREATE TABLE file_links (
     id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 16),
     user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
     root TEXT NOT NULL CHECK (root IN ('home', 'shared')),
     path TEXT NOT NULL,
     created_at INTEGER NOT NULL DEFAULT (unixepoch()),
     -- One link for each user and file.
     UNIQUE (user_id, root, path)
   ) STRICT`,
];

/**
 * Applies the scripts that haven't run yet, tracked in `user_version`.
 * Safe to run from several processes at the same time.
 */
export function migrate(db: DatabaseSync, scripts: readonly string[]): void {
  let pending = true;
  while (pending) {
    // IMMEDIATE takes the write lock before the version is read, so another
    // process can't apply the same script in between.
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('PRAGMA user_version').get();
      const version = Number(row?.user_version);
      if (version > scripts.length) {
        throw new Error(
          `Database version ${version} is newer than this app supports (${scripts.length})`,
        );
      }

      pending = version < scripts.length;
      if (pending) {
        db.exec(scripts[version]);
        db.exec(`PRAGMA user_version = ${version + 1}`);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
