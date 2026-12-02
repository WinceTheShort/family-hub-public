import { describe, expect, it } from 'vitest';
import { parseRange } from './range.js';

describe('parseRange, for a file of 1000 bytes', () => {
  it.each([
    ['bytes=0-99', 0, 99],
    ['bytes=100-199', 100, 199],
    ['bytes=0-0', 0, 0],
    ['bytes=999-999', 999, 999],
    ['bytes=100-', 100, 999],
    ['bytes=0-', 0, 999],
    ['bytes=-500', 500, 999],
    ['bytes=-1', 999, 999],
    // Longer than the file: all of it.
    ['bytes=-5000', 0, 999],
    // An end past the file is cut to its end.
    ['bytes=900-5000', 900, 999],
    ['bytes=0-99999999999999999999999', 0, 999],
    // The unit may be written in any case.
    ['Bytes=1-2', 1, 2],
  ])('reads %j as %i to %i', (header, start, end) => {
    expect(parseRange(header, 1000)).toEqual({ start, end });
  });

  it.each([
    'bytes=1000-',
    'bytes=1000-1001',
    'bytes=5000-6000',
    'bytes=99999999999999999999999-',
    'bytes=-0',
  ])('says %j is outside the file', (header) => {
    expect(parseRange(header, 1000)).toBe('unsatisfiable');
  });

  it.each([
    undefined,
    '',
    'bytes=',
    'bytes=-',
    'bytes=5-4',
    // Several at once.
    'bytes=0-1,5-6',
    'bytes=0-1, 5-6',
    'items=0-1',
    'bytes 0-1',
    'bytes=a-b',
    'bytes=1.5-2',
    'bytes=-1-2',
    'bytes=+1-2',
    'bytes= 1-2',
    'bytes=1-2 ',
    'bytes=0x10-0x20',
    'xbytes=1-2',
    'bytes=1-2;',
  ])('sends the whole file for %j', (header) => {
    expect(parseRange(header, 1000)).toBeUndefined();
  });

  it.each(['bytes=0-', 'bytes=0-0', 'bytes=-1', 'bytes=-500'])(
    'says %j is outside an empty file',
    (header) => {
      expect(parseRange(header, 0)).toBe('unsatisfiable');
    },
  );
});
