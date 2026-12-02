// Passwords are hashed with the Argon2id that's built into Node (24.7 or newer).
// A package with compiled code did this before, and the home server's processor
// is too old for it.
//
// A hash is saved as text, in the usual format for Argon2:
//   $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
// with the salt and hash in base64, without `=` at the end.
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

export const MIN_PASSWORD_LENGTH = 12;
/** Limits the work a single login request can cause. */
export const MAX_PASSWORD_LENGTH = 128;

interface Settings {
  /** In KiB. */
  memory: number;
  passes: number;
  parallelism: number;
}

// OWASP's minimum for Argon2id: 19 MiB of memory, 2 passes, 1 thread.
const CURRENT: Settings = { memory: 19456, passes: 2, parallelism: 1 };

// A SAVED HASH SAYS HOW MUCH MEMORY AND WORK TO USE. Following whatever it says
// would let one damaged or tampered-with entry use up the computer's memory. So
// only these settings are accepted, and the numbers given to Argon2 are the ones
// written here, never read from the saved text.
//
// To make hashing stronger, change `CURRENT` and keep the old settings in this
// list, so that existing accounts can still log in.
const ACCEPTED: readonly Settings[] = [CURRENT];

const SALT_BYTES = 16;
const HASH_BYTES = 32;
// What follows the settings: 16 and 32 bytes in base64.
const SALT_AND_HASH = /^([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;

const startOf = ({ memory, passes, parallelism }: Settings) =>
  `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$`;

/**
 * A saved hash that isn't one the app would have made. Its message never has the
 * hash in it, because errors are logged.
 */
export class DamagedPasswordHash extends Error {
  constructor() {
    super(
      "A saved password hash isn't in a form the app accepts. Resetting that password replaces it.",
    );
    this.name = 'DamagedPasswordHash';
  }
}

/** Takes a saved hash apart. Throws `DamagedPasswordHash` if it's not right. */
function read(saved: string) {
  for (const settings of ACCEPTED) {
    const start = startOf(settings);
    if (!saved.startsWith(start)) continue;
    const parts = SALT_AND_HASH.exec(saved.slice(start.length));
    if (!parts) break;
    return {
      settings,
      salt: Buffer.from(parts[1], 'base64'),
      hash: Buffer.from(parts[2], 'base64'),
    };
  }
  throw new DamagedPasswordHash();
}

/** The calculation itself. It runs beside Node's other work, not in its way. */
function derive(
  password: string,
  salt: Buffer,
  settings: Settings,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: normalize(password),
        nonce: salt,
        ...settings,
        tagLength: HASH_BYTES,
      },
      (error, result) => (error ? reject(error) : resolve(result)),
    );
  });
}

/**
 * The same password can arrive as different Unicode sequences, such as "é" as
 * one character or as "e" followed by an accent mark. NFC makes them equal.
 */
function normalize(password: string): string {
  return password.normalize('NFC');
}

/** Returns why a new password isn't allowed, or undefined if it is. */
export function passwordProblem(password: string): string | undefined {
  // Spreading counts characters rather than UTF-16 units.
  const length = [...normalize(password)].length;
  if (length < MIN_PASSWORD_LENGTH) {
    return `The password must be at least ${MIN_PASSWORD_LENGTH} characters long`;
  }
  if (length > MAX_PASSWORD_LENGTH) {
    return `The password must be at most ${MAX_PASSWORD_LENGTH} characters long`;
  }
  return undefined;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, CURRENT);
  const text = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');
  return `${startOf(CURRENT)}${text(salt)}$${text(hash)}`;
}

/** Throws `DamagedPasswordHash` if the saved hash can't be one of the app's. */
export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  const saved = read(passwordHash);
  const hash = await derive(password, saved.salt, saved.settings);
  // Takes as long wherever the first difference is.
  return timingSafeEqual(hash, saved.hash);
}
