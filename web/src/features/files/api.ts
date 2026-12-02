import type {
  FileLink,
  FileLinkRequest,
  FolderListing,
  ListFolderRequest,
} from '@family-hub/shared';
import { noticeDataDiskTrouble } from '../../app/dataDisk';
import { ApiError, call } from '../../app/http';

/** Every file request needs the data disk. */
async function callFiles(path: string, body: object): Promise<Response> {
  const response = await call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  noticeDataDiskTrouble(response);
  if (!response.ok) throw new ApiError(response);
  return response;
}

export async function listFolder(
  folder: ListFolderRequest,
): Promise<FolderListing> {
  // The folder goes in the body, so its path isn't part of any URL.
  const response = await callFiles('/api/files/list', folder);
  return (await response.json()) as FolderListing;
}

/** Asks where a file can be fetched from. The URL doesn't show its path. */
export async function getFileLink(file: FileLinkRequest): Promise<FileLink> {
  const response = await callFiles('/api/files/link', file);
  return (await response.json()) as FileLink;
}
