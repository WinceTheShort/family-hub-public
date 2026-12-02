import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export interface Config {
  /** Root of the family's files, shared with Samba. */
  dataDir: string;
  /** The app's own storage, such as the database. Never inside `dataDir`. */
  appDir: string;
  /**
   * The built web app, which anyone can fetch without logging in. Never
   * overlaps the other two folders. Undefined serves the API only.
   */
  webDir: string | undefined;
  /**
   * The name of a file at the top of `dataDir` that's only on the data disk
   * (see data-disk.ts). Undefined checks for none.
   */
  dataMarker: string | undefined;
  host: string;
  port: number;
  /**
   * IP addresses or ranges, separated by commas, of proxies whose
   * `X-Forwarded-*` headers are believed. Undefined trusts none.
   */
  trustProxy: string | undefined;
}

/** Reads the configuration and creates the app storage folder if needed. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const dataDir = resolve(required(env, 'DATA_DIR'));
  if (!statSync(dataDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`DATA_DIR is not an existing folder: ${dataDir}`);
  }
  const realDataDir = realpathSync(dataDir);

  const appDir = resolve(required(env, 'APP_DIR'));
  // Checked before creating anything, and again with symlinks resolved.
  assertOutside(dataDir, appDir);
  mkdirSync(appDir, { recursive: true });
  const realAppDir = realpathSync(appDir);
  assertOutside(realDataDir, realAppDir);

  return {
    dataDir: realDataDir,
    appDir: realAppDir,
    webDir: loadWebDir(env, [realDataDir, realAppDir]),
    dataMarker: parseDataMarker(env.DATA_MARKER),
    host: env.HOST || '127.0.0.1',
    port: parsePort(env.PORT || '3000'),
    // Fastify checks the addresses when the app is built.
    trustProxy: env.TRUST_PROXY?.trim() || undefined,
  };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The real path of `WEB_DIR`, if it's set. */
function loadWebDir(
  env: NodeJS.ProcessEnv,
  privateDirs: string[],
): string | undefined {
  if (!env.WEB_DIR) return undefined;
  const webDir = resolve(env.WEB_DIR);
  if (!statSync(webDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`WEB_DIR is not an existing folder: ${webDir}`);
  }
  const realWebDir = realpathSync(webDir);
  // Everything in it is public, so it mustn't be in a private folder, or have
  // one inside it.
  for (const dir of privateDirs) {
    if (isInside(dir, realWebDir) || isInside(realWebDir, dir)) {
      throw new Error('WEB_DIR must not overlap DATA_DIR or APP_DIR');
    }
  }
  return realWebDir;
}

function assertOutside(dataDir: string, appDir: string): void {
  if (isInside(dataDir, appDir)) {
    throw new Error('APP_DIR must not be inside DATA_DIR');
  }
}

/** Whether `child` is `parent` itself, or anywhere below it. */
function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  const outside =
    path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
  return !outside;
}

// Not looked for here: the app has to start without the disk.
function parseDataMarker(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value.includes('/') || value === '.' || value === '..') {
    throw new Error(`DATA_MARKER must be a file name, not a path: ${value}`);
  }
  return value;
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT is not a valid port number: ${value}`);
  }
  return port;
}
