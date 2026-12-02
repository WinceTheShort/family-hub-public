import { Box, Button, Typography } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useIsPhone } from '../phone';

interface Props {
  url: string;
  name: string;
  text: { openPdf: string; pdfHint: string };
}

/** The browser's own PDF viewer: inside the page, or on phones in a new tab. */
export default function PdfViewer({ url, name, text }: Props) {
  // Phone browsers may show only the first page inside another page, or
  // nothing at all.
  if (useIsPhone()) {
    return (
      <Box sx={{ textAlign: 'center', p: 3 }}>
        <Button
          variant="contained"
          startIcon={<OpenInNewIcon />}
          href={url}
          target="_blank"
          rel="noopener"
        >
          {text.openPdf}
        </Button>
        <Typography color="text.secondary" sx={{ mt: 2 }}>
          {text.pdfHint}
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      component="iframe"
      src={url}
      title={name}
      sx={{ width: 1, height: 1, border: 0 }}
    />
  );
}
