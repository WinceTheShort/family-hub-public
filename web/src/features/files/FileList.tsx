/*
 * THE FILE LIST: HOW IT LOOKS
 *
 * Pictures show a thumbnail instead of an icon (Thumbnail.tsx).
 *
 * There are two looks. Wide screens get a table with columns, and a download
 * button on each file (`FileTable`). Phones get rows with only an icon and a
 * name, and a button that opens the details and the download (`PhoneList`). The
 * text comes from FilesPage.tsx, and when the phone look is used is in phone.ts.
 *
 * Styling with `sx` is explained at the top of
 * ../identity/LoginPage.tsx. Colors and fonts for the whole app are in
 * ../../app/theme.ts.
 */
import { useState, type ReactNode } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Popover,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  Typography,
} from '@mui/material';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import AudiotrackIcon from '@mui/icons-material/Audiotrack';
import DescriptionIcon from '@mui/icons-material/Description';
import DownloadIcon from '@mui/icons-material/Download';
import FolderIcon from '@mui/icons-material/Folder';
import ImageIcon from '@mui/icons-material/Image';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import MovieIcon from '@mui/icons-material/Movie';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import type { FolderEntry } from '@family-hub/shared';
import { formatDate, formatDateTime, formatSize } from './format';
import { useIsPhone } from './phone';
import type { SortKey, SortOrder } from './sort';
import Thumbnail, { THUMBNAIL_SIZE } from './Thumbnail';

/** Which icon a file gets, by the end of its name. Others get a plain one. */
const FILE_ICONS: [ReactNode, string[]][] = [
  [<ImageIcon />, ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'svg', 'bmp']],
  [<MovieIcon />, ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v']],
  [<AudiotrackIcon />, ['mp3', 'flac', 'm4a', 'ogg', 'opus', 'wav']],
  [<PictureAsPdfIcon />, ['pdf']],
  [<DescriptionIcon />, ['txt', 'md', 'doc', 'docx', 'odt', 'rtf']],
];

export interface FileListText {
  name: string;
  size: string;
  modified: string;
  /** The button that chooses the order on phones. */
  sort: string;
  ascending: string;
  descending: string;
  /** Names a row's details button, for screen readers. */
  detailsOf: (name: string) => string;
  /** The button in a phone's details. */
  download: string;
  /** Names a row's download button, also its tooltip. */
  downloadFile: (name: string) => string;
  folder: string;
  file: string;
}

interface Props {
  /** Already in the order to show them in. */
  entries: FolderEntry[];
  order: SortOrder;
  onSort: (key: SortKey) => void;
  onOpenFolder: (name: string) => void;
  /** Opens the file's viewer. */
  onOpenFile: (name: string) => void;
  /** Finishes when the browser has the download, or it has failed. */
  onDownload: (name: string) => Promise<void>;
  isDownloading: (name: string) => boolean;
  text: FileListText;
}

export default function FileList(props: Props) {
  return useIsPhone() ? <PhoneList {...props} /> : <FileTable {...props} />;
}

/** What opening an entry does: into a folder, or to a file's viewer. */
const opener = (entry: FolderEntry, props: Props) => () =>
  entry.kind === 'folder'
    ? props.onOpenFolder(entry.name)
    : props.onOpenFile(entry.name);

function EntryIcon({
  entry,
  text,
}: {
  entry: FolderEntry;
  text: FileListText;
}) {
  const isFolder = entry.kind === 'folder';
  const extension = entry.name.split('.').pop()?.toLowerCase() ?? '';
  const icon = isFolder ? (
    <FolderIcon color="primary" />
  ) : (
    (FILE_ICONS.find(([, endings]) => endings.includes(extension))?.[0] ?? (
      <InsertDriveFileIcon />
    ))
  );
  return (
    // Screen readers say whether it's a folder or a file.
    <Box
      component="span"
      role="img"
      aria-label={isFolder ? text.folder : text.file}
      sx={{
        display: 'flex',
        justifyContent: 'center',
        flexShrink: 0,
        // As wide as a thumbnail, so that the names line up.
        width: THUMBNAIL_SIZE,
        color: 'text.secondary',
      }}
    >
      {entry.thumbnail ? (
        <Thumbnail key={entry.thumbnail} src={entry.thumbnail} icon={icon} />
      ) : (
        icon
      )}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Wide screens
// ---------------------------------------------------------------------------

// The widths of the columns after the name, which gets the rest. They're
// narrower below 900px (`md`), where the side menu leaves the table little room.
const COLUMNS: { key: SortKey; width?: { xs: number; md: number } }[] = [
  { key: 'name' },
  { key: 'size', width: { xs: 80, md: 100 } },
  { key: 'modified', width: { xs: 120, md: 140 } },
];

// What doesn't fit its column is cut short, never drawn over the next one.
const cutShort = {
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

// The last column, with the download buttons.
const DOWNLOAD_WIDTH = 56;

function FileTable(props: Props) {
  const { entries, order, onSort, text } = props;

  return (
    // `fixed` keeps long names from widening the table.
    <Table
      size="small"
      sx={{
        tableLayout: 'fixed',
        '& .MuiTableCell-root': { px: { xs: 1, md: 2 } },
      }}
    >
      <TableHead>
        <TableRow>
          {COLUMNS.map(({ key, width }) => (
            <TableCell
              key={key}
              sx={{ width }}
              align={key === 'size' ? 'right' : 'left'}
              sortDirection={order.key === key ? order.direction : false}
            >
              <TableSortLabel
                active={order.key === key}
                direction={order.key === key ? order.direction : 'asc'}
                onClick={() => onSort(key)}
              >
                {text[key]}
              </TableSortLabel>
            </TableCell>
          ))}
          <TableCell
            aria-label={text.download}
            sx={{ width: DOWNLOAD_WIDTH }}
          />
        </TableRow>
      </TableHead>
      <TableBody>
        {entries.map((entry) => {
          const isFolder = entry.kind === 'folder';
          const name = (
            <>
              <EntryIcon entry={entry} text={text} />
              <Typography variant="body2" component="span" noWrap>
                {entry.name}
              </Typography>
            </>
          );
          const nameStyle = {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
            gap: 1.5,
            width: 1,
            minHeight: 32,
          };
          return (
            <TableRow
              key={entry.name}
              hover
              sx={{ cursor: 'pointer' }}
              // The whole row opens the entry. A click on the button inside,
              // also one made with the keyboard, arrives here too.
              onClick={opener(entry, props)}
            >
              <TableCell title={entry.name}>
                <ButtonBase sx={nameStyle}>{name}</ButtonBase>
              </TableCell>
              <TableCell align="right" sx={cutShort}>
                {entry.size === undefined ? '' : formatSize(entry.size)}
              </TableCell>
              <TableCell sx={cutShort} title={formatDateTime(entry.modified)}>
                {formatDate(entry.modified)}
              </TableCell>
              {/* Less padding, so that the button fits its column. */}
              <TableCell
                align="center"
                sx={{ '&&': { px: 0 }, py: 0 }}
                // So that downloading doesn't open the file too.
                onClick={(event) => event.stopPropagation()}
              >
                {!isFolder && (
                  <IconButton
                    size="small"
                    aria-label={text.downloadFile(entry.name)}
                    title={text.downloadFile(entry.name)}
                    loading={props.isDownloading(entry.name)}
                    onClick={() => void props.onDownload(entry.name)}
                  >
                    <DownloadIcon fontSize="small" />
                  </IconButton>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// ---------------------------------------------------------------------------
// Phones
// ---------------------------------------------------------------------------

function PhoneList(props: Props) {
  const { entries, order, onSort, text } = props;
  // Which entry's details are open, and the button they belong to.
  const [details, setDetails] = useState<{
    button: HTMLElement;
    entry: FolderEntry;
  }>();

  async function downloadFromDetails(entry: FolderEntry) {
    await props.onDownload(entry.name);
    // Closes the menu, unless another entry's has been opened meanwhile.
    setDetails((open) => (open?.entry === entry ? undefined : open));
  }

  return (
    <>
      <PhoneSort order={order} onSort={onSort} text={text} />
      <List disablePadding>
        {entries.map((entry) => {
          const content = (
            <>
              <ListItemIcon sx={{ minWidth: THUMBNAIL_SIZE + 12 }}>
                <EntryIcon entry={entry} text={text} />
              </ListItemIcon>
              <ListItemText
                primary={entry.name}
                slotProps={{ primary: { noWrap: true } }}
              />
            </>
          );
          return (
            <ListItem
              key={entry.name}
              disablePadding
              divider
              // Outside the row's own button, so it never opens the folder.
              secondaryAction={
                <IconButton
                  edge="end"
                  aria-label={text.detailsOf(entry.name)}
                  aria-haspopup="dialog"
                  onClick={(event) =>
                    setDetails({ button: event.currentTarget, entry })
                  }
                >
                  <MoreVertIcon />
                </IconButton>
              }
            >
              <ListItemButton
                onClick={opener(entry, props)}
                sx={{ pl: 0, minHeight: 56 }}
              >
                {content}
              </ListItemButton>
            </ListItem>
          );
        })}
      </List>

      {/* The context menu with the details. */}
      <Popover
        open={details !== undefined}
        anchorEl={details?.button}
        onClose={() => setDetails(undefined)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: {
            role: 'dialog',
            'aria-label': details && text.detailsOf(details.entry.name),
          },
        }}
      >
        {details && (
          <Details
            entry={details.entry}
            downloading={props.isDownloading(details.entry.name)}
            onDownload={() => void downloadFromDetails(details.entry)}
            text={text}
          />
        )}
      </Popover>
    </>
  );
}

/** What the context menu shows. */
function Details({
  entry,
  downloading,
  onDownload,
  text,
}: {
  entry: FolderEntry;
  downloading: boolean;
  onDownload: () => void;
  text: FileListText;
}) {
  const rows = [
    ...(entry.size === undefined ? [] : [[text.size, formatSize(entry.size)]]),
    [text.modified, formatDateTime(entry.modified)],
  ];
  return (
    <Box sx={{ p: 2, maxWidth: 300, minWidth: 220 }}>
      {/* The whole name, on as many lines as it needs. */}
      <Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere', mb: 1 }}>
        {entry.name}
      </Typography>
      <Box
        component="dl"
        sx={{
          display: 'grid',
          gridTemplateColumns: 'auto 1fr',
          columnGap: 2,
          rowGap: 0.5,
          m: 0,
        }}
      >
        {rows.map(([label, value]) => (
          <Box key={label} sx={{ display: 'contents' }}>
            <Typography variant="body2" component="dt" color="text.secondary">
              {label}
            </Typography>
            <Typography variant="body2" component="dd" sx={{ m: 0 }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>
      {/* Folders can't be downloaded. */}
      {entry.kind === 'file' && (
        <Button
          fullWidth
          variant="outlined"
          startIcon={<DownloadIcon />}
          loading={downloading}
          loadingPosition="start"
          onClick={onDownload}
          sx={{ mt: 2 }}
        >
          {text.download}
        </Button>
      )}
    </Box>
  );
}

/** Phones have no column titles, so the order is chosen from a menu. */
function PhoneSort({
  order,
  onSort,
  text,
}: Pick<Props, 'order' | 'onSort' | 'text'>) {
  const [button, setButton] = useState<HTMLElement>();
  const arrow =
    order.direction === 'asc' ? (
      <ArrowUpwardIcon fontSize="small" titleAccess={text.ascending} />
    ) : (
      <ArrowDownwardIcon fontSize="small" titleAccess={text.descending} />
    );

  return (
    <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
      <Button
        size="small"
        endIcon={arrow}
        aria-haspopup="menu"
        onClick={(event) => setButton(event.currentTarget)}
      >
        {text.sort}: {text[order.key]}
      </Button>
      <Menu
        open={button !== undefined}
        anchorEl={button}
        onClose={() => setButton(undefined)}
      >
        {COLUMNS.map(({ key }) => (
          <MenuItem
            key={key}
            selected={order.key === key}
            // Choosing the current one again turns the order around.
            onClick={() => {
              onSort(key);
              setButton(undefined);
            }}
          >
            <Box component="span" sx={{ flexGrow: 1, mr: 3 }}>
              {text[key]}
            </Box>
            {order.key === key && arrow}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}
