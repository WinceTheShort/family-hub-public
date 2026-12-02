import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../platform/db.js';
import { verifyPassword } from './passwords.js';
import { invalidUsernames, validUsernames } from './usernames.fixtures.js';
import {
  assertCanCreate,
  createUser,
  resetPassword,
  UserError,
} from './users.js';

const password = 'first password here';
const newPassword = 'second password here';

describe('accounts', () => {
  let db: DatabaseSync;
  let dataDir: string;

  beforeEach(() => {
    db = openDatabase(':memory:');
    dataDir = mkdtempSync(join(tmpdir(), 'family-hub-'));
    mkdirSync(join(dataDir, 'people'));
    for (const name of ['alice', 'carol']) addFolder(name);
  });

  afterEach(() => {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const addFolder = (name: string) => mkdirSync(join(dataDir, 'people', name));

  const users = () =>
    db.prepare('SELECT username, password_hash FROM users ORDER BY id').all();

  const hashOf = (username: string) =>
    String(
      db
        .prepare('SELECT password_hash FROM users WHERE username = ?')
        .get(username)?.password_hash,
    );

  const addSession = (username: string, fill: number) =>
    db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, expires_at)
         SELECT ?, id, 2000000000 FROM users WHERE username = ?`,
      )
      .run(new Uint8Array(32).fill(fill), username);

  const sessionOwners = () =>
    db
      .prepare(
        `SELECT username FROM sessions JOIN users ON users.id = user_id
         ORDER BY username`,
      )
      .all()
      .map((row) => row.username);

  it.each(validUsernames.filter((name) => !['alice', 'carol'].includes(name)))(
    'allows the username %j',
    (username) => {
      addFolder(username);

      expect(() => assertCanCreate(db, dataDir, username)).not.toThrow();
    },
  );

  it.each(invalidUsernames)('rejects the username %j', (username) => {
    expect(() => assertCanCreate(db, dataDir, username)).toThrow(
      'A username is',
    );
  });

  it('creates an account that stores only a hash of the password', async () => {
    await createUser(db, dataDir, 'alice', password);

    expect(hashOf('alice')).not.toContain(password);
    expect(await verifyPassword(hashOf('alice'), password)).toBe(true);
  });

  it('rejects an account that already exists, keeping the old one', async () => {
    await createUser(db, dataDir, 'alice', password);
    const before = users();

    await expect(createUser(db, dataDir, 'alice', newPassword)).rejects.toThrow(
      'already exists',
    );
    expect(users()).toEqual(before);
  });

  it('reports a clear error when the same account is created twice at once', async () => {
    const results = await Promise.allSettled([
      createUser(db, dataDir, 'alice', password),
      createUser(db, dataDir, 'alice', newPassword),
    ]);

    const failures = results.filter((result) => result.status === 'rejected');
    expect(failures).toHaveLength(1);
    expect(failures[0].reason).toBeInstanceOf(UserError);
    expect(failures[0].reason.message).toContain('already exists');
    expect(users()).toHaveLength(1);
  });

  it.each(['missing', 'a file', 'a symlink'])(
    'rejects an account whose folder is %s',
    async (kind) => {
      const folder = join(dataDir, 'people', 'dave');
      if (kind === 'a file') writeFileSync(folder, '');
      if (kind === 'a symlink') {
        symlinkSync(join(dataDir, 'people', 'alice'), folder);
      }

      await expect(createUser(db, dataDir, 'dave', password)).rejects.toThrow(
        'no folder',
      );
      expect(users()).toEqual([]);
    },
  );

  it('rejects a short password without creating the account', async () => {
    await expect(createUser(db, dataDir, 'alice', 'short')).rejects.toThrow(
      'at least',
    );
    expect(users()).toEqual([]);
  });

  describe('resetting a password', () => {
    beforeEach(async () => {
      await createUser(db, dataDir, 'alice', password);
      await createUser(db, dataDir, 'carol', password);
      addSession('alice', 1);
      addSession('alice', 2);
      addSession('carol', 3);
    });

    it("replaces the password and ends only that user's sessions", async () => {
      const levisHash = hashOf('carol');

      await resetPassword(db, 'alice', newPassword);

      expect(await verifyPassword(hashOf('alice'), newPassword)).toBe(true);
      expect(await verifyPassword(hashOf('alice'), password)).toBe(false);
      expect(hashOf('carol')).toBe(levisHash);
      expect(sessionOwners()).toEqual(['carol']);
    });

    it("doesn't need the user's folder", async () => {
      rmSync(join(dataDir, 'people', 'alice'), { recursive: true });

      await expect(
        resetPassword(db, 'alice', newPassword),
      ).resolves.toBeUndefined();
    });

    it.each([
      ['an unknown user', 'bob', newPassword, 'no account'],
      ['a short password', 'alice', 'short', 'at least'],
    ])('changes nothing for %s', async (_, username, next, message) => {
      const before = users();

      await expect(resetPassword(db, username, next)).rejects.toThrow(message);

      expect(users()).toEqual(before);
      expect(sessionOwners()).toEqual(['alice', 'alice', 'carol']);
    });

    it('keeps the old password if ending the sessions fails', async () => {
      db.exec(`CREATE TRIGGER block BEFORE DELETE ON sessions
               BEGIN SELECT RAISE(ABORT, 'blocked'); END`);
      const before = users();

      await expect(resetPassword(db, 'alice', newPassword)).rejects.toThrow(
        'blocked',
      );

      expect(users()).toEqual(before);
      expect(sessionOwners()).toEqual(['alice', 'alice', 'carol']);
    });
  });
});
