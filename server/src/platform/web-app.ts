// Serves the built web app. All of it is public: the login page has to load
// before there's a session. What's private is behind the API.
//
// The build is read into memory at startup, and each file gets a route of its
// own. So a request is never turned into a path on disk, and no route matches
// more than one address. A new build needs a restart.
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';

/**
 * The web app's pages, which all get `index.html`. A test compares them with
 * `web/src/app/App.tsx`. Other addresses are treated like any unknown URL, so a
 * page that's missing here works through the app's links but not by its address.
 */
export const PAGE_PATHS = ['/', '/login', '/files', '/music'];

const ENTRY_PAGE = 'index.html';

// The kinds of files in a build. For a new kind, add its ending here.
const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

// No name starts with a dot, which rules out hidden files. The other characters
// matter because a file's name becomes its route, and the router reads `:` and
// `*` as patterns that match many addresses.
const SAFE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

const SAFETY_HEADERS = {
  // The browser mustn't guess a type from the contents.
  'x-content-type-options': 'nosniff',
  // No page may put the app in a frame, where it could trick someone into
  // clicking in it.
  'content-security-policy': "frame-ancestors 'none'",
};

export interface WebFile {
  /** Its path in the build, with `/` between names. */
  path: string;
  contentType: string;
  body: Buffer;
}

/**
 * Reads every file of a build. Throws if the folder holds anything that doesn't
 * belong in one, since all of it would become public.
 */
export function readWebBuild(webDir: string): WebFile[] {
  const files: WebFile[] = [];

  const readFolder = (folder: string) => {
    const entries = readdirSync(join(webDir, folder), { withFileTypes: true });
    for (const entry of entries) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      const refuse = (reason: string) =>
        new Error(`WEB_DIR has ${reason}: ${path}`);

      if (!SAFE_NAME.test(entry.name)) {
        throw refuse('a hidden file or a name with unusual characters');
      }
      if (entry.isDirectory()) {
        readFolder(path);
        continue;
      }
      // Also refuses a symlink, which could lead anywhere on the disk.
      if (!entry.isFile()) throw refuse('something that is not a plain file');

      const contentType = CONTENT_TYPES.get(extname(entry.name));
      if (!contentType) throw refuse('an unexpected kind of file');
      files.push({
        path,
        contentType,
        body: readFileSync(join(webDir, path)),
      });
    }
  };
  readFolder('');

  if (!files.some((file) => file.path === ENTRY_PAGE)) {
    throw new Error(`WEB_DIR has no ${ENTRY_PAGE}. Build the web app first.`);
  }
  return files;
}

// Vite puts a hash of a file's contents in the name of everything in `assets/`,
// so what's at such an address never changes.
const cacheControl = (path: string) =>
  path.startsWith('assets/')
    ? 'public, max-age=31536000, immutable'
    : // The browser has to ask again each time, and so gets a new build.
      'no-cache';

export async function webAppRoutes(
  app: FastifyInstance,
  { files }: { files: WebFile[] },
) {
  for (const { path, contentType, body } of files) {
    const headers = {
      ...SAFETY_HEADERS,
      'content-type': contentType,
      'cache-control': cacheControl(path),
    };
    const urls = path === ENTRY_PAGE ? PAGE_PATHS : [`/${path}`];

    // Fastify adds a `HEAD` route to each, which is public too.
    for (const url of urls) {
      app.get(url, { config: { public: true } }, (_, reply) =>
        reply.headers(headers).send(body),
      );
    }
  }
}
