// How a viewer gets a file's address, and finds out why a file didn't load. How
// the viewers look is in the other files of this folder.
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../../app/http';
import { useAuth } from '../../identity/useAuth';
import { getFileLink } from '../api';
import type { Folder } from '../useFolder';

export type FileProblem =
  /** It isn't there: renamed or deleted over Samba, for instance. */
  | 'gone'
  /** The server has it, but the browser couldn't show it. */
  | 'unshowable'
  /** No answer, or a server error. */
  | 'failed';

export type LinkAnswer = { url: string } | { problem: FileProblem };

/**
 * Returns a function that asks for the address of a file in the folder. It
 * answers undefined if the session has ended: the login page takes over then.
 */
export function useAskForLink({ root, path }: Folder) {
  const { sessionEnded } = useAuth();

  return useCallback(
    async (name: string): Promise<LinkAnswer | undefined> => {
      try {
        const file = path === '' ? name : `${path}/${name}`;
        return { url: (await getFileLink({ root, path: file })).url };
      } catch (cause) {
        const status = cause instanceof ApiError ? cause.status : undefined;
        if (status !== 401) {
          return { problem: status === 404 ? 'gone' : 'failed' };
        }
        sessionEnded();
        return undefined;
      }
    },
    [root, path, sessionEnded],
  );
}

/**
 * Why a file that has an address didn't load. A player or picture only says that
 * it failed, so the address is asked for again. If that works, the file is there
 * and the trouble is in showing it.
 */
export function whyItFailed(answer: LinkAnswer): FileProblem {
  return 'problem' in answer ? answer.problem : 'unshowable';
}

export type FileState =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'problem'; problem: FileProblem };

/** One file's address. `loadFailed` is for when what shows it gives up. */
export function useFileLink(folder: Folder, name: string) {
  const ask = useAskForLink(folder);
  const [state, setState] = useState<FileState>({ status: 'loading' });

  useEffect(() => {
    let outdated = false;
    void ask(name).then((answer) => {
      if (outdated || !answer) return;
      setState(
        'url' in answer
          ? { status: 'ready', url: answer.url }
          : { status: 'problem', problem: answer.problem },
      );
    });
    return () => {
      outdated = true;
    };
  }, [ask, name]);

  const loadFailed = useCallback(async () => {
    const answer = await ask(name);
    if (answer) {
      setState({ status: 'problem', problem: whyItFailed(answer) });
    }
  }, [ask, name]);

  // A viewer is made anew for each file, so the state is always this file's.
  return { state, loadFailed: () => void loadFailed() };
}
