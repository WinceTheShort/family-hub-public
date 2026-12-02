/*
 * THE FILE VIEWERS: HOW THEY LOOK
 *
 * WHERE TO CHANGE WHAT
 *   Text, or its language ...... TEXT, below
 *   The bar around a file ...... `Frame`, below
 *   Photos ..................... ImageViewer.tsx (they have their own frame)
 *   Video and audio ............ MediaPlayer.tsx
 *   Text files and PDFs ........ TextViewer.tsx and PdfViewer.tsx
 *
 * What can be shown is decided by the server: each file in a listing has a
 * `view` field, or none if it can only be downloaded.
 *
 * The photo viewer and the player are loaded only when they're first needed.
 */
import { Component, lazy, Suspense, type ReactNode } from 'react';
import {
  AppBar,
  Box,
  Button,
  CircularProgress,
  Dialog,
  IconButton,
  Toolbar,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DownloadIcon from '@mui/icons-material/Download';
import type { FolderEntry } from '@family-hub/shared';
import type { Folder, Listing } from '../useFolder';
import PdfViewer from './PdfViewer';
import TextViewer from './TextViewer';
import { useFileLink, type FileProblem } from './useFileLink';

const ImageViewer = lazy(() => import('./ImageViewer'));
const MediaPlayer = lazy(() => import('./MediaPlayer'));

// All the text of the viewers.
const TEXT = {
  close: 'Close',
  download: 'Download',
  loading: 'Loading the file',
  cantShowHere: "This file can't be shown here.",
  folderFailed: "Can't load this folder.",
  viewerFailed: "Couldn't load the viewer. Reload the page and try again.",
  cutShort:
    'Only the first 1 MB of this file is shown. Download it to see it all.',
  emptyFile: 'This file is empty.',
  openPdf: 'Open PDF',
  pdfHint: 'It opens in a new tab.',
  problems: {
    gone: "This file isn't there any more.",
    unshowable: "This file couldn't be shown. You can download it instead.",
    failed: "Couldn't load this file.",
  } satisfies Record<FileProblem, string>,
};

interface Props {
  folder: Folder;
  /** The name of the file to show. */
  name: string;
  listing: Listing;
  /** The folder's entries in the order of the list, once it has loaded. */
  entries: FolderEntry[];
  onShow: (name: string) => void;
  onClose: () => void;
  onDownload: (name: string) => void;
  isDownloading: (name: string) => boolean;
}

export default function FileViewer(props: Props) {
  const { name, listing, entries, onClose } = props;
  const entry = entries.find((e) => e.name === name && e.kind === 'file');

  // After a reload with a viewer open, the folder has to load first.
  if (!entry) {
    return (
      <Frame {...props} canDownload={false}>
        {listing.status === 'loading' ? (
          <CircularProgress aria-label={TEXT.loading} />
        ) : (
          <Message>
            {listing.status === 'failed'
              ? TEXT.folderFailed
              : TEXT.problems.gone}
          </Message>
        )}
      </Frame>
    );
  }

  if (entry.view === 'image') {
    return (
      <Loader {...props}>
        <ImageViewer
          folder={props.folder}
          images={entries.filter((e) => e.view === 'image')}
          name={name}
          onShow={props.onShow}
          onClose={onClose}
          onDownload={props.onDownload}
          isDownloading={props.isDownloading}
          text={TEXT}
        />
      </Loader>
    );
  }

  return (
    <Frame {...props} canDownload>
      {entry.view === undefined ? (
        <Message onDownload={() => props.onDownload(name)}>
          {TEXT.cantShowHere}
        </Message>
      ) : (
        // A new one for each file, so nothing is left over from the last.
        <Content key={name} {...props} view={entry.view} />
      )}
    </Frame>
  );
}

/** A file that the browser may show, apart from images. */
function Content({
  folder,
  name,
  view,
  onDownload,
}: Props & { view: Exclude<FolderEntry['view'], 'image' | undefined> }) {
  const { state, loadFailed } = useFileLink(folder, name);

  if (state.status === 'loading') {
    return <CircularProgress aria-label={TEXT.loading} />;
  }
  if (state.status === 'problem') {
    return (
      <Message
        onDownload={
          state.problem === 'gone' ? undefined : () => onDownload(name)
        }
      >
        {TEXT.problems[state.problem]}
      </Message>
    );
  }

  switch (view) {
    case 'text':
      return <TextViewer url={state.url} onFail={loadFailed} text={TEXT} />;
    case 'pdf':
      return <PdfViewer url={state.url} name={name} text={TEXT} />;
    case 'video':
    case 'audio':
      return (
        <ErrorCatcher fallback={<Message>{TEXT.viewerFailed}</Message>}>
          <Suspense fallback={<CircularProgress aria-label={TEXT.loading} />}>
            <MediaPlayer
              kind={view}
              url={state.url}
              name={name}
              onFail={loadFailed}
            />
          </Suspense>
        </ErrorCatcher>
      );
  }
}

/** The bar with the file's name, and the room below it, over the whole window. */
function Frame({
  name,
  onClose,
  onDownload,
  isDownloading,
  canDownload,
  children,
}: Props & { canDownload: boolean; children: ReactNode }) {
  return (
    <Dialog fullScreen open onClose={onClose} aria-label={name}>
      <AppBar position="static" color="default">
        <Toolbar>
          <IconButton edge="start" aria-label={TEXT.close} onClick={onClose}>
            <CloseIcon />
          </IconButton>
          <Typography noWrap component="h2" sx={{ flexGrow: 1, mx: 1 }}>
            {name}
          </Typography>
          {canDownload && (
            // Not disabled while busy: a disabled button loses the focus, and
            // then Escape no longer closes the viewer. A second click meanwhile
            // does nothing anyway.
            <Button
              color="inherit"
              startIcon={
                isDownloading(name) ? (
                  <CircularProgress size={18} color="inherit" />
                ) : (
                  <DownloadIcon />
                )
              }
              aria-busy={isDownloading(name)}
              onClick={() => onDownload(name)}
              sx={{ flexShrink: 0 }}
            >
              {TEXT.download}
            </Button>
          )}
        </Toolbar>
      </AppBar>
      {/* The viewer gets all the room that's left. */}
      <Box
        sx={{
          flexGrow: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {children}
      </Box>
    </Dialog>
  );
}

function Message({
  onDownload,
  children,
}: {
  onDownload?: () => void;
  children: ReactNode;
}) {
  return (
    <Box sx={{ textAlign: 'center', p: 3 }}>
      <Typography role="alert" sx={{ mb: 2 }}>
        {children}
      </Typography>
      {onDownload && (
        <Button
          variant="contained"
          startIcon={<DownloadIcon />}
          onClick={onDownload}
        >
          {TEXT.download}
        </Button>
      )}
    </Box>
  );
}

/** Waits for the photo viewer, which brings its own frame, to be loaded. */
function Loader(props: Props & { children: ReactNode }) {
  const inFrame = (content: ReactNode) => (
    <Frame {...props} canDownload>
      {content}
    </Frame>
  );
  return (
    <ErrorCatcher fallback={inFrame(<Message>{TEXT.viewerFailed}</Message>)}>
      <Suspense
        fallback={inFrame(<CircularProgress aria-label={TEXT.loading} />)}
      >
        {props.children}
      </Suspense>
    </ErrorCatcher>
  );
}

/**
 * Shows `fallback` if what's inside breaks, for instance because its code
 * couldn't be loaded. Without this, the whole app would go blank.
 */
class ErrorCatcher extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
