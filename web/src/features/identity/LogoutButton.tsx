import { useState } from 'react';
import { Alert, Button, Snackbar, Typography } from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import { useAuth } from './useAuth';

const TEXT = {
  logOut: 'Log out',
  // It matters on a borrowed computer that this isn't missed.
  failed: "Couldn't log out. You're still logged in.",
};

/** Who is logged in, and the way out. Made for the header. */
export default function LogoutButton() {
  const { user, logOut } = useAuth();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);

  async function onClick() {
    setWorking(true);
    setFailed(false);
    try {
      // On success, the login page replaces the one with this button.
      await logOut();
    } catch {
      // The session cookie can't be removed by the page itself, so the user
      // stays logged in until the server confirms.
      setFailed(true);
      setWorking(false);
    }
  }

  return (
    <>
      <Typography noWrap sx={{ mr: 1, minWidth: 0 }}>
        {user?.username}
      </Typography>
      <Button
        color="inherit"
        startIcon={<LogoutIcon />}
        onClick={onClick}
        loading={working}
        sx={{ flexShrink: 0 }}
      >
        {TEXT.logOut}
      </Button>
      <Snackbar
        open={failed}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="error" onClose={() => setFailed(false)}>
          {TEXT.failed}
        </Alert>
      </Snackbar>
    </>
  );
}
