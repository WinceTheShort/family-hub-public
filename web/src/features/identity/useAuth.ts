import { createContext, useContext } from 'react';
import type { CurrentUser, LoginRequest } from '@family-hub/shared';

export interface Auth {
  /** Null when nobody is logged in. */
  user: CurrentUser | null;
  /** True after logging out with the button, until the next login. */
  loggedOut: boolean;
  /** Both throw if the server doesn't confirm, and then nothing changes. */
  logIn: (credentials: LoginRequest) => Promise<void>;
  logOut: () => Promise<void>;
  /**
   * For when the API answers `401` to someone who seemed to be logged in. The
   * login page is shown, and afterwards the page that was open.
   */
  sessionEnded: () => void;
}

export const AuthContext = createContext<Auth | null>(null);

/** Who is logged in. Works anywhere inside `AuthProvider`. */
export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth() needs an AuthProvider around it');
  return auth;
}
