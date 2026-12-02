// The two route guards. They only decide which page to show: anyone can change
// code that runs in their own browser. What protects the data is the server,
// which refuses requests without a session.
import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './useAuth';

const HOME = '/files';

/** Pages for logged-in users. Others are sent to the login page. */
export default function RequireAuth() {
  const { user, loggedOut } = useAuth();
  const { pathname, search, hash } = useLocation();
  if (user) return <Outlet />;

  // The page is remembered, to return to it after logging in. Not after logging
  // out: the next person to log in may be someone else. It's kept in the
  // browser's history state, which a link can't set.
  const state = loggedOut ? undefined : { from: pathname + search + hash };
  return <Navigate to="/login" replace state={state} />;
}

/** The login page. Someone who is logged in is sent into the app. */
export function OnlyLoggedOut() {
  const { user } = useAuth();
  const { state } = useLocation();
  if (!user) return <Outlet />;

  return <Navigate to={pathInApp(state?.from)} replace />;
}

/**
 * Returns `from` if it's a path within the app, and the start page otherwise.
 * Starting with `/` isn't enough: to a browser, `//other.example` is another
 * website.
 */
function pathInApp(from: unknown): string {
  if (typeof from !== 'string') return HOME;
  const url = new URL(from, window.location.origin);
  const path = url.pathname + url.search + url.hash;
  const isOurs =
    url.origin === window.location.origin && !path.startsWith('//');
  return isOurs ? path : HOME;
}
