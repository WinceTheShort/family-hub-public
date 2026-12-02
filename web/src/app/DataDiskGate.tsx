// While the data disk is missing, this shows a warning in place of the whole
// app: no files, music or navigation. It only decides what's on screen. What
// turns the files off is the server.
import { useEffect, useState } from 'react';
import { Outlet } from 'react-router';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  CircularProgress,
  Typography,
} from '@mui/material';
import LogoutButton from '../features/identity/LogoutButton';
import { useAuth } from '../features/identity/useAuth';
import { getDataDiskStatus, onDataDiskTrouble } from './dataDisk';
import { ApiError } from './http';

// All the text of these screens.
const TEXT = {
  missingTitle: "The data disk isn't available",
  missing:
    'Files and music are turned off. Once the disk is mounted again, Family Hub has to be restarted.',
  unreachable: "Can't reach Family Hub",
  retry: 'Try again',
  checking: 'Loading',
};

type Disk = 'checking' | 'available' | 'missing' | 'unreachable';

/** Pages that need the data disk. */
export default function DataDiskGate() {
  const { sessionEnded } = useAuth();
  const [disk, setDisk] = useState<Disk>('checking');
  // Increasing this asks the server again.
  const [check, setCheck] = useState(0);
  // The last `check` that has been answered.
  const [answered, setAnswered] = useState(-1);

  useEffect(() => onDataDiskTrouble(() => setCheck((n) => n + 1)), []);

  useEffect(() => {
    // Set when this check is replaced, so that a late answer is ignored.
    let outdated = false;
    getDataDiskStatus().then(
      ({ available }) => {
        if (outdated) return;
        setDisk(available ? 'available' : 'missing');
        setAnswered(check);
      },
      (cause: unknown) => {
        if (outdated) return;
        if (cause instanceof ApiError && cause.status === 401) sessionEnded();
        // An app that's already in use stays: its pages report their own
        // errors.
        setDisk((now) => (now === 'available' ? now : 'unreachable'));
        setAnswered(check);
      },
    );
    return () => {
      outdated = true;
    };
  }, [check, sessionEnded]);

  if (disk === 'available') return <Outlet />;

  return (
    <Box
      component="main"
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
      {disk === 'checking' ? (
        <CircularProgress aria-label={TEXT.checking} />
      ) : (
        <>
          {disk === 'missing' ? (
            <Alert severity="warning" sx={{ maxWidth: 480 }}>
              <AlertTitle>{TEXT.missingTitle}</AlertTitle>
              {TEXT.missing}
            </Alert>
          ) : (
            <Typography variant="h6" component="h1">
              {TEXT.unreachable}
            </Typography>
          )}
          <Button
            variant="contained"
            onClick={() => setCheck((n) => n + 1)}
            loading={answered !== check}
          >
            {TEXT.retry}
          </Button>
          <Box sx={{ display: 'flex', alignItems: 'center', maxWidth: 1 }}>
            <LogoutButton />
          </Box>
        </>
      )}
    </Box>
  );
}
