// How the login form behaves. How it looks is in LoginPage.tsx, so you
// shouldn't need to change this file to restyle the page.
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ApiError } from '../../app/http';
import { useAuth } from './useAuth';

/** Why a login failed. LoginPage.tsx turns this into a message. */
export type LoginError =
  | { kind: 'wrongCredentials' }
  | { kind: 'tooMany'; minutes: number }
  | { kind: 'unreachable' }
  | { kind: 'other'; status: number };

// Phone keyboards mustn't change what's typed. This also matters for the
// password while it's shown as plain text.
const asTyped = {
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
  required: true,
};

/**
 * Everything the login form needs. Spread `usernameProps` and `passwordProps`
 * onto two MUI `TextField`s, and give `submit` to the form. After a successful
 * login, the app leaves the login page by itself.
 */
export function useLoginForm() {
  const { logIn } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordShown, setPasswordShown] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginError>();
  const passwordInput = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    // Without this, the browser would reload the page.
    event.preventDefault();
    // Sending twice would count as two attempts against the login limit.
    if (submitting) return;
    setSubmitting(true);
    setError(undefined);

    try {
      await logIn({
        // Usernames are all lowercase, and phones like to add a capital letter
        // or a space. The password is sent exactly as typed.
        username: username.trim().toLowerCase(),
        password,
      });
    } catch (cause) {
      const failure = toLoginError(cause);
      setError(failure);
      setSubmitting(false);
      if (failure.kind === 'wrongCredentials') {
        setPassword('');
        passwordInput.current?.focus();
      }
    }
  }

  return {
    submit,
    submitting,
    error,
    passwordShown,
    togglePasswordShown: () => setPasswordShown((shown) => !shown),
    // `name` and `autoComplete` let password managers recognize the fields.
    usernameProps: {
      name: 'username',
      autoComplete: 'username',
      value: username,
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        setUsername(event.target.value),
      // `htmlInput` settings go to the `<input>` element itself.
      slotProps: { htmlInput: { ...asTyped, maxLength: 32 } },
    },
    passwordProps: {
      name: 'password',
      type: passwordShown ? 'text' : 'password',
      autoComplete: 'current-password',
      value: password,
      onChange: (event: ChangeEvent<HTMLInputElement>) =>
        setPassword(event.target.value),
      inputRef: passwordInput,
      slotProps: { htmlInput: asTyped },
    },
  };
}

function toLoginError(cause: unknown): LoginError {
  // Not an `ApiError`: no usable answer arrived at all.
  if (!(cause instanceof ApiError)) return { kind: 'unreachable' };
  if (cause.status === 401) return { kind: 'wrongCredentials' };
  if (cause.status === 429) {
    // The server's limit window is 15 minutes, if it doesn't say.
    const seconds = cause.retryAfterSeconds ?? 15 * 60;
    return { kind: 'tooMany', minutes: Math.max(1, Math.ceil(seconds / 60)) };
  }
  if (cause.status >= 500) return { kind: 'unreachable' };
  return { kind: 'other', status: cause.status };
}
