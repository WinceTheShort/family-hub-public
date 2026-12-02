import type { BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';
import { pipeline, Transform, type Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { contentDisposition } from './content-disposition.js';
import { inlineType, type FileKind } from './file-types.js';
import { openChecked } from './open-checked.js';
import { parseRange } from './range.js';
import { PathError, resolvePath, type FileAddress } from './resolve-path.js';

export interface OpenFile {
  /** Its real path. Never send this to a client. */
  absolutePath: string;
  /** The file's own name, which decides whether the browser may show it. */
  name: string;
  handle: FileHandle;
  stats: BigIntStats;
}

/**
 * Opens a file that a user may read. Throws a `PathError` if it's refused. The
 * caller has to close it, or hand it to `sendFile`.
 */
export async function openFile(
  dataDir: string,
  user: { username: string },
  address: FileAddress,
): Promise<OpenFile> {
  const resolved = await resolvePath(dataDir, user, 'read', address);
  if (resolved.kind !== 'file') throw new PathError('not-file');

  const handle = await openChecked(resolved.absolutePath);
  try {
    // Asked of the open file, which is what gets sent.
    const stats = await handle.stat({ bigint: true });
    if (!stats.isFile()) throw new PathError('changed');
    const { absolutePath } = resolved;
    return { absolutePath, name: basename(absolutePath), handle, stats };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

// A FILE IS A DOWNLOAD unless its type is known to be safe to show (see
// file-types.ts). Anyone who can put a file in `shared` can put an HTML page
// there. Shown on the app's address, its script could do whatever the person
// opening it can do, such as read their private files. A request can ask for
// any file as a download, but nothing in it can make a file be shown.

// For every file.
export const ALWAYS = {
  // The browser mustn't guess a type from the contents.
  'x-content-type-options': 'nosniff',
  // Other pages can't embed it, not even one on another port of this server,
  // whose requests would carry the session cookie.
  'cross-origin-resource-policy': 'same-origin',
};

// If the file is shown as a page: nothing may load, no script may run, and the
// page gets an origin of its own, apart from the app's. The browser's own
// viewers for text and PDF work under this.
const STRICT_RULES = "default-src 'none'; sandbox";

// For an image opened by itself. Chrome places it with inline styles; without
// them it sits in the top-left corner. Styles can't run anything, and under
// `default-src 'none'` they can't load anything either.
export const IMAGE_RULES =
  "default-src 'none'; style-src 'unsafe-inline'; sandbox";

// For a video or song opened by itself. The browser's player requests the file
// again, which these rules have to allow, and that request needs the session
// cookie. With a plain sandbox, Chrome sends it as another site's, without the
// cookie, so `allow-same-origin` keeps the real origin. Scripts stay off twice
// over: the sandbox doesn't allow them, and neither does `default-src`.
const PLAYER_RULES =
  "default-src 'none'; media-src 'self'; sandbox allow-same-origin";

// What each kind of file that the browser shows gets.
const RULES: Record<FileKind, string> = {
  image: IMAGE_RULES,
  video: PLAYER_RULES,
  audio: PLAYER_RULES,
  pdf: STRICT_RULES,
  text: STRICT_RULES,
};

function safetyHeaders(name: string, download: boolean) {
  const type = download ? undefined : inlineType(name);
  if (!type) {
    return {
      ...ALWAYS,
      // Save it; don't show it. Just bytes, whatever it claims to be.
      'content-disposition': contentDisposition('attachment', name),
      'content-type': 'application/octet-stream',
      'content-security-policy': STRICT_RULES,
    };
  }
  return {
    ...ALWAYS,
    // Named too, so that saving it from the browser keeps its name.
    'content-disposition': contentDisposition('inline', name),
    'content-type': type.contentType,
    'content-security-policy': RULES[type.kind],
  };
}

/**
 * Answers a `GET` or `HEAD` request with an open file, or with the part of it
 * that a `GET` asks for. With `download`, a file that would be shown is sent as
 * a download instead. Closes the file in every case.
 */
export async function sendFile(
  request: FastifyRequest,
  reply: FastifyReply,
  { name, handle, stats }: OpenFile,
  { download }: { download: boolean },
) {
  // Once a stream has the file, closing it is the stream's job.
  let streaming = false;
  try {
    const size = Number(stats.size);
    const tag = `"${fileVersion(stats)}"`;
    const range = parseRange(requestedRange(request, tag), size);

    reply.header('accept-ranges', 'bytes');
    if (range === 'unsatisfiable') {
      return reply
        .code(416)
        .header('content-range', `bytes */${size}`)
        .send({ message: 'Range not satisfiable' });
    }

    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    const length = end - start + 1;
    reply
      .code(range ? 206 : 200)
      .headers(safetyHeaders(name, download))
      .header('etag', tag)
      .header('last-modified', new Date(Number(stats.mtimeMs)).toUTCString())
      .header('content-length', length);
    if (range) reply.header('content-range', `bytes ${start}-${end}/${size}`);

    // A `HEAD` gets the headers only, without reading the file.
    if (request.method === 'HEAD') return reply.send();
    if (length === 0) return reply.send(Buffer.alloc(0));

    const source = handle.createReadStream({ start, end });
    streaming = true;
    return reply.send(exactly(source, length));
  } finally {
    if (!streaming) await handle.close();
  }
}

/**
 * Which version of a file this is. It changes if the file is replaced or
 * rewritten: its identity, size, or the times of its last changes. Only
 * letters, digits and `-`, so it can go in a URL.
 */
export function fileVersion(stats: BigIntStats): string {
  const { ino, size, mtimeNs, ctimeNs } = stats;
  return [ino, size, mtimeNs, ctimeNs]
    .map((part) => part.toString(36))
    .join('-');
}

/** The `Range` header, if it should be followed. */
function requestedRange(
  request: FastifyRequest,
  tag: string,
): string | undefined {
  // HTTP defines ranges for `GET` only.
  if (request.method !== 'GET') return undefined;
  // `If-Range` is sent when resuming: "only a part, if it's still this
  // version". If it isn't, the whole new file is sent, so that old and new
  // pieces are never joined.
  const ifRange = request.headers['if-range'];
  if (ifRange !== undefined && ifRange !== tag) return undefined;
  return request.headers.range;
}

/**
 * Passes on a stream that has to be `length` bytes long. If it ends early,
 * because the file got shorter, this fails, and Fastify cuts the connection.
 * Otherwise the client would keep waiting for the rest.
 */
function exactly(source: Readable, length: number): Readable {
  let received = 0;
  const checked = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.length;
      done(null, chunk);
    },
    flush(done) {
      done(
        received === length
          ? null
          : new Error('The file got shorter while it was being sent'),
      );
    },
  });
  // Also closes the source, and so the file, if the client leaves early. Errors
  // reach `checked`, where Fastify sees them.
  pipeline(source, checked, () => {});
  return checked;
}
