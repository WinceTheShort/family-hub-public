// How the file browser behaves: which folder and file are open, and loading the
// folder. How it looks is in FilesPage.tsx and FileList.tsx.
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { FolderEntry, RootName } from '@family-hub/shared';
import { ApiError } from '../../app/http';
import { useAuth } from '../identity/useAuth';
import { listFolder } from './api';

export interface Folder {
  root: RootName;
  /** Names separated by `/`, inside the root. Empty for the root itself. */
  path: string;
}

/** What each history entry of the file browser remembers. */
interface HistoryState {
  /** Whose folder it is. */
  owner: string;
  folder: Folder;
  /** The name of the file in that folder whose viewer is open. */
  file?: string;
  /**
   * Set while a viewer is open: which visit to the folder is behind it. So
   * opening a file doesn't count as a new visit, and nothing is loaded again.
   */
  visit?: string;
}

/**
 * Which folder is open, and which of its files. The address stays `/files`: both
 * are kept in the browser's history state instead, so Back, Forward and reload
 * still work.
 *
 * `roots` are the ones there are tabs for, and `first` is shown when the history
 * has no usable folder.
 */
export function useCurrentFolder(roots: RootName[], first: RootName) {
  const { user } = useAuth();
  const { state, key } = useLocation();
  const navigate = useNavigate();
  const owner = user?.username ?? '';
  // The history entry that's already being left.
  const closing = useRef<string>(undefined);

  const remembered = readHistory(state, owner, roots);
  const folder = remembered?.folder ?? {
    // If the settings name a tab that isn't there, the first tab is shown.
    root: roots.includes(first) ? first : roots[0],
    path: '',
  };
  const file = remembered?.file;
  // Every history entry counts as a new visit, except a viewer's.
  const visit = remembered?.visit ?? key;

  const go = (next: Omit<HistoryState, 'owner'>, replace = false) => {
    const entry: HistoryState = { owner, ...next };
    navigate('/files', { state: entry, replace });
  };

  return {
    folder,
    file,
    visit,
    openFolder(next: Folder) {
      // Opening the folder that's already open adds nothing to the history.
      if (next.root === folder.root && next.path === folder.path) return;
      go({ folder: next });
    },
    /** Adds a history entry, so that Back closes the viewer. */
    openFile(name: string) {
      go({ folder, file: name, visit });
    },
    /** Moves the open viewer to another file. Back still just closes it. */
    showFile(name: string) {
      if (name !== file) go({ folder, file: name, visit }, true);
    },
    closeFile() {
      // Twice, before the first has happened, would go back two entries.
      if (closing.current === key) return;
      closing.current = key;
      // The router numbers the entries. Normally the folder is the one before.
      const { idx } = (window.history.state ?? {}) as { idx?: number };
      if (idx) navigate(-1);
      else go({ folder }, true);
    },
  };
}

/**
 * The history keeps its state after a logout, and can be older than this version
 * of the app. So it's checked before it's used. Above all, it must be the same
 * person's: otherwise someone pressing Back on a shared computer would see the
 * names of another person's folders and files.
 */
function readHistory(
  state: unknown,
  username: string,
  roots: RootName[],
): Omit<HistoryState, 'owner'> | undefined {
  const { owner, folder, file, visit } = (state ?? {}) as Partial<HistoryState>;
  if (owner !== username || !folder) return undefined;
  const { root, path } = folder;
  if (!roots.includes(root) || typeof path !== 'string') return undefined;
  // One name in this folder, or nothing.
  const isName = typeof file === 'string' && /^[^/]+$/.test(file);
  return {
    folder: { root, path },
    file: isName ? file : undefined,
    visit: isName && typeof visit === 'string' ? visit : undefined,
  };
}

export type Listing =
  | { status: 'loading' }
  | { status: 'ready'; entries: FolderEntry[] }
  /** It isn't there: renamed or deleted over Samba, for instance. */
  | { status: 'notFound' }
  | { status: 'failed' };

/**
 * Loads what's in a folder. It's loaded anew for every `visit`, even a second
 * one to the same folder.
 */
export function useListing({ root, path }: Folder, visit: string) {
  const { sessionEnded } = useAuth();
  const [reloads, setReloads] = useState(0);
  const request = JSON.stringify([visit, reloads, root, path]);
  const [answer, setAnswer] = useState<{ request: string; listing: Listing }>();

  useEffect(() => {
    // Set when another folder is asked for, so that a slow answer to this
    // request is ignored.
    let outdated = false;
    const answered = (listing: Listing) => setAnswer({ request, listing });

    listFolder({ root, path }).then(
      ({ entries }) => {
        if (!outdated) answered({ status: 'ready', entries });
      },
      (cause: unknown) => {
        if (outdated) return;
        const status = cause instanceof ApiError ? cause.status : undefined;
        if (status === 401) sessionEnded();
        else answered({ status: status === 404 ? 'notFound' : 'failed' });
      },
    );
    return () => {
      outdated = true;
    };
  }, [request, root, path, sessionEnded]);

  // An answer is only shown for the request it belongs to. So one folder's files
  // never appear under another folder's name.
  const listing: Listing =
    answer?.request === request ? answer.listing : { status: 'loading' };

  return { listing, request, reload: () => setReloads((n) => n + 1) };
}
