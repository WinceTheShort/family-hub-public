// WHICH FILES THE BROWSER MAY SHOW. Everything else is sent as a download.
//
// Be careful when adding to this list. A type that can run scripts, such as HTML
// or SVG, must never be on it: shown on the app's address, such a file could do
// whatever the person opening it can do.

import type { FileKind } from '@family-hub/shared';

export type { FileKind };

export interface InlineType {
  kind: FileKind;
  /** What the browser is told the file is. */
  contentType: string;
  /** Whether the app makes a small preview of it (see the `media` module). */
  thumbnail?: true;
}

const image = (contentType: string) =>
  ({ kind: 'image', contentType, thumbnail: true }) as const;
const video = (contentType: string) =>
  ({ kind: 'video', contentType }) as const;
const audio = (contentType: string) =>
  ({ kind: 'audio', contentType }) as const;
const pdf: InlineType = { kind: 'pdf', contentType: 'application/pdf' };
// Always as UTF-8, so the browser doesn't guess. HTML in it is shown as text.
const text: InlineType = {
  kind: 'text',
  contentType: 'text/plain; charset=utf-8',
};

// By the end of the file's name. A `Map`, because a plain object also "has"
// names such as `constructor`.
const TYPES = new Map<string, InlineType>([
  ['jpg', image('image/jpeg')],
  ['jpeg', image('image/jpeg')],
  ['png', image('image/png')],
  ['gif', image('image/gif')],
  ['webp', image('image/webp')],
  ['avif', image('image/avif')],
  // No preview: the library that makes them doesn't read BMP.
  ['bmp', { kind: 'image', contentType: 'image/bmp' }],

  // Whether these play also depends on how they were encoded.
  ['mp4', video('video/mp4')],
  ['m4v', video('video/mp4')],
  ['webm', video('video/webm')],
  ['mov', video('video/quicktime')],
  ['mkv', video('video/x-matroska')],

  ['mp3', audio('audio/mpeg')],
  ['m4a', audio('audio/mp4')],
  ['ogg', audio('audio/ogg')],
  ['oga', audio('audio/ogg')],
  ['opus', audio('audio/ogg')],
  ['wav', audio('audio/wav')],
  ['flac', audio('audio/flac')],

  ['pdf', pdf],

  ['txt', text],
  ['md', text],
  ['log', text],
  ['csv', text],
]);

/**
 * How the browser may show a file, going by its name. Undefined means it must
 * be a download. The contents are never looked at: the browser is told not to
 * guess either, so a file that isn't what its name says is just broken.
 */
export function inlineType(name: string): InlineType | undefined {
  const dot = name.lastIndexOf('.');
  if (dot === -1) return undefined;
  return TYPES.get(name.slice(dot + 1).toLowerCase());
}
