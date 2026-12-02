import type { DatabaseSync } from 'node:sqlite';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { inlineType } from '../files/file-types.js';
import { findLink } from '../files/links.js';
import { PathError, type PathProblem } from '../files/resolve-path.js';
import {
  ALWAYS,
  fileVersion,
  IMAGE_RULES,
  openFile,
} from '../files/send-file.js';
import { currentUser } from '../identity/session-guard.js';
import { SETTINGS_VERSION } from './make-thumbnail.js';
import { createThumbnails, type ThumbnailResult } from './thumbnails.js';

type Problem =
  | PathProblem
  | 'unknown-link'
  | 'no-thumbnail'
  | Extract<ThumbnailResult, { problem: string }>['problem'];

/** The one answer when there's no thumbnail to be had. */
function notFound(
  request: FastifyRequest,
  reply: FastifyReply,
  problem: Problem,
) {
  request.log.info({ problem }, 'No thumbnail');
  // Not kept: it may well work next time.
  return reply
    .code(404)
    .header('cache-control', 'no-store')
    .send({ message: 'Not found' });
}

export const thumbnailRoutes: FastifyPluginAsyncTypebox<{
  dataDir: string;
  appDir: string;
  db: DatabaseSync;
}> = async (app, { dataDir, appDir, db }) => {
  const thumbnails = createThumbnails({ dataDir, appDir, log: app.log });

  // The ID is the same as in the file's own link.
  app.get<{ Params: { id: string } }>(
    '/api/thumbnails/:id',
    { exposeHeadRoute: false },
    async (request, reply) => {
      // Listened for from the start, so that leaving early isn't missed.
      const left = new AbortController();
      reply.raw.once('close', () => left.abort());

      const user = currentUser(request);
      const address = findLink(db, user.id, request.params.id);
      if (!address) return notFound(request, reply, 'unknown-link');
      const open = () => openFile(dataDir, user, address);

      try {
        // EVERY REQUEST IS CHECKED, by opening the file, before a saved
        // thumbnail is even looked for. That includes the browser only asking
        // whether its own copy is still good.
        const file = await open();
        await file.handle.close();
        if (!inlineType(file.name)?.thumbnail) {
          return notFound(request, reply, 'no-thumbnail');
        }

        const version = fileVersion(file.stats);
        const tag = `"${SETTINGS_VERSION}-${version}"`;
        const headers = {
          ...ALWAYS,
          // The browser may keep a copy, but has to ask here before every use.
          'cache-control': 'private, no-cache',
          etag: tag,
        };
        if (matches(request.headers['if-none-match'], tag)) {
          return reply.code(304).headers(headers).send();
        }

        const result = await thumbnails.get(
          { absolutePath: file.absolutePath, version },
          open,
          left.signal,
        );
        if ('problem' in result) {
          return notFound(request, reply, result.problem);
        }
        return reply
          .headers(headers)
          .header('content-type', 'image/webp')
          .header('content-security-policy', IMAGE_RULES)
          .send(result.data);
      } catch (error) {
        if (!(error instanceof PathError)) throw error;
        return notFound(request, reply, error.problem);
      }
    },
  );
};

/** Whether `If-None-Match` names this version: the browser has it already. */
function matches(header: string | undefined, tag: string): boolean {
  return (
    header?.split(',').some((one) => one.trim().replace(/^W\//, '') === tag) ??
    false
  );
}
