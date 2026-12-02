// Who may do what with the family's files. This is separate from login: the
// `identity` module says who someone is, and this says what they may do.
//
// Samba doesn't use this. Its own settings keep Samba users out of each other's
// folders, so a change to these rules may need a change there too.

/**
 * What someone wants to do. The web app only reads for now. Adding an action
 * means deciding its rules in `can` first.
 */
export type Action = 'read';

/**
 * May `user` do this to the file or folder at `location`? Whatever no rule here
 * allows is refused. There are no roles: every account is a family member's.
 *
 * A location is the names leading there from the data folder, so
 * `people/alice/photos` is `['people', 'alice', 'photos']`. It says where something
 * really is, not how a client asked for it.
 */
export function can(
  user: { username: string },
  action: Action,
  location: readonly string[],
): boolean {
  // The type allows nothing else, but a mistake elsewhere mustn't either.
  if (action !== 'read') return false;
  // `shared/../people/bob` starts with `shared`, but isn't in it.
  if (!location.every(isPlainName)) return false;

  // Whole names are compared: `people/alicea` isn't inside `people/alice`.
  const [top, owner] = location;

  // The shared folder, and everything in it.
  if (top === 'shared') return true;

  // The user's own folder, and everything in it. Without the first check, a
  // missing username would match a missing name.
  return top === 'people' && owner !== undefined && owner === user.username;
}

/** One real name: not a way up or down, and not several names in one. */
function isPlainName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/');
}
