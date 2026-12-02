import { argon2 } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashesFromBefore } from './passwords.fixtures.js';
import {
  DamagedPasswordHash,
  hashPassword,
  passwordProblem,
  verifyPassword,
} from './passwords.js';

// A GUARD IN FRONT OF THE REAL ARGON2. It runs only with the app's own settings.
// Anything else is refused without being run, so even a test of a broken version
// of the app can't use up the computer's memory. Never remove this, and never
// give other tests hashes with large numbers in them.
vi.mock('node:crypto', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:crypto')>();
  const guarded: typeof original.argon2 = (algorithm, parameters, done) => {
    const { memory, passes, parallelism, tagLength, nonce } = parameters;
    const usual =
      algorithm === 'argon2id' &&
      memory === 19456 &&
      passes === 2 &&
      parallelism === 1 &&
      tagLength === 32 &&
      (nonce as Buffer).length === 16;
    if (!usual) {
      return done(new Error('The test guard refused these settings'), null!);
    }
    original.argon2(algorithm, parameters, done);
  };
  return { ...original, argon2: vi.fn(guarded) };
});

// In braces: Vitest would call a returned function after the test, as cleanup.
beforeEach(() => {
  vi.mocked(argon2).mockClear();
});

const password = 'correct horse battery';
const FORMAT =
  /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/;

describe('password hashing', () => {
  it('saves Argon2id with the chosen settings, in the usual format', async () => {
    expect(await hashPassword(password)).toMatch(FORMAT);
  });

  it('asks Argon2 for exactly those settings', async () => {
    await hashPassword(password);

    expect(argon2).toHaveBeenCalledExactlyOnceWith(
      'argon2id',
      {
        message: password,
        nonce: expect.any(Buffer),
        memory: 19456,
        passes: 2,
        parallelism: 1,
        tagLength: 32,
      },
      expect.any(Function),
    );
  });

  it('accepts only the right password', async () => {
    const hash = await hashPassword(password);

    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, `${password} `)).toBe(false);
    expect(await verifyPassword(hash, 'Correct horse battery')).toBe(false);
  });

  it('gives the same password a different salt and hash each time', async () => {
    const [first, second] = await Promise.all([
      hashPassword(password),
      hashPassword(password),
    ]);

    expect(first.split('$')[4]).not.toBe(second.split('$')[4]);
    expect(first.split('$')[5]).not.toBe(second.split('$')[5]);
  });

  it('treats both Unicode forms of an accented password as the same', async () => {
    const composed = 'árvíztűrő tükörfúrógép'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);

    expect(await verifyPassword(await hashPassword(composed), decomposed)).toBe(
      true,
    );
    expect(await verifyPassword(await hashPassword(decomposed), composed)).toBe(
      true,
    );
  });
});

describe('hashes saved before, by the earlier library', () => {
  it.each(hashesFromBefore)('still work: $what', async ({ password, hash }) => {
    expect(await verifyPassword(hash, password)).toBe(true);
    expect(await verifyPassword(hash, `${password}!`)).toBe(false);
  });

  it('still work when the accents arrive the other way', async () => {
    const { password, hash } = hashesFromBefore.find(
      (one) => one.what === 'accented letters',
    )!;

    expect(await verifyPassword(hash, password.normalize('NFD'))).toBe(true);
  });
});

describe('a damaged saved hash', () => {
  const [{ hash: good }] = hashesFromBefore;
  const [, , , , salt, hash] = good.split('$');
  const settings = (text: string) => good.replace('m=19456,t=2,p=1', text);
  const withParts = (s: string, h: string) =>
    `$argon2id$v=19$m=19456,t=2,p=1$${s}$${h}`;

  it.each<[string, string]>([
    ['empty', ''],
    ['not a hash at all', 'correct horse battery'],
    // These ask for far more memory or work. Argon2 mustn't see them.
    ['about 4 TB of memory', settings('m=4294967295,t=2,p=1')],
    ['1 GB of memory', settings('m=1048576,t=2,p=1')],
    ['a little more memory', settings('m=19457,t=2,p=1')],
    ['less memory', settings('m=8,t=2,p=1')],
    ['a million passes', settings('m=19456,t=1000000,p=1')],
    ['no passes', settings('m=19456,t=0,p=1')],
    ['255 threads', settings('m=19456,t=2,p=255')],
    ['a zero in front of a number', settings('m=019456,t=2,p=1')],
    ['another order', settings('t=2,m=19456,p=1')],
    ['an extra setting', settings('m=19456,t=2,p=1,x=1')],
    ['another kind of Argon2', good.replace('argon2id', 'argon2i')],
    ['another version', good.replace('v=19', 'v=16')],
    ['no version', good.replace('v=19$', '')],
    ['a short salt', withParts(salt.slice(1), hash)],
    ['a long salt', withParts(`${salt}A`, hash)],
    ['a short hash', withParts(salt, hash.slice(1))],
    ['a long hash', withParts(salt, `${hash}A`)],
    ['no hash', `$argon2id$v=19$m=19456,t=2,p=1$${salt}`],
    ['`=` at the end', `${good}=`],
    ['a character base64 has not', withParts(`!${salt.slice(1)}`, hash)],
    ['a part too many', `${good}$x`],
    ['two hashes', `${good}${good}`],
    ['a line break at the end', `${good}\n`],
    ['a space in front', ` ${good}`],
    ['something in front', `x${good}`],
  ])('is refused before Argon2 runs: %s', async (_, damaged) => {
    expect(damaged).not.toBe(good);

    const refused = verifyPassword(damaged, password);

    await expect(refused).rejects.toThrow(DamagedPasswordHash);
    expect(argon2).not.toHaveBeenCalled();
  });

  // Errors are logged, and a hash doesn't belong in a log.
  it("isn't repeated in the error", async () => {
    const damaged = `${good}x`;

    const error = await verifyPassword(damaged, password).catch(String);

    expect(error).toContain('Resetting that password replaces it');
    expect(error).not.toContain(salt);
    expect(error).not.toContain(hash);
    expect(error).not.toContain(password);
  });
});

describe('passwordProblem', () => {
  it.each([
    'x'.repeat(12),
    'x'.repeat(128),
    ' '.repeat(12),
    // Each counts as one character, although JavaScript's length says two.
    '🔑'.repeat(128),
    'é'.normalize('NFD').repeat(128),
  ])('allows %j', (password) => {
    expect(passwordProblem(password)).toBeUndefined();
  });

  it.each([
    '',
    'x'.repeat(11),
    '🔑'.repeat(11),
    'é'.normalize('NFD').repeat(6),
  ])('rejects %j as too short', (password) => {
    expect(passwordProblem(password)).toContain('at least 12');
  });

  it('rejects a password that is too long', () => {
    expect(passwordProblem('x'.repeat(129))).toContain('at most 128');
  });
});
