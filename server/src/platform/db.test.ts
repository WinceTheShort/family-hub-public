import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  invalidUsernames,
  validUsernames,
} from '../modules/identity/usernames.fixtures.js';
import { openDatabase } from './db.js';

const addUser = (db: DatabaseSync, username: string) =>
  db
    .prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)')
    .run(username, 'not-a-real-hash').lastInsertRowid;

const addSession = (
  db: DatabaseSync,
  userId: number | bigint,
  tokenHash = new Uint8Array(32),
) =>
  db
    .prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
    )
    .run(tokenHash, userId, 2_000_000_000);

const count = (db: DatabaseSync, table: 'users' | 'sessions') =>
  db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n;

describe('database schema', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => db.close());

  it.each(validUsernames)('accepts the username %j', (username) => {
    addUser(db, username);

    expect(count(db, 'users')).toBe(1);
  });

  it.each(invalidUsernames)('rejects the username %j', (username) => {
    expect(() => addUser(db, username)).toThrow('CHECK');
  });

  it('rejects a username that is taken', () => {
    addUser(db, 'alice');

    expect(() => addUser(db, 'alice')).toThrow('UNIQUE');
  });

  it('rejects a session for a user that does not exist', () => {
    expect(() => addSession(db, 123)).toThrow('FOREIGN KEY');
  });

  it('rejects a token hash of the wrong length', () => {
    const userId = addUser(db, 'alice');

    expect(() => addSession(db, userId, new Uint8Array(16))).toThrow('CHECK');
  });

  it("deletes a user's sessions along with the user", () => {
    const alice = addUser(db, 'alice');
    const carol = addUser(db, 'carol');
    addSession(db, alice, new Uint8Array(32).fill(1));
    addSession(db, carol, new Uint8Array(32).fill(2));

    db.prepare('DELETE FROM users WHERE id = ?').run(alice);

    expect(count(db, 'sessions')).toBe(1);
  });
});

describe('openDatabase', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'family-hub-'));
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps the data when a database file is reopened', () => {
    const path = join(dir, 'test.db');
    const first = openDatabase(path);
    addUser(first, 'alice');
    first.close();

    const second = openDatabase(path);

    expect(count(second, 'users')).toBe(1);
    second.close();
  });
});
