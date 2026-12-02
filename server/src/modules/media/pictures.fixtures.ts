// Test pictures, made and examined with the tools that the app itself needs.
// The few that these can't easily make are small files in `fixtures/`:
//
//   phone.jpg        640×320, to be turned upright, with a camera's name
//                    (`SecretCamera`), a position and a colour profile
//   wide-colour.jpg  the colour sRGB (200, 80, 40), saved as Display P3
//                    numbers (186, 88, 51), with that profile
//   animation.gif    40×30: a red frame, then a blue one
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

export const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

/** Runs `work` in a folder of its own, which is removed afterwards. */
function inFolder<T>(work: (at: (name: string) => string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'family-hub-test-picture-'));
  try {
    return work((name) => join(folder, name));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const run = (program: 'vips' | 'vipsheader', args: string[]) =>
  execFileSync(program, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    .toString()
    .trim();
const vips = (...args: string[]) => run('vips', args);

export type Colour = [number, number, number];
export const GREEN: Colour = [55, 119, 85];

interface Options {
  colour?: Colour;
  /** Another colour space, as libvips names it, such as `cmyk` or `b-w`. */
  space?: string;
}

/** A picture of one colour, in the format that `ending` says. */
export function picture(
  ending: string,
  width: number,
  height: number,
  { colour = GREEN, space }: Options = {},
): Buffer {
  return inFolder((at) => {
    vips('black', at('a.v'), `${width}`, `${height}`, '--bands', '3');
    vips('linear', at('a.v'), at('b.v'), '1 1 1', colour.join(' '), '--uchar');
    vips('copy', at('b.v'), at('c.v'), '--interpretation', 'srgb');
    let last = at('c.v');
    if (space) {
      vips('colourspace', last, at('d.v'), space);
      last = at('d.v');
    }
    vips('copy', last, at(`out.${ending}`));
    return readFileSync(at(`out.${ending}`));
  });
}

/** Random grey dots: a file with plenty of data in it. */
export function dots(ending: string, width: number, height: number): Buffer {
  return inFolder((at) => {
    vips('gaussnoise', at('a.v'), `${width}`, `${height}`);
    vips('cast', at('a.v'), at(`out.${ending}`), 'uchar');
    return readFileSync(at(`out.${ending}`));
  });
}

/** A see-through picture: the colour at half strength. */
export function halfClear(width: number, height: number): Buffer {
  return inFolder((at) => {
    writeFileSync(at('a.png'), picture('png', width, height));
    vips('bandjoin_const', at('a.png'), at('out.png'), '128');
    return readFileSync(at('out.png'));
  });
}

/** A PNG that says it's another size than it is. */
export function claimsToBe(width: number, height: number): Buffer {
  const png = picture('png', 4, 4);
  // The size is in the first block, which starts at byte 12 and has a checksum.
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  return png;
}

/** What a picture is, as the tools see it. */
export function examine(data: Buffer) {
  return inFolder((at) => {
    writeFileSync(at('picture'), data);
    const line = run('vipsheader', [at('picture')]);
    const found = /: (\d+)x(\d+) \S+, (\d+) bands?, \S+, (\w+)$/.exec(line)!;
    return {
      width: Number(found[1]),
      height: Number(found[2]),
      bands: Number(found[3]),
      reader: found[4],
    };
  });
}

/** The values of one point: red, green, blue, and see-through if it has it. */
export function pointOf(data: Buffer, x = 1, y = 1): number[] {
  return inFolder((at) => {
    writeFileSync(at('picture'), data);
    return vips('getpoint', at('picture'), `${x}`, `${y}`)
      .split(/\s+/)
      .map(Number);
  });
}

/** Which extra blocks a WebP has: camera details, colours, animation. */
export const extrasOf = (webp: Buffer) =>
  ['EXIF', 'XMP ', 'ICCP', 'ANIM'].filter((name) => webp.includes(name));
