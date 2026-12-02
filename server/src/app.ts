import type { DatabaseSync } from 'node:sqlite';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import {
  TypeBoxValidatorCompiler,
  type TypeBoxTypeProvider,
} from '@fastify/type-provider-typebox';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { fileRoutes } from './modules/files/routes.js';
import { healthRoutes } from './modules/health/routes.js';
import { identityRoutes } from './modules/identity/routes.js';
import { requireSessions } from './modules/identity/session-guard.js';
import { thumbnailRoutes } from './modules/media/routes.js';
import { handleError } from './platform/error-handler.js';
import {
  createDataDisk,
  dataDiskRoutes,
  requireDataDisk,
} from './platform/data-disk.js';
import { checkOrigin } from './platform/origin-check.js';
import { readWebBuild, webAppRoutes } from './platform/web-app.js';

export interface AppDependencies {
  db: DatabaseSync;
  /** The family's files. A real path, as `loadConfig` returns it. */
  dataDir: string;
  /** The app's own storage, never inside `dataDir`. Thumbnails go here. */
  appDir: string;
  /** The built web app, as `loadConfig` returns it. Without it, API only. */
  webDir?: string;
  /** What shows that the data disk is there, as `loadConfig` returns it. */
  dataMarker?: string;
}

export function buildApp(
  { db, dataDir, appDir, webDir, dataMarker }: AppDependencies,
  options: FastifyServerOptions = {},
) {
  // Read here, not in the plugin, so that a bad folder stops the startup at
  // once.
  const webFiles = webDir === undefined ? undefined : readWebBuild(webDir);

  const app = Fastify(options)
    .setValidatorCompiler(TypeBoxValidatorCompiler)
    .withTypeProvider<TypeBoxTypeProvider>();

  app.addHook('onClose', async () => db.close());
  // Set before the plugins, so that all of their routes use it.
  app.setErrorHandler(handleError);
  // Added to the app itself, so it covers every route, including later ones.
  app.addHook('onRequest', checkOrigin);
  // Plugins come before the routes that use them.
  app.register(fastifyCookie);
  // Every route needs a session unless it's declared public. This has to stay
  // below the cookie plugin: hooks run in the order they were added.
  requireSessions(app, db);
  // Limits nothing by itself: the login route says what it counts.
  app.register(fastifyRateLimit, { global: false });
  app.register(healthRoutes);
  app.register(identityRoutes, { db });
  const disk = createDataDisk(dataDir, dataMarker);
  // So that the log says at once if the app starts without the disk.
  app.addHook('onReady', async () => void (await disk.isAvailable(app.log)));
  app.register(dataDiskRoutes, { disk });
  // Everything that reads the family's files goes in here, to be turned off
  // while their disk is missing.
  app.register(async (needsDisk) => {
    requireDataDisk(needsDisk, disk);
    needsDisk.register(fileRoutes, { dataDir, db });
    needsDisk.register(thumbnailRoutes, { dataDir, appDir, db });
  });
  if (webFiles) app.register(webAppRoutes, { files: webFiles });

  return app;
}
