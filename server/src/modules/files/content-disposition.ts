/**
 * A `Content-Disposition` header that carries any file name (RFC 6266 and
 * RFC 8187). It's plain ASCII: put in a header as it is, a name with `ő` or an
 * emoji makes the request fail, and other accented letters can arrive garbled.
 *
 * Give it a file's own name, never a path.
 */
export function contentDisposition(
  type: 'inline' | 'attachment',
  name: string,
): string {
  const sent = shorten(name);
  // For old programs. Anything but printable ASCII becomes `_`, and so do `"`
  // and `\`, which would break the quoted text, and `%`, which some decode.
  const fallback = sent.replace(/[^\x20-\x7e]|["\\%]/gu, '_');
  // The name as it is, which current browsers use.
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encode(sent)}`;
}

// Linux allows 255 bytes in a name. Chrome seems to add `.crdownload` to it
// while downloading: in testing with Brave, a name of 244 bytes was saved and
// one of 245 was cancelled. This leaves a few bytes to spare.
const MAX_NAME_BYTES = 240;
// A longer "ending" is taken to be part of the name.
const MAX_ENDING_BYTES = 20;

/** Cuts a very long name, keeping its ending, such as `.jpg`. */
function shorten(name: string): string {
  if (Buffer.byteLength(name) <= MAX_NAME_BYTES) return name;
  const dot = name.lastIndexOf('.');
  const hasEnding =
    dot > 0 && Buffer.byteLength(name.slice(dot)) <= MAX_ENDING_BYTES;
  const ending = hasEnding ? name.slice(dot) : '';

  let start = '';
  let room = MAX_NAME_BYTES - Buffer.byteLength(ending);
  // By whole characters: half of one couldn't be encoded.
  for (const character of name.slice(0, name.length - ending.length)) {
    room -= Buffer.byteLength(character);
    if (room < 0) break;
    start += character;
  }
  return start + ending;
}

/** Percent-encodes everything that the header's format doesn't allow as is. */
function encode(name: string): string {
  // `encodeURIComponent` leaves these four, which aren't allowed here.
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
}
