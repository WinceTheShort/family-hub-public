// How downloading a file works. How the buttons and messages look is in
// FilesPage.tsx and FileList.tsx.
import { useRef, useState } from 'react';
import { ApiError } from '../../app/http';
import { useAuth } from '../identity/useAuth';
import { getFileLink } from './api';
import type { Folder } from './useFolder';

export type DownloadProblem =
  /** It isn't there: renamed or deleted over Samba, for instance. */
  'gone' | 'failed';

/** Downloads files from the folder that's open. */
export function useDownload({ root, path }: Folder) {
  const { sessionEnded } = useAuth();
  // The files whose link is being asked for. A ref, so that a second click is
  // already refused before anything is drawn again.
  const asking = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<DownloadProblem>();

  const pathOf = (name: string) => (path === '' ? name : `${path}/${name}`);
  // The same name can be in both roots.
  const keyOf = (name: string) => `${root}/${pathOf(name)}`;

  async function download(name: string) {
    const key = keyOf(name);
    if (asking.current.has(key)) return;
    asking.current.add(key);
    setBusy(new Set(asking.current));
    setProblem(undefined);

    try {
      const { url } = await getFileLink({ root, path: pathOf(name) });
      saveFile(url);
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : undefined;
      if (status === 401) sessionEnded();
      else setProblem(status === 404 ? 'gone' : 'failed');
    } finally {
      asking.current.delete(key);
      setBusy(new Set(asking.current));
    }
  }

  return {
    download,
    isDownloading: (name: string) => busy.has(keyOf(name)),
    problem,
    clearProblem: () => setProblem(undefined),
  };
}

/**
 * Has the browser download a file, without leaving the page. From here on, the
 * browser's own list of downloads shows how it goes.
 */
function saveFile(url: string) {
  const link = document.createElement('a');
  // Asks for a download, also for a file that the browser would show.
  link.href = `${url}?download`;
  // Even if something has gone wrong, this never replaces the app's page. The
  // server gives the file its name.
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
}
