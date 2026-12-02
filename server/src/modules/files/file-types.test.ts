import { describe, expect, it } from 'vitest';
import { inlineType, type FileKind } from './file-types.js';

// The whole list, written out again. Changing what the browser may show has to
// be done in both places, on purpose.
const ALLOWED: Record<FileKind, string[]> = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp'],
  video: ['mp4', 'm4v', 'webm', 'mov', 'mkv'],
  audio: ['mp3', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac'],
  pdf: ['pdf'],
  text: ['txt', 'md', 'log', 'csv'],
};

// Endings that browsers can treat as pages or run, and other common ones.
const MUST_DOWNLOAD = [
  ...['html', 'htm', 'xhtml', 'xht', 'shtml', 'mht', 'mhtml'],
  ...['svg', 'svgz', 'xml', 'xsl', 'xslt', 'rss', 'atom'],
  ...['js', 'mjs', 'css', 'json', 'wasm', 'swf', 'jar', 'hta'],
  ...['exe', 'sh', 'bat', 'zip', 'doc', 'docx', 'heic', 'avi', 'srt'],
  // Names that every JavaScript object has.
  ...['constructor', '__proto__', 'prototype', 'toString', 'valueOf'],
  ...['hasOwnProperty', '__defineGetter__'],
];

const cases = Object.entries(ALLOWED).flatMap(([kind, endings]) =>
  endings.map((ending) => [ending, kind]),
);

describe('inlineType', () => {
  it.each(cases)('lets the browser show .%s as %s', (ending, kind) => {
    for (const name of [`a.${ending}`, `a.b.${ending.toUpperCase()}`]) {
      const type = inlineType(name);

      expect(type?.kind).toBe(kind);
      // The type says what the kind says, and is never a page or a script.
      const family = kind === 'pdf' ? 'application' : kind;
      expect(type?.contentType.startsWith(`${family}/`)).toBe(true);
      expect(type?.contentType).not.toMatch(/html|svg|xml|script/i);
    }
  });

  it.each(MUST_DOWNLOAD)('never shows .%s', (ending) => {
    expect(inlineType(`a.${ending}`)).toBeUndefined();
    expect(inlineType(`photo.jpg.${ending}`)).toBeUndefined();
  });

  it.each([
    '',
    'jpg',
    'html',
    'constructor',
    'photo',
    'photo.',
    'photo.jpg.',
    'photo.jpg ',
    'photo.jpg\n',
    'photo. jpg',
    'photo.jpg;.html',
    'photo.jp',
    'photo.jpgx',
    // A full-width letter, which only looks like `j`.
    'photo.ｊpg',
  ])('downloads %j', (name) => {
    expect(inlineType(name)).toBeUndefined();
  });

  // The library that makes them doesn't read BMP.
  it('makes thumbnails of every picture but BMP, and of nothing else', () => {
    const withThumbnail = Object.values(ALLOWED)
      .flat()
      .filter((ending) => inlineType(`a.${ending}`)?.thumbnail);

    expect(withThumbnail).toEqual([
      'jpg',
      'jpeg',
      'png',
      'gif',
      'webp',
      'avif',
    ]);
  });

  it('goes by the last ending only', () => {
    expect(inlineType('page.html.jpg')?.contentType).toBe('image/jpeg');
    expect(inlineType('photo.jpg.html')).toBeUndefined();
  });
});
