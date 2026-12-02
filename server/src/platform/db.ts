import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate, migrations } from './migrations.js';

/** Where the database is. The server and the commands must use the same file. */
export function databasePath(appDir: string): string {
  return join(appDir, 'family-hub.db');
}

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    // Wait instead of failing when another process, such as a command, writes.
    // Set first, so it also covers the statements below.
    db.exec('PRAGMA busy_timeout = 5000');
    enableWal(db);
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, migrations);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/**
 * Switches the database to WAL mode. While a new database is being switched by
 * another process, SQLite can report it as locked right away, without waiting
 * for `busy_timeout`, so this retries.
 */
function enableWal(db: DatabaseSync): void {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode = WAL');
      return;
    } catch (error) {
      if (!isBusy(error) || Date.now() >= deadline) throw error;
      sleep(20);
    }
  }
}

function isBusy(error: unknown): boolean {
  // 5 is SQLITE_BUSY.
  return error instanceof Error && 'errcode' in error && error.errcode === 5;
}

/** Blocks the thread. Only for startup, before any requests are served. */
function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
