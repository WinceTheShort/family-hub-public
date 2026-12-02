import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import type { CurrentUser, LoginRequest } from '@family-hub/shared';
import { getCurrentUser, postLogin, postLogout } from './api';
import { AuthContext } from './useAuth';

// The text of the two screens shown before it's known who you are.
const TEXT = {
  checking: 'Loading',
  unreachable: "Can't reach Family Hub",
  retry: 'Try again',
};

type Session =
  | { status: 'checking' }
  | { status: 'unreachable' }
  | { status: 'ready'; user: CurrentUser | null; loggedOut: boolean };

/**
 * Keeps track of who is logged in. Nothing inside it is shown until the server
 * has said who that is.
 */
export default function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: 'checking' });
  // Increasing this asks the server again.
  const [check, setCheck] = useState(0);

  useEffect(() => {
    // Set when this check is replaced, so that a late answer is ignored.
    let outdated = false;
    getCurrentUser().then(
      (user) => {
        if (!outdated) {
          setSession({ status: 'ready', user, loggedOut: false });
        }
      },
      () => {
        if (!outdated) setSession({ status: 'unreachable' });
      },
    );
    return () => {
      outdated = true;
    };
  }, [check]);

  const checkAgain = () => {
    setSession({ status: 'checking' });
    setCheck((n) => n + 1);
  };

  // With the Back button, a browser can bring back an old copy of the page as it
  // was, maybe still logged in. Such a copy has to ask again.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) checkAgain();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Always the same function, so that an effect can depend on it. It has to be
  // above the early returns, like every hook.
  const sessionEnded = useCallback(() => {
    setSession({ status: 'ready', user: null, loggedOut: false });
  }, []);

  if (session.status === 'checking') {
    return (
      <FullScreen>
        <CircularProgress aria-label={TEXT.checking} />
      </FullScreen>
    );
  }

  if (session.status === 'unreachable') {
    return (
      <FullScreen>
        <Typography variant="h6" component="h1">
          {TEXT.unreachable}
        </Typography>
        <Button variant="contained" onClick={checkAgain}>
          {TEXT.retry}
        </Button>
      </FullScreen>
    );
  }

  const auth = {
    user: session.user,
    loggedOut: session.loggedOut,
    async logIn(credentials: LoginRequest) {
      const user = await postLogin(credentials);
      setSession({ status: 'ready', user, loggedOut: false });
    },
    async logOut() {
      await postLogout();
      setSession({ status: 'ready', user: null, loggedOut: true });
    },
    sessionEnded,
  };

  return <AuthContext value={auth}>{children}</AuthContext>;
}

/** Centers its content in the window. */
function FullScreen({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        p: 2,
      }}
    >
      {children}
    </Box>
  );
}
