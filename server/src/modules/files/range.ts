/** Part of a file. Both ends are included. */
export interface ByteRange {
  start: number;
  end: number;
}

// One range: `bytes=100-199`, `bytes=100-` or `bytes=-500`.
const ONE_RANGE = /^bytes=(\d*)-(\d*)$/i;

/**
 * Reads a `Range` header for a file of `size` bytes. Returns the part to send,
 * or `unsatisfiable` if it's entirely outside the file. Undefined means that
 * the whole file should be sent: there's no header, or it isn't one that's
 * handled, such as several ranges at once. HTTP allows ignoring a `Range`.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | undefined {
  const match = ONE_RANGE.exec(header ?? '');
  if (!match) return undefined;
  const [, first, last] = match;

  if (first === '') {
    if (last === '') return undefined;
    // `-500` is the last 500 bytes.
    const length = Math.min(Number(last), size);
    return length === 0
      ? 'unsatisfiable'
      : { start: size - length, end: size - 1 };
  }

  const start = Number(first);
  const end = last === '' ? Infinity : Number(last);
  // A range that ends before it begins isn't valid.
  if (end < start) return undefined;
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}
