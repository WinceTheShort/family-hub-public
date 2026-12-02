import { passwordProblem } from '../modules/identity/passwords.js';
import {
  assertCanCreate,
  assertUserExists,
  createUser,
  resetPassword,
  UserError,
} from '../modules/identity/users.js';
import { loadConfig } from '../platform/config.js';
import { databasePath, openDatabase } from '../platform/db.js';
import { askHidden, PromptCancelled } from './prompt.js';

const usage = `Usage:
  user create <username>
  user reset-password <username>`;

async function main(args: string[]): Promise<void> {
  const [command, username, ...extra] = args;
  const known = command === 'create' || command === 'reset-password';
  // A password given as an argument counts as an extra one and is refused.
  if (!known || username === undefined || extra.length > 0) {
    throw new UserError(usage);
  }
  if (!process.stdin.isTTY) {
    throw new UserError(
      "Run this in an interactive terminal. The password can't be piped in.",
    );
  }

  const config = loadConfig(process.env);
  const path = databasePath(config.appDir);
  console.log(`Database: ${path}`);
  const db = openDatabase(path);
  try {
    if (command === 'create') {
      // Checked before asking, so no password is typed for nothing.
      assertCanCreate(db, config.dataDir, username);
      await createUser(db, config.dataDir, username, await askNewPassword());
      console.log(
        `Created the account "${username}" (folder: people/${username}).`,
      );
    } else {
      assertUserExists(db, username);
      await resetPassword(db, username, await askNewPassword());
      console.log(
        `Changed the password of "${username}" and ended all their sessions.`,
      );
    }
  } finally {
    db.close();
  }
}

async function askNewPassword(): Promise<string> {
  const password = await askHidden('Password: ');
  // Reported before asking to type it again.
  const problem = passwordProblem(password);
  if (problem) throw new UserError(problem);
  if ((await askHidden('Repeat password: ')) !== password) {
    throw new UserError("The passwords don't match");
  }
  return password;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof PromptCancelled) console.error('Cancelled.');
  else if (error instanceof UserError) console.error(error.message);
  else console.error(error);
  process.exitCode = 1;
});
