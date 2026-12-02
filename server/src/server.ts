import { buildApp } from './app.js';
import { loadConfig } from './platform/config.js';
import { databasePath, openDatabase } from './platform/db.js';
import { stopApp } from './platform/stop-app.js';

const config = loadConfig(process.env);
const db = openDatabase(databasePath(config.appDir));
const app = buildApp(
  {
    db,
    dataDir: config.dataDir,
    appDir: config.appDir,
    webDir: config.webDir,
    dataMarker: config.dataMarker,
  },
  { logger: true, trustProxy: config.trustProxy },
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void stopApp(app));
}

app.log.info(
  { dataDir: config.dataDir, appDir: config.appDir, webDir: config.webDir },
  'Storage folders',
);

app.listen({ port: config.port, host: config.host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
