import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { openDatabase } from '../../platform/db.js';
import { createDecoyHash, logIn } from './login.js';
import { hashPassword, verifyPassword } from './passwords.js';
import {
  deleteExpiredSessions,
  deleteSession,
  findSessionUser,
  SESSION_LIFETIME_SECONDS,
} from './sessions.js';
import { resetPassword } from './users.js';

// The real functions, wrapped so that a test can see how they were called.
vi.mock('./passwords.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./passwords.js')>();
  return { ...original, verifyPassword: vi.fn(original.verifyPassword) };
});

const password = 'árvíztűrő tükörfúrógép'.normalize('NFC');

describe('logging in and sessions', () => {
  let db: DatabaseSync;
  let passwordHash: string;
  let decoy: string;

  beforeAll(async () => {
    passwordHash = await hashPassword(password);
    decoy = await createDecoyHash();
  });

  beforeEach(() => {
    db = openDatabase(':memory:');
    for (const username of ['alice', 'carol']) {
      db.prepare(
        'INSERT INTO users (username, password_hash) VALUES (?, ?)',
      ).run(username, passwordHash);
    }
    vi.mocked(verifyPassword).mockClear();
  });

  afterEach(() => db.close());

  const sessions = () =>
    db
      .prepare(
        `SELECT token_hash, expires_at - created_at AS lifetime,
                typeof(expires_at) AS type
         FROM sessions`,
      )
      .all();

  async function token(username = 'alice'): Promise<string> {
    const login = await logIn(db, username, password, decoy);
    if (!login) throw new Error('Expected the login to work');
    return login.token;
  }

  const expire = (secondsAgo: number) =>
    db
      .prepare('UPDATE sessions SET expires_at = unixepoch() - ?')
      .run(secondsAgo);

  it('starts a session that stores only a hash of the token', async () => {
    const value = await token();

    expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sessions()).toEqual([
      {
        token_hash: new Uint8Array(createHash('sha256').update(value).digest()),
        lifetime: SESSION_LIFETIME_SECONDS,
        type: 'integer',
      },
    ]);
  });

  it('makes a new token for every login', async () => {
    expect(await token()).not.toBe(await token());
    expect(sessions()).toHaveLength(2);
  });

  it('accepts the other Unicode form of the password', async () => {
    const decomposed = password.normalize('NFD');
    expect(decomposed).not.toBe(password);

    expect(await logIn(db, 'alice', decomposed, decoy)).toBeDefined();
  });

  it.each([
    ['a wrong password', 'alice', 'not the password'],
    ['an empty password', 'alice', ''],
    ['an unknown user', 'ghost', password],
    ['a different capitalization', 'Alice', password],
    ['a trailing space', 'alice ', password],
    ['text hidden after a NUL character', 'alice\u0000x', password],
  ])('refuses %s', async (_, username, attempt) => {
    expect(await logIn(db, username, attempt, decoy)).toBeUndefined();
    expect(sessions()).toEqual([]);
  });

  it('checks a password for an unknown user too, against the decoy', async () => {
    await logIn(db, 'ghost', 'some password', decoy);

    expect(verifyPassword).toHaveBeenCalledExactlyOnceWith(
      decoy,
      'some password',
    );
  });

  it("refuses an unknown user even if the decoy's password matches", async () => {
    // `passwordHash` stands in for a decoy whose password is known.
    expect(await logIn(db, 'ghost', password, passwordHash)).toBeUndefined();
    expect(sessions()).toEqual([]);
  });

  it.each([
    [
      'the password is reset',
      "UPDATE users SET password_hash = 'new' WHERE username = 'alice'",
    ],
    ['the user is deleted', "DELETE FROM users WHERE username = 'alice'"],
  ])('starts no session if %s during the check', async (_, change) => {
    // This reads the user and starts checking the password, then pauses.
    const attempt = logIn(db, 'alice', password, decoy);
    db.exec(change);

    expect(await attempt).toBeUndefined();
    expect(sessions()).toEqual([]);
  });

  it('finds who a token belongs to', async () => {
    const alices = await token('alice');
    const levis = await token('carol');

    expect(findSessionUser(db, alices)?.username).toBe('alice');
    expect(findSessionUser(db, levis)?.username).toBe('carol');
  });

  it.each(['', 'made-up', 'a'.repeat(43)])(
    'finds nobody for the token %j',
    async (value) => {
      await token();

      expect(findSessionUser(db, value)).toBeUndefined();
    },
  );

  it.each([0, 60])(
    'refuses a session that expired %i seconds ago',
    async (age) => {
      const value = await token();
      expire(age);

      expect(findSessionUser(db, value)).toBeUndefined();
    },
  );

  it('deletes only the given session', async () => {
    const first = await token();
    const second = await token();

    deleteSession(db, first);

    expect(findSessionUser(db, first)).toBeUndefined();
    expect(findSessionUser(db, second)).toBeDefined();
  });

  it('deletes expired sessions and keeps the others', async () => {
    await token();
    expire(60);
    const current = await token();

    deleteExpiredSessions(db);

    expect(sessions()).toHaveLength(1);
    expect(findSessionUser(db, current)).toBeDefined();
  });

  it('ends sessions when the password is reset', async () => {
    const alices = await token('alice');
    const levis = await token('carol');

    await resetPassword(db, 'alice', 'a completely new password');

    expect(findSessionUser(db, alices)).toBeUndefined();
    expect(findSessionUser(db, levis)).toBeDefined();
  });
});
