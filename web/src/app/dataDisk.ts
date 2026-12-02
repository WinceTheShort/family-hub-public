// Asking the server about the disk with the family's files.
import type { DataDiskStatus } from '@family-hub/shared';
import { ApiError, call } from './http';

export async function getDataDiskStatus(): Promise<DataDiskStatus> {
  const response = await call('/api/data-disk');
  if (!response.ok) throw new ApiError(response);
  return (await response.json()) as DataDiskStatus;
}

const listeners = new Set<() => void>();

/** Calls `listener` when the disk may have gone. Returns how to stop. */
export function onDataDiskTrouble(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * For the answer to a request that needs the disk. A `503` may mean it's gone,
 * so the listeners are told to find out. Not for `getDataDiskStatus` itself,
 * which would then keep asking.
 */
export function noticeDataDiskTrouble(response: Response): void {
  if (response.status === 503) listeners.forEach((listener) => listener());
}
