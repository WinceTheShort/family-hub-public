import { useEffect, useRef, useState } from 'react';
import { Alert, Box, CircularProgress, Typography } from '@mui/material';

/** Only this much of a longer file is loaded and shown: 1 MB. */
const SHOWN_BYTES = 1024 * 1024;

interface Props {
  url: string;
  onFail: () => void;
  text: { loading: string; cutShort: string; emptyFile: string };
}

export default function TextViewer({ url, onFail, text }: Props) {
  const [content, setContent] = useState<{ text: string; cutShort: boolean }>();
  // A new function on every drawing mustn't start the loading again.
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  });

  useEffect(() => {
    const abort = new AbortController();
    loadStart(url, abort.signal).then(setContent, () => {
      if (!abort.signal.aborted) fail.current();
    });
    return () => abort.abort();
  }, [url]);

  if (!content) return <CircularProgress aria-label={text.loading} />;

  return (
    <Box sx={{ width: 1, height: 1, overflow: 'auto', p: 2 }}>
      {content.cutShort && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {text.cutShort}
        </Alert>
      )}
      {content.text === '' ? (
        <Typography color="text.secondary">{text.emptyFile}</Typography>
      ) : (
        // React writes it as text, so any HTML in it is shown, not run.
        <Box
          component="pre"
          sx={{
            m: 0,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            fontSize: 14,
          }}
        >
          {content.text}
        </Box>
      )}
    </Box>
  );
}

/** Loads the beginning of a text file, which is always read as UTF-8. */
async function loadStart(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    headers: { range: `bytes=0-${SHOWN_BYTES - 1}` },
    signal,
  });
  // The answer to a part of an empty file: there's no such part.
  if (response.status === 416) return { text: '', cutShort: false };
  if (!response.ok) throw new Error(`Answer ${response.status}`);

  // Such as `bytes 0-1048575/5000000`: the last number is the whole size.
  const size = Number(response.headers.get('content-range')?.split('/')[1]);
  const cutShort = size > SHOWN_BYTES;
  const decoded = new TextDecoder().decode(await response.arrayBuffer());
  return {
    // The cut may have split a character, which then shows as "�".
    text: cutShort ? decoded.replace(/�+$/, '') : decoded,
    cutShort,
  };
}
