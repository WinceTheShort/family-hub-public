/*
 * THE FILES PAGE: HOW IT LOOKS
 *
 * WHERE TO CHANGE WHAT
 *   The tabs ......................... TAB_SETTINGS, below
 *   How many items show at once ...... ITEMS_PER_PAGE, below
 *   Text, or its language ............ TEXT, below
 *   Tabs, breadcrumbs and messages ... this file
 *   The list itself, its phone menu
 *   and download buttons ............. FileList.tsx
 *   When the phone look is used ...... phone.ts
 *   The file viewers ................. viewer/FileViewer.tsx
 *   Sorting rules .................... sort.ts
 *   How sizes and dates are written .. format.ts
 *
 * Which folder is open, and loading it, is in useFolder.ts. Downloading is in
 * useDownload.ts.
 */
import { useState, type ComponentProps } from 'react';
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  IconButton,
  LinearProgress,
  Link,
  Snackbar,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import type { RootName } from '@family-hub/shared';
import FileList, { type FileListText } from './FileList';
import { sortEntries, useSortOrder } from './sort';
import { useDownload, type DownloadProblem } from './useDownload';
import { useCurrentFolder, useListing } from './useFolder';
import FileViewer from './viewer/FileViewer';

// THE TABS. Each shows one of the two places files can be in: `home`, your own
// folder, and `shared`. Change a label, or move a line to change the order.
const TAB_SETTINGS: {
  tabs: { root: RootName; label: string }[];
  /** The tab that's shown when Files is opened. */
  opensFirst: RootName;
} = {
  tabs: [
    { root: 'home', label: 'My files' },
    { root: 'shared', label: 'Shared' },
  ],
  opensFirst: 'home',
};

// A large folder shows this many items, and a button for more. Drawing
// thousands of rows at once makes a phone slow.
const ITEMS_PER_PAGE = 500;

// All the text on the page.
const TEXT = {
  title: 'Files',
  tabs: 'Places',
  breadcrumbs: 'Folder path',
  showPath: 'Show the whole path',
  refresh: 'Refresh',
  loading: 'Loading the folder',
  empty: 'This folder is empty',
  notFound: "This folder isn't there any more",
  goToStart: 'Go to the start',
  failed: "Can't load this folder",
  retry: 'Try again',
  showMore: (hidden: number) => `Show more (${hidden} left)`,
};

// What's said when a download can't be started.
const DOWNLOAD_PROBLEMS: Record<DownloadProblem, string> = {
  gone: "This file isn't there any more. Refresh the folder.",
  failed: "Couldn't download the file.",
};

const LIST_TEXT: FileListText = {
  name: 'Name',
  size: 'Size',
  modified: 'Modified',
  sort: 'Sort',
  ascending: 'ascending',
  descending: 'descending',
  detailsOf: (name) => `Details of ${name}`,
  download: 'Download',
  downloadFile: (name) => `Download ${name}`,
  folder: 'Folder',
  file: 'File',
};

const roots = TAB_SETTINGS.tabs.map((tab) => tab.root);

export default function FilesPage() {
  const { folder, file, visit, openFolder, openFile, showFile, closeFile } =
    useCurrentFolder(roots, TAB_SETTINGS.opensFirst);
  const { listing, request, reload } = useListing(folder, visit);
  const { order, sortBy } = useSortOrder();
  const { download, isDownloading, problem, clearProblem } =
    useDownload(folder);
  const entries =
    listing.status === 'ready' ? sortEntries(listing.entries, order) : [];

  const atStart = folder.path === '';
  const names = atStart ? [] : folder.path.split('/');
  const rootLabel = TAB_SETTINGS.tabs.find(
    (tab) => tab.root === folder.root,
  )?.label;
  // The tab's own folder, then each folder on the way to the open one.
  const crumbs = [rootLabel ?? '', ...names].map((label, depth) => ({
    label,
    path: names.slice(0, depth).join('/'),
  }));

  const openChild = (name: string) =>
    openFolder({
      root: folder.root,
      path: atStart ? name : `${folder.path}/${name}`,
    });

  return (
    // Keeps the columns from drifting far apart on very wide screens.
    <Box sx={{ maxWidth: 1000 }}>
      <Typography variant="h5" component="h1" gutterBottom>
        {TEXT.title}
      </Typography>

      <Tabs
        value={folder.root}
        aria-label={TEXT.tabs}
        sx={{ borderBottom: 1, borderColor: 'divider' }}
      >
        {TAB_SETTINGS.tabs.map((tab) => (
          <Tab
            key={tab.root}
            value={tab.root}
            label={tab.label}
            // Also from further down: the tab goes to its first folder.
            onClick={() => openFolder({ root: tab.root, path: '' })}
          />
        ))}
      </Tabs>

      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
        <Breadcrumbs
          // A new one for each folder, so that it's shortened again.
          key={`${folder.root}/${folder.path}`}
          aria-label={TEXT.breadcrumbs}
          expandText={TEXT.showPath}
          // Longer paths show the first, "…", and the last two.
          maxItems={3}
          itemsBeforeCollapse={1}
          itemsAfterCollapse={2}
          sx={{ flexGrow: 1, minWidth: 0 }}
        >
          {crumbs.map(({ label, path }, depth) => {
            const style = {
              display: 'block',
              maxWidth: { xs: 110, sm: 220 },
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            };
            return depth === crumbs.length - 1 ? (
              <Typography
                key={path}
                aria-current="page"
                title={label}
                sx={style}
              >
                {label}
              </Typography>
            ) : (
              <Link
                key={path}
                component="button"
                underline="hover"
                color="inherit"
                variant="body1"
                title={label}
                onClick={() => openFolder({ root: folder.root, path })}
                sx={style}
              >
                {label}
              </Link>
            );
          })}
        </Breadcrumbs>
        {/* Changes made over Samba don't show up by themselves. */}
        <IconButton
          aria-label={TEXT.refresh}
          title={TEXT.refresh}
          onClick={reload}
        >
          <RefreshIcon />
        </IconButton>
      </Box>

      {listing.status === 'loading' && (
        <LinearProgress aria-label={TEXT.loading} />
      )}

      {listing.status === 'ready' &&
        (listing.entries.length === 0 ? (
          <Typography color="text.secondary" sx={{ py: 2 }}>
            {TEXT.empty}
          </Typography>
        ) : (
          <PagedList
            // Starts again from the first page for every folder.
            key={request}
            entries={entries}
            order={order}
            onSort={sortBy}
            onOpenFolder={openChild}
            onOpenFile={openFile}
            onDownload={download}
            isDownloading={isDownloading}
          />
        ))}

      {listing.status === 'notFound' && (
        <Alert
          severity="warning"
          action={
            // At the start there's nowhere further back to go.
            <Button
              color="inherit"
              size="small"
              onClick={
                atStart
                  ? reload
                  : () => openFolder({ root: folder.root, path: '' })
              }
            >
              {atStart ? TEXT.retry : TEXT.goToStart}
            </Button>
          }
        >
          {TEXT.notFound}
        </Alert>
      )}

      {listing.status === 'failed' && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={reload}>
              {TEXT.retry}
            </Button>
          }
        >
          {TEXT.failed}
        </Alert>
      )}

      {file !== undefined && (
        <FileViewer
          folder={folder}
          name={file}
          listing={listing}
          entries={entries}
          onShow={showFile}
          onClose={closeFile}
          onDownload={download}
          isDownloading={isDownloading}
        />
      )}

      <Snackbar
        open={problem !== undefined}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="error" onClose={clearProblem}>
          {problem && DOWNLOAD_PROBLEMS[problem]}
        </Alert>
      </Snackbar>
    </Box>
  );
}

/** The list, a page at a time. All entries are sorted before they're cut off. */
function PagedList(props: Omit<ComponentProps<typeof FileList>, 'text'>) {
  const [shown, setShown] = useState(ITEMS_PER_PAGE);
  const hidden = props.entries.length - shown;

  return (
    <>
      <FileList
        {...props}
        entries={props.entries.slice(0, shown)}
        text={LIST_TEXT}
      />
      {hidden > 0 && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
          <Button
            variant="outlined"
            onClick={() => setShown(shown + ITEMS_PER_PAGE)}
          >
            {TEXT.showMore(hidden)}
          </Button>
        </Box>
      )}
    </>
  );
}
