// Notices when the disk with the family's files isn't mounted.
//
// Without the disk, `DATA_DIR` is still there: it's the empty folder that the
// disk is normally mounted on. So the app looks for a marker, an empty file
// that's only on the disk itself.
//
// This says whether the disk is mounted, not whether it's healthy. A failing
// disk can stay mounted, and the check may still pass.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { DataDiskStatus } from '@family-hub/shared';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from 'fastify';

export type DataDisk = ReturnType<typeof createDataDisk>;

/** Without a `marker` there's no check, and the disk counts as available. */
export function createDataDisk(dataDir: string, marker: string | undefined) {
  // What was last logged, so that each change is only logged once.
  let wasAvailable = true;

  return {
    /** Looks again every time, so it also notices the marker coming back. */
    async isAvailable(log: FastifyBaseLogger): Promise<boolean> {
      if (marker === undefined) return true;

      let problem: string | undefined;
      try {
        const stats = await lstat(join(dataDir, marker));
        if (!stats.isFile()) problem = 'not a file';
      } catch (error) {
        // Anything that stops the check counts too, such as a read error.
        problem = (error as NodeJS.ErrnoException).code ?? 'unknown error';
      }

      const available = problem === undefined;
      if (available !== wasAvailable) {
        wasAvailable = available;
        if (available) log.info('The data disk is available again');
        else log.warn({ problem, marker }, 'The data disk is not available');
      }
      return available;
    },
  };
}

/**
 * Answers `503` to every request for these routes while the disk is missing.
 * Whatever reads the family's files belongs behind it.
 */
export function requireDataDisk(app: FastifyInstance, disk: DataDisk): void {
  // An `onRequest` hook added here runs after the app's own, such as the session
  // check. So someone who isn't logged in learns nothing about the disk.
  app.addHook(
    'onRequest',
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (await disk.isAvailable(request.log)) return;
      return reply
        .code(503)
        .header('cache-control', 'no-store')
        .send({ message: 'The data disk is not available' });
    },
  );
}

/** For the web app, to know when to show its warning. Needs a session. */
export const dataDiskRoutes: FastifyPluginAsyncTypebox<{
  disk: DataDisk;
}> = async (app, { disk }) => {
  app.get(
    '/api/data-disk',
    { schema: { response: { 200: DataDiskStatus } } },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      return { available: await disk.isAvailable(request.log) };
    },
  );
};
