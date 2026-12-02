// These run the real `vipsheader` and `vips`, except where a test puts its own
// programs in their place to see how they're run, or to make them misbehave.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatOf,
  makeThumbnail,
  MAX_PIXELS,
  PictureRefused,
  ToolUnavailable,
} from './make-thumbnail.js';
import {
  claimsToBe,
  dots,
  examine,
  extrasOf,
  fixture,
  GREEN,
  halfClear,
  picture,
  pointOf,
} from './pictures.fixtures.js';

/** Close enough: saving as JPEG or WebP shifts colours a little. */
function expectColour(actual: number[], expected: number[], by = 5) {
  expected.forEach((value, i) => {
    expect(Math.abs(actual[i] - value), `${actual}`).toBeLessThanOrEqual(by);
  });
}

// Where `makeThumbnail` makes its folders, so a test can see what's left.
let temporary: string;
let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'family-hub-'));
  temporary = join(base, 'tmp');
  mkdirSync(temporary);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

/** The test's own pictures are made first: they're made in this folder too. */
const watchLeftovers = () => vi.stubEnv('TMPDIR', temporary);

const start = (text: string) => Buffer.from(text, 'latin1');
/** The first box of an AVIF or a file like it. */
function ftyp(main: string, ...others: string[]) {
  const box = start(`\0\0\0\0ftyp${main}\0\0\0\0${others.join('')}`);
  box.writeUInt32BE(box.length, 0);
  return box;
}

describe('formatOf', () => {
  it.each([
    ['jpeg', start('\xff\xd8\xff\xe0 and more')],
    ['png', start('\x89PNG\r\n\x1a\n and more')],
    ['gif', start('GIF87a and more')],
    ['gif', start('GIF89a and more')],
    ['webp', start('RIFF\x10\0\0\0WEBPVP8 ')],
    ['avif', ftyp('avif', 'mif1', 'miaf')],
    ['avif', ftyp('avis', 'msf1')],
    ['avif', ftyp('mif1', 'miaf', 'avif')],
  ])('knows how a %s starts', (format, file) => {
    expect(formatOf(file)).toBe(format);
  });

  it.each([
    ['nothing', start('')],
    ['an SVG', start('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['an XML file', start('<?xml version="1.0"?><svg>')],
    ['a TIFF', start('II*\0\x08\0\0\0')],
    ['a TIFF, the other way round', start('MM\0*\0\0\0\x08')],
    ['a PDF', start('%PDF-1.7')],
    ['a BMP', start('BM\x36\0\0\0')],
    ['a sound file', start('RIFF\x10\0\0\0WAVEfmt ')],
    ['a HEIC photo', ftyp('heic', 'mif1', 'heic')],
    ['a video', ftyp('isom', 'iso2', 'mp41')],
    // What the box lists ends where it says it does.
    ['AVIF named after the box', Buffer.concat([ftyp('isom'), start('avif')])],
    ['a JPEG not at the start', start(' \xff\xd8\xff')],
    ['half a PNG start', start('\x89PNG')],
    ['half an AVIF start', start('\0\0\0\x20ftypavif')],
  ])("doesn't accept %s", (_, file) => {
    expect(formatOf(file)).toBeUndefined();
  });
});

describe('makeThumbnail', () => {
  it.each(['jpg', 'png', 'gif', 'webp', 'avif'])(
    'makes a small WebP of a .%s, in the same colour',
    async (ending) => {
      const result = await makeThumbnail(picture(ending, 800, 400));

      expect(examine(result)).toMatchObject({
        width: 320,
        height: 160,
        reader: 'webpload',
      });
      expectColour(pointOf(result), GREEN, 8);
    },
  );

  it('keeps a tall shape', async () => {
    const result = await makeThumbnail(picture('jpg', 300, 900));

    expect(examine(result)).toMatchObject({ width: 107, height: 320 });
  });

  it('is never bigger than the picture', async () => {
    const result = await makeThumbnail(picture('png', 20, 10));

    expect(examine(result)).toMatchObject({ width: 20, height: 10 });
  });

  it("is upright, and doesn't say where or how it was taken", async () => {
    const phone = fixture('phone.jpg');
    // The picture really has what mustn't come through.
    expect(examine(phone)).toMatchObject({ width: 640, height: 320 });
    expect(phone.includes('SecretCamera')).toBe(true);

    const result = await makeThumbnail(phone);

    expect(examine(result)).toMatchObject({ width: 160, height: 320 });
    expect(extrasOf(result)).toEqual([]);
    expect(result.includes('SecretCamera')).toBe(false);
  });

  it('converts a wide-colour photo to ordinary colours', async () => {
    const result = await makeThumbnail(fixture('wide-colour.jpg'));

    // Not (186, 88, 51), the numbers saved in the file.
    expectColour(pointOf(result), [200, 80, 40]);
    expect(extrasOf(result)).toEqual([]);
  });

  it.each([
    ['grey', 'jpg', 'b-w'],
    ['16-bit', 'png', 'rgb16'],
    ['print-colour (CMYK)', 'jpg', 'cmyk'],
  ])('handles a %s picture', async (_, ending, space) => {
    const result = await makeThumbnail(
      picture(ending, 400, 300, { space, colour: [128, 128, 128] }),
    );

    expect(examine(result)).toMatchObject({ width: 320, height: 240 });
    expectColour(pointOf(result), [128, 128, 128], 12);
  });

  it('keeps a picture see-through', async () => {
    const result = await makeThumbnail(halfClear(400, 300));

    expect(examine(result).bands).toBe(4);
    expect(pointOf(result)[3]).toBe(128);
  });

  it('shows the first frame of an animation', async () => {
    const result = await makeThumbnail(fixture('animation.gif'));

    expect(examine(result)).toMatchObject({ width: 40, height: 30 });
    expect(extrasOf(result)).toEqual([]);
    // Red, not blue.
    expectColour(pointOf(result), [255, 0, 0], 8);
  });

  it('removes what it wrote, also when it fails', async () => {
    const good = picture('jpg', 100, 100);
    watchLeftovers();

    await makeThumbnail(good);
    await expect(makeThumbnail(good.subarray(0, 200))).rejects.toThrow();

    expect(readdirSync(temporary)).toEqual([]);
  });

  describe('refuses', () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30">' +
        '<rect width="40" height="30" fill="red"/></svg>',
    );

    // The tools can read both of these. The app's own rules mustn't let them.
    it.each([
      ['an SVG', () => svg],
      ['a TIFF', () => picture('tif', 40, 30)],
      ['junk', () => Buffer.from('not a picture at all')],
      ['an empty file', () => Buffer.alloc(0)],
    ])('%s', async (_, file) => {
      await expect(makeThumbnail(file())).rejects.toThrow(
        new PictureRefused('Not an accepted picture format'),
      );
    });

    it.each([
      ['the start of a GIF with an SVG after it', 'GIF89a\n<svg xmlns='],
      ['only the start of a JPEG', '\xff\xd8\xff\xe0'],
    ])('%s', async (_, text) => {
      await expect(makeThumbnail(start(text))).rejects.toThrow(PictureRefused);
    });

    it('half a picture', async () => {
      const whole = dots('jpg', 800, 400);

      await expect(
        makeThumbnail(whole.subarray(0, whole.length / 2)),
      ).rejects.toThrow(/premature end/i);
    });

    it('more pixels than the limit', async () => {
      await expect(makeThumbnail(claimsToBe(16_384, 16_383))).rejects.toThrow(
        'More pixels than the limit',
      );
      expect(MAX_PIXELS).toBe(268_402_689);
    });
  });

  describe('how the tools are run', () => {
    /** Puts shell scripts where the real tools would be found. */
    function standIns(scripts: { vipsheader?: string; vips?: string }) {
      const folder = join(base, 'bin');
      mkdirSync(folder);
      const header =
        'echo "$1: 100x100 uchar, 3 bands, srgb, jpegload"; exit 0';
      for (const [name, script] of Object.entries({
        vipsheader: header,
        vips: 'exit 1',
        ...scripts,
      })) {
        writeFileSync(join(folder, name), `#!/bin/sh\n${script}\n`);
        chmodSync(join(folder, name), 0o755);
      }
      // After them, where the ordinary commands are.
      vi.stubEnv('PATH', `${folder}:/usr/bin:/bin`);
    }

    const jpeg = Buffer.from('\xff\xd8\xff\xe0 pretend', 'latin1');

    it('under a name of its own, with only these settings', async () => {
      const notes = join(base, 'notes');
      standIns({
        // Writes down what it was given, then pretends to have worked.
        vips: [
          `printf '%s\\n' "$@" > ${notes}.args`,
          `env | sort > ${notes}.env`,
          `cp "$2" ${notes}.input`,
          `stat -c %a "$2" "$(dirname "$2")" > ${notes}.modes`,
          'echo made > "${3%\\[*}"',
        ].join('\n'),
      });
      vi.stubEnv('SOMETHING_SECRET', 'not for the tools');
      watchLeftovers();

      expect((await makeThumbnail(jpeg)).toString()).toBe('made\n');

      const args = readFileSync(`${notes}.args`, 'utf8').trim().split('\n');
      const folder = args[1].slice(0, -'/picture'.length);
      expect(folder.startsWith(`${temporary}/family-hub-thumbnail-`)).toBe(
        true,
      );
      expect(args).toEqual([
        'thumbnail',
        `${folder}/picture`,
        `${folder}/thumbnail.webp[Q=75,keep=none]`,
        ...['320', '--height', '320', '--size', 'down'],
        ...['--fail-on', 'warning', '--export-profile', 'srgb'],
      ]);
      // Exactly the bytes that were checked, for this user only.
      expect(readFileSync(`${notes}.input`)).toEqual(jpeg);
      expect(readFileSync(`${notes}.modes`, 'utf8')).toBe('600\n700\n');
      const env = readFileSync(`${notes}.env`, 'utf8')
        .trim()
        .split('\n')
        // The shell adds these itself.
        .filter((line) => !/^(PWD|SHLVL|OLDPWD|_)=/.test(line));
      expect(env).toEqual([
        'LC_ALL=C',
        `PATH=${process.env.PATH}`,
        `TMPDIR=${folder}`,
        'VIPS_BLOCK_UNTRUSTED=1',
        'VIPS_CONCURRENCY=1',
      ]);
      expect(existsSync(folder)).toBe(false);
    });

    // The second layer: even a file that starts right isn't decoded if the
    // tools would use another reader for it.
    it.each(['tiffload', 'svgload', 'magickload', 'pngload'])(
      "doesn't decode a JPEG that %s would read",
      async (reader) => {
        const ran = join(base, 'ran');
        standIns({
          vipsheader: `echo "$1: 100x100 uchar, 3 bands, srgb, ${reader}"`,
          vips: `touch ${ran}`,
        });

        await expect(makeThumbnail(jpeg)).rejects.toThrow(
          new PictureRefused(`Would be read by ${reader}, not jpegload`),
        );
        expect(existsSync(ran)).toBe(false);
      },
    );

    it("doesn't decode what it can't make sense of", async () => {
      const ran = join(base, 'ran');
      standIns({ vipsheader: 'echo "something else"', vips: `touch ${ran}` });

      await expect(makeThumbnail(jpeg)).rejects.toThrow(PictureRefused);
      expect(existsSync(ran)).toBe(false);
    });

    it("doesn't decode more pixels than the limit", async () => {
      const ran = join(base, 'ran');
      standIns({
        vipsheader: 'echo "$1: 16384x16383 uchar, 3 bands, srgb, jpegload"',
        vips: `touch ${ran}`,
      });

      await expect(makeThumbnail(jpeg)).rejects.toThrow('More pixels');
      expect(existsSync(ran)).toBe(false);
    });

    it.each(['vipsheader', 'vips'])(
      'stops a %s that takes too long',
      async (program) => {
        const id = join(base, 'id');
        standIns({ [program]: `echo $$ > ${id}; exec sleep 30` });
        watchLeftovers();
        const started = Date.now();

        await expect(makeThumbnail(jpeg, { timeoutMs: 500 })).rejects.toThrow(
          new PictureRefused(`${program} took too long or printed too much`),
        );

        expect(Date.now() - started).toBeLessThan(5000);
        // It's gone, not left running.
        const process_ = Number(readFileSync(id, 'utf8'));
        expect(() => process.kill(process_, 0)).toThrow('ESRCH');
        expect(readdirSync(temporary)).toEqual([]);
      },
    );

    // A crash in a decoder ends that program only.
    it.each(['SEGV', 'ILL', 'ABRT', 'KILL'])(
      'carries on when a tool is ended by SIG%s',
      async (signal) => {
        standIns({ vips: `kill -${signal} $$` });

        await expect(makeThumbnail(jpeg)).rejects.toThrow(
          new PictureRefused(`vips was ended by SIG${signal}`),
        );
      },
    );

    it("tells the tool's last message, without its folder", async () => {
      standIns({
        vips: [
          'echo "(process:1): VIPS-WARNING **: something optional" >&2',
          'echo "first" >&2',
          'echo "bad data in $2" >&2',
          'echo "(process:1): VIPS-WARNING **: something optional" >&2',
          'exit 1',
        ].join('\n'),
      });

      await expect(makeThumbnail(jpeg)).rejects.toThrow(
        new PictureRefused('bad data in picture'),
      );
    });

    it('says so when the tools are not installed', async () => {
      vi.stubEnv('PATH', join(base, 'nothing-here'));
      watchLeftovers();

      await expect(makeThumbnail(jpeg)).rejects.toThrow(
        new ToolUnavailable("Couldn't run vipsheader: ENOENT"),
      );
      await expect(makeThumbnail(jpeg)).rejects.toThrow(ToolUnavailable);
      expect(readdirSync(temporary)).toEqual([]);
    });
  });
});
