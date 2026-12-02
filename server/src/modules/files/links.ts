// Short IDs that stand for files, so that URLs don't show paths. An ID gives no
// access by itself: whoever uses it needs a session, it has to be their own ID,
// and the path is checked again every time.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FileAddress, RootName } from './resolve-path.js';

/**
 * Returns the user's ID for a file, making one if there's none. Only for an
 * address that `resolvePath` has just accepted.
 */
export function linkFor(
  db: DatabaseSync,
  userId: number,
  { root, path }: FileAddress,
): string {
  // 12 random bytes make 16 characters.
  const newId = randomBytes(12).toString('base64url');
  // One statement, so two requests at once can't make two IDs. If the file has
  // one already, the "update" changes nothing, and it is returned.
  const row = db
    .prepare(
      `INSERT INTO file_links (id, user_id, root, path) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, root, path) DO UPDATE SET path = excluded.path
       RETURNING id`,
    )
    .get(newId, userId, root, path);
  return String(row?.id);
}

/**
 * The user's IDs for many files in one root, in the order asked, making the
 * missing ones. Only for addresses that have just been listed.
 *
 * A folder of photos is usually listed again and again, so this only reads when
 * every file has an ID already.
 */
export function linksFor(
  db: DatabaseSync,
  userId: number,
  root: RootName,
  paths: string[],
): string[] {
  const find = db.prepare(
    'SELECT id FROM file_links WHERE user_id = ? AND root = ? AND path = ?',
  );
  const found = paths.map((path) => find.get(userId, root, path)?.id);
  if (found.every((id) => id !== undefined)) return found.map(String);

  // One transaction: much faster than one for each new ID.
  db.exec('BEGIN IMMEDIATE');
  try {
    const ids = paths.map((path, index) => {
      const id = found[index];
      return id === undefined
        ? linkFor(db, userId, { root, path })
        : String(id);
    });
    db.exec('COMMIT');
    return ids;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** What an ID stands for, if it's this user's. */
export function findLink(
  db: DatabaseSync,
  userId: number,
  id: string,
): FileAddress | undefined {
  const row = db
    .prepare('SELECT root, path FROM file_links WHERE id = ? AND user_id = ?')
    .get(id, userId);
  return row && { root: String(row.root) as RootName, path: String(row.path) };
}
