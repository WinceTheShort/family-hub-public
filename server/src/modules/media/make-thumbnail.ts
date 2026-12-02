// TURNING A PICTURE INTO A THUMBNAIL.
//
// libvips' own command line tools do the work, `vipsheader` and `vips`, as
// separate programs. They have to be installed (see the README). The home
// server's processor is too old for the ready-made Node packages, which end the
// whole API there. Being separate also means that a decoder that crashes takes
// only its own program down.
//
// Anyone who can put a file in `shared` can put a harmful one there, and
// decoding pictures is where such files attack. A decoder is chosen by what's in
// a file, not by its name, and the tools read many more formats than are wanted
// here. So:
//   1. The file's first bytes must be those of an accepted format.
//   2. Before the picture is decoded, the tools must name that format's reader.
//   3. The decoders that libvips itself calls untrusted are switched off.
//   4. The tools get a copy of exactly the bytes that were checked, under a name
//      chosen here. NEVER give them a person's file name: they read text in
//      square brackets at its end as settings.
import { execFile, type ExecFileException } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { THUMBNAIL_PIXELS } from '@family-hub/shared';

/**
 * Raise this after changing how thumbnails look, so that saved ones are made
 * again.
 */
export const SETTINGS_VERSION = 2;
// From 0 to 100.
const QUALITY = 75;
/** How long each of the two programs may run. */
const TIMEOUT_MS = 20_000;
/** About 268 million: 16,383 × 16,383. */
export const MAX_PIXELS = 16_383 * 16_383;

/** This file can't have a thumbnail. Trying again won't help. */
export class PictureRefused extends Error {}
/** The tools couldn't be started, for instance because they aren't installed. */
export class ToolUnavailable extends Error {}

type Format = 'jpeg' | 'png' | 'gif' | 'webp' | 'avif';

/** What libvips calls the reader of each accepted format. */
const READERS: Record<Format, string> = {
  jpeg: 'jpegload',
  png: 'pngload',
  gif: 'gifload',
  webp: 'webpload',
  avif: 'heifload',
};

/** Which accepted format a file starts like, if any. */
export function formatOf(file: Buffer): Format | undefined {
  const at = (start: number, end: number) =>
    file.toString('latin1', start, end);

  if (at(0, 3) === '\xff\xd8\xff') return 'jpeg';
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (at(0, 6) === 'GIF87a' || at(0, 6) === 'GIF89a') return 'gif';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'webp';
  // An AVIF starts with a box that lists what it is: the main kind at byte 8,
  // others it's compatible with from byte 16. HEIC photos, which look much the
  // same, don't list AVIF.
  if (at(4, 8) === 'ftyp' && file.length >= 16) {
    const end = Math.min(file.readUInt32BE(0), file.length, 256);
    const kinds = [at(8, 12)];
    for (let i = 16; i + 4 <= end; i += 4) kinds.push(at(i, i + 4));
    if (kinds.includes('avif') || kinds.includes('avis')) return 'avif';
  }
  return undefined;
}

/**
 * A small WebP picture: upright, in the same shape, in ordinary (sRGB) colours,
 * and without the photo's details, such as where it was taken. An animation
 * gives its first frame.
 *
 * Throws `PictureRefused` for a file that's damaged, too big in pixels or not of
 * an accepted format, and `ToolUnavailable` if the tools can't be run.
 */
export async function makeThumbnail(
  picture: Buffer,
  { timeoutMs = TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<Buffer> {
  const format = formatOf(picture);
  if (!format) throw new PictureRefused('Not an accepted picture format');

  // Only for this user, and removed again, with anything the tools leave in it.
  const folder = await mkdtemp(join(tmpdir(), 'family-hub-thumbnail-'));
  try {
    const input = join(folder, 'picture');
    const output = join(folder, 'thumbnail.webp');
    await writeFile(input, picture, { mode: 0o600 });
    const run = (program: string, args: string[]) =>
      runTool(program, args, folder, timeoutMs);

    // One line, such as `…/picture: 4000x3000 uchar, 3 bands, srgb, jpegload`.
    // Don't ask for all of the file's details: they include text from the file,
    // which could be made to look like another line.
    const header = (await run('vipsheader', [input])).trim();
    const found = /: (\d+)x(\d+) \S+, \d+ bands?, \S+, (\w+)$/.exec(header);
    if (!found) throw new PictureRefused("Couldn't tell what the picture is");
    const [, width, height, reader] = found;
    if (reader !== READERS[format]) {
      throw new PictureRefused(
        `Would be read by ${reader}, not ${READERS[format]}`,
      );
    }
    if (Number(width) * Number(height) > MAX_PIXELS) {
      throw new PictureRefused('More pixels than the limit');
    }

    await run('vips', [
      'thumbnail',
      input,
      // `keep=none` leaves out the photo's details.
      `${output}[Q=${QUALITY},keep=none]`,
      String(THUMBNAIL_PIXELS),
      '--height',
      String(THUMBNAIL_PIXELS),
      // Never bigger than the picture.
      '--size',
      'down',
      // Gives up on damaged data instead of showing part of a picture.
      '--fail-on',
      'warning',
      // Converts the colours first. Without this, the colours of a wide-colour
      // photo would come out dull once its profile is left out. libvips 8.17
      // renamed this to `--output-profile`, and still takes this name too. The
      // server's version, 8.16, knows only this one.
      '--export-profile',
      'srgb',
    ]);
    return await readFile(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Runs one of the tools, without a shell, and returns what it prints. */
function runTool(
  program: string,
  args: string[],
  folder: string,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      program,
      args,
      {
        cwd: folder,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        // Only what's needed, nothing else from the API's own surroundings.
        env: {
          PATH: process.env.PATH,
          // For the large files the tools may write while working.
          TMPDIR: folder,
          VIPS_BLOCK_UNTRUSTED: '1',
          // One processor core for each picture.
          VIPS_CONCURRENCY: '1',
          LC_ALL: 'C',
        },
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        reject(toolError(program, error, stderr, folder));
      },
    );
  });
}

function toolError(
  program: string,
  error: ExecFileException,
  stderr: string,
  folder: string,
): Error {
  // Text such as `ENOENT` means the program never ran. If it ran, `code` is the
  // number it ended with. (Too much output is the one other text.)
  if (
    typeof error.code === 'string' &&
    error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
  ) {
    return new ToolUnavailable(`Couldn't run ${program}: ${error.code}`);
  }
  if (error.killed) {
    return new PictureRefused(`${program} took too long or printed too much`);
  }
  if (error.signal) {
    return new PictureRefused(`${program} was ended by ${error.signal}`);
  }
  // The last thing it said, apart from warnings about the installation.
  const said = stderr
    .split('\n')
    .filter((line) => line.trim() && !line.includes('WARNING'))
    .at(-1)
    ?.replaceAll(`${folder}/`, '')
    .slice(0, 200);
  return new PictureRefused(said ?? `${program} failed`);
}
