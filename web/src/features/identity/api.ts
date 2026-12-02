// The calls to the server's login API. The types come from `shared/`, which the
// server also uses. Only the types are imported, so no schema code ends up in
// the web app.
import type { CurrentUser, LoginRequest } from '@family-hub/shared';
import { ApiError, call } from '../../app/http';

/** Who is logged in, or null for nobody. Throws if the server can't say. */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const response = await call('/api/auth/me');
  if (response.status === 401) return null;
  if (!response.ok) throw new ApiError(response);
  return (await response.json()) as CurrentUser;
}

export async function postLogin(
  credentials: LoginRequest,
): Promise<CurrentUser> {
  const response = await call('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (!response.ok) throw new ApiError(response);
  return (await response.json()) as CurrentUser;
}

export async function postLogout(): Promise<void> {
  const response = await call('/api/auth/logout', { method: 'POST' });
  if (!response.ok) throw new ApiError(response);
}
