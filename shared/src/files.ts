import { Type, type Static } from 'typebox';

/**
 * The folders a client can ask for files in. `home` is the logged-in user's own
 * folder, so a request has no way to name anyone else's.
 */
export const RootName = Type.Union([
  Type.Literal('home'),
  Type.Literal('shared'),
]);

export type RootName = Static<typeof RootName>;

/** A file or folder, the way a client names it. */
const Address = Type.Object({
  root: RootName,
  // Names separated by `/`, inside the root. Empty for the root itself. The
  // server checks it far more strictly than this.
  path: Type.String({ maxLength: 4096 }),
});

export const ListFolderRequest = Address;

export type ListFolderRequest = Static<typeof ListFolderRequest>;

export const FileLinkRequest = Address;

export type FileLinkRequest = Static<typeof FileLinkRequest>;

export const FileLink = Type.Object({
  /** Where the file can be fetched from. It doesn't show the file's path. */
  url: Type.String(),
});

export type FileLink = Static<typeof FileLink>;

/** The ways a file can be shown. A file that's none of these is only downloaded. */
export const FileKind = Type.Union([
  Type.Literal('image'),
  Type.Literal('video'),
  Type.Literal('audio'),
  Type.Literal('pdf'),
  Type.Literal('text'),
]);

export type FileKind = Static<typeof FileKind>;

/**
 * The longest side of a thumbnail, in pixels. A smaller picture isn't enlarged.
 * The web page imports only this constant's type, which makes its own copy of
 * the number fail to compile if they ever differ.
 */
export const THUMBNAIL_PIXELS = 320;

export const FolderEntry = Type.Object({
  name: Type.String(),
  kind: Type.Union([Type.Literal('file'), Type.Literal('folder')]),
  /** In bytes. Only files have one. */
  size: Type.Optional(Type.Integer()),
  /** Only for a file that the browser may show: what kind of viewer it needs. */
  view: Type.Optional(FileKind),
  /**
   * Only for a picture that gets a small preview: where to fetch it. The address
   * changes when the file does.
   */
  thumbnail: Type.Optional(Type.String()),
  /** When it was last changed, such as `2026-02-11T18:30:00.000Z`. */
  modified: Type.String(),
});

export type FolderEntry = Static<typeof FolderEntry>;

export const FolderListing = Type.Object({
  /** In no particular order. */
  entries: Type.Array(FolderEntry),
});

export type FolderListing = Static<typeof FolderListing>;
