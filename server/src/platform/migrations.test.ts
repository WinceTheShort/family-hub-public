import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { migrate, migrations } from './migrations.js';

const version = (db: DatabaseSync) =>
  db.prepare('PRAGMA user_version').get()?.user_version;

const tables = (db: DatabaseSync) =>
  db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
    )
    .all()
    .map((row) => row.name);

describe('migrate', () => {
  const first = 'CREATE TABLE a (id INTEGER)';
  const second = 'CREATE TABLE b (id INTEGER)';

  it('applies only the new scripts', () => {
    const db = new DatabaseSync(':memory:');

    migrate(db, [first]);
    migrate(db, [first, second]);
    migrate(db, [first, second]);

    expect(tables(db)).toEqual(['a', 'b']);
    expect(version(db)).toBe(2);
  });

  it('rolls back a script that fails', () => {
    const db = new DatabaseSync(':memory:');

    expect(() =>
      migrate(db, [first, `${second}; INSERT INTO missing VALUES (1)`]),
    ).toThrow('missing');

    expect(tables(db)).toEqual(['a']);
    expect(version(db)).toBe(1);
  });

  it('refuses a database from a newer version of the app', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db, [first]);

    expect(() => migrate(db, [])).toThrow('newer');
  });
});

describe("the app's own scripts", () => {
  /** A database as it was before file links, with an account and a session. */
  function before() {
    const db = new DatabaseSync(':memory:');
    migrate(db, migrations.slice(0, 2));
    db.exec(
      "INSERT INTO users (id, username, password_hash) VALUES (7, 'alice', 'hash')",
    );
    db.exec(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (zeroblob(32), 7, 1)',
    );
    return db;
  }

  const link = (id: string, userId: number, root: string, path: string) =>
    `INSERT INTO file_links (id, user_id, root, path)
     VALUES ('${id}', ${userId}, '${root}', '${path}')`;

  it('add file links and keep accounts and sessions', () => {
    const db = before();
    const rows = () => [
      db.prepare('SELECT * FROM users').all(),
      db.prepare('SELECT * FROM sessions').all(),
    ];
    const old = rows();

    migrate(db, migrations);

    expect(rows()).toEqual(old);
    expect(tables(db)).toEqual(['file_links', 'sessions', 'users']);
    expect(version(db)).toBe(migrations.length);
  });

  it('keep one link for each user and file', () => {
    const db = before();
    migrate(db, migrations);
    db.exec(link('a'.repeat(16), 7, 'home', 'x'));

    expect(() => db.exec(link('b'.repeat(16), 7, 'home', 'x'))).toThrow(
      'UNIQUE',
    );
    expect(() => db.exec(link('a'.repeat(16), 7, 'home', 'y'))).toThrow(
      'UNIQUE',
    );
    // The same path in the other root is another file.
    db.exec(link('c'.repeat(16), 7, 'shared', 'x'));
  });

  it.each([
    ['a short ID', link('short', 7, 'home', 'x')],
    ['an unknown root', link('a'.repeat(16), 7, 'people', 'x')],
    ['an unknown user', link('a'.repeat(16), 8, 'home', 'x')],
  ])('refuse a link with %s', (_, statement) => {
    const db = before();
    migrate(db, migrations);

    expect(() => db.exec(statement)).toThrow('constraint');
  });

  it("remove a user's links with the account", () => {
    const db = before();
    migrate(db, migrations);
    db.exec(link('a'.repeat(16), 7, 'home', 'x'));

    db.exec('DELETE FROM users WHERE id = 7');

    expect(db.prepare('SELECT * FROM file_links').all()).toEqual([]);
  });
});
