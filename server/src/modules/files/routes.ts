import type { DatabaseSync } from 'node:sqlite';
import {
  ErrorResponse,
  FileLink,
  FileLinkRequest,
  FolderListing,
  ListFolderRequest,
  type FolderEntry,
} from '@family-hub/shared';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { currentUser } from '../identity/session-guard.js';
import { findLink, linkFor, linksFor } from './links.js';
import { listFolder } from './list-folder.js';
import { PathError, resolvePath, type PathProblem } from './resolve-path.js';
import { openFile, sendFile } from './send-file.js';

// Room for the longest path, even with every character escaped.
const BODY_LIMIT = 32 * 1024;

/**
 * The one answer for everything that can't be had, so that it says nothing
 * about what's on disk.
 */
function notFound(
  request: FastifyRequest,
  reply: FastifyReply,
  problem: PathProblem | 'unknown-link',
) {
  // The reason, but not the path.
  request.log.info({ problem }, 'Refused a path');
  return reply.code(404).send({ message: 'Not found' });
}

export const fileRoutes: FastifyPluginAsyncTypebox<{
  dataDir: string;
  db: DatabaseSync;
}> = async (app, { dataDir, db }) => {
  // Applies only to the routes in this plugin.
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
  });

  /** Tells where each picture's thumbnail is (see the `media` module). */
  function addThumbnails(
    userId: number,
    { root, path }: ListFolderRequest,
    entries: FolderEntry[],
    versions: Map<string, string>,
  ) {
    const pictures = entries.filter((entry) => versions.has(entry.name));
    const ids = linksFor(
      db,
      userId,
      root,
      pictures.map(({ name }) => (path === '' ? name : `${path}/${name}`)),
    );
    pictures.forEach((entry, index) => {
      // The version isn't read by the server. It gives a changed file a new
      // address, so the browser doesn't keep showing the old picture.
      const version = versions.get(entry.name);
      entry.thumbnail = `/api/thumbnails/${ids[index]}?v=${version}`;
    });
  }

  // A `POST`, although it changes nothing: the path travels in the body, which
  // keeps it out of the request logs. Those record every URL.
  app.post(
    '/api/files/list',
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        body: ListFolderRequest,
        // Only the fields named here are ever sent.
        response: { 200: FolderListing, 404: ErrorResponse },
      },
    },
    async (request, reply) => {
      try {
        const user = currentUser(request);
        const { entries, thumbnailVersions, unreadableNames } =
          await listFolder(dataDir, user, request.body);
        if (unreadableNames) {
          request.log.warn(
            { unreadableNames },
            "Left out names that aren't valid UTF-8",
          );
        }
        addThumbnails(user.id, request.body, entries, thumbnailVersions);
        return { entries };
      } catch (error) {
        if (!(error instanceof PathError)) throw error;
        return notFound(request, reply, error.problem);
      }
    },
  );

  app.post(
    '/api/files/link',
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        body: FileLinkRequest,
        response: { 200: FileLink, 404: ErrorResponse },
      },
    },
    async (request, reply) => {
      const user = currentUser(request);
      try {
        // Only a file that can be had right now gets an ID.
        const file = await resolvePath(dataDir, user, 'read', request.body);
        if (file.kind !== 'file') throw new PathError('not-file');
      } catch (error) {
        if (!(error instanceof PathError)) throw error;
        return notFound(request, reply, error.problem);
      }
      const id = linkFor(db, user.id, request.body);
      return { url: `/api/files/content/${id}` };
    },
  );

  async function sendContent(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ) {
    const user = currentUser(request);
    const address = findLink(db, user.id, request.params.id);
    if (!address) return notFound(request, reply, 'unknown-link');

    let file;
    try {
      // Everything is checked again: the link only says which file is meant.
      file = await openFile(dataDir, user, address);
    } catch (error) {
      if (!(error instanceof PathError)) throw error;
      return notFound(request, reply, error.problem);
    }
    // `?download` asks for a download, whatever its value. It can only make the
    // answer stricter.
    const download = Object.hasOwn(request.query as object, 'download');
    return sendFile(request, reply, file, { download });
  }

  const content = '/api/files/content/:id';
  // `HEAD` has a route of its own. The one Fastify would add by itself reads
  // the whole file, only to throw it away.
  app.get(content, { exposeHeadRoute: false }, sendContent);
  app.head(content, sendContent);
};
