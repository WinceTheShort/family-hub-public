import { Typography } from '@mui/material';

export default function NotFoundPage() {
  return (
    <>
      <Typography variant="h5" component="h1" gutterBottom>
        Page not found
      </Typography>
      <Typography color="text.secondary">
        There's nothing at this address.
      </Typography>
    </>
  );
}
