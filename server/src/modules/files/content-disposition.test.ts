import { validateHeaderValue } from 'node:http';
import { describe, expect, it } from 'vitest';
import { contentDisposition } from './content-disposition.js';

// The whole header, with only what the standard allows in each part: nothing
// that ends the quoted text, and only "attribute characters" and escapes after.
const HEADER =
  /^(inline|attachment); filename="([\x20-\x7e]*)"; filename\*=UTF-8''((?:[A-Za-z0-9!#$&+.^_`|~-]|%[0-9A-F]{2})*)$/;

function parts(name: string, type: 'inline' | 'attachment' = 'attachment') {
  const header = contentDisposition(type, name);
  const match = HEADER.exec(header);
  expect(match, header).not.toBeNull();
  const [, kind, fallback, encoded] = match!;
  return { header, kind, fallback, name: decodeURIComponent(encoded) };
}

describe('contentDisposition', () => {
  it.each([
    'plain.txt',
    'árvíztűrő tükörfúrógép.txt',
    'ÁRVÍZTŰRŐ TÜKÖRFÚRÓGÉP.TXT',
    'őszi gyűrű.jpg',
    'photo 😀.jpg',
    '日本語.pdf',
    // The same letter written as two characters, as a Mac may do.
    'cafe\u0301.txt',
    'say "hi".txt',
    'back\\slash.txt',
    '100% done.txt',
    '%C5%91.txt',
    'a;b=c, d.txt',
    "Alice's notes (final)*.txt",
    '!#$&+-.^_`|~@:?<>[]{}.txt',
    ' spaces around ',
    'two\nlines.txt',
    'tab\there\r.txt',
    // Tries to start a header of its own.
    'x\r\nSet-Cookie: a=b',
    'x"; filename="other.exe',
    // The longest that's sent as it is: 240 bytes.
    `${'a'.repeat(236)}.txt`,
    'ő'.repeat(120),
  ])('carries %j exactly', (name) => {
    for (const type of ['inline', 'attachment'] as const) {
      const result = parts(name, type);

      expect(result.name).toBe(name);
      expect(result.kind).toBe(type);
      expect(result.fallback).not.toMatch(/["\\%]/);
      // Node's own check of what a header may contain.
      expect(() =>
        validateHeaderValue('content-disposition', result.header),
      ).not.toThrow();
    }
  });

  it.each([
    ['one byte too long', `${'a'.repeat(237)}.txt`, `${'a'.repeat(236)}.txt`],
    [
      'as long as Linux allows',
      `${'a'.repeat(251)}.txt`,
      `${'a'.repeat(236)}.txt`,
    ],
    // `ő` takes two bytes, so one that would only half fit is left out.
    ['two-byte letters', `${'ő'.repeat(125)}.txt`, `${'ő'.repeat(118)}.txt`],
    [
      'an odd number of bytes left',
      `${'ő'.repeat(125)}.jpeg`,
      `${'ő'.repeat(117)}.jpeg`,
    ],
    // An emoji is four bytes, and two halves in JavaScript.
    ['emoji', `${'😀'.repeat(63)}.png`, `${'😀'.repeat(59)}.png`],
    ['no ending', 'a'.repeat(255), 'a'.repeat(240)],
    ['a dot only at the start', `.${'a'.repeat(250)}`, `.${'a'.repeat(239)}`],
    [
      'an ending too long to be one',
      `a.${'b'.repeat(250)}`,
      `a.${'b'.repeat(238)}`,
    ],
  ])('shortens a name: %s', (_, name, expected) => {
    const result = parts(name);

    expect(result.name).toBe(expected);
    expect(Buffer.byteLength(result.name)).toBeLessThanOrEqual(240);
    expect(result.fallback).toHaveLength([...expected].length);
  });

  it('writes a header the usual way', () => {
    expect(contentDisposition('attachment', 'őszi gyűrű.txt')).toBe(
      'attachment; filename="_szi gy_r_.txt"; ' +
        "filename*=UTF-8''%C5%91szi%20gy%C5%B1r%C5%B1.txt",
    );
  });

  it.each([
    ['report.txt', 'report.txt'],
    ['gyűrű.txt', 'gy_r_.txt'],
    // One `_` for an emoji, which is two halves in JavaScript.
    ['a😀b', 'a_b'],
    ['a"b\\c%d\ne', 'a_b_c_d_e'],
  ])('gives old programs %j as %j', (name, fallback) => {
    expect(parts(name).fallback).toBe(fallback);
  });

  it("encodes the characters JavaScript's encoder leaves", () => {
    expect(contentDisposition('inline', "'()*")).toContain(
      "filename*=UTF-8''%27%28%29%2A",
    );
  });
});
