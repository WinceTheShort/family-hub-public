import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { openDatabase } from './platform/db.js';

describe('app', () => {
  it.each(['true', 'my-proxy', '10.0.0.0/99'])(
    "doesn't start with the trusted proxy %j",
    (trustProxy) => {
      const db = openDatabase(':memory:');

      expect(() =>
        buildApp({ db, dataDir: '/unused', appDir: '/unused' }, { trustProxy }),
      ).toThrow('invalid');
      db.close();
    },
  );

  it('answers the health check', async () => {
    const app = buildApp({
      db: openDatabase(':memory:'),
      dataDir: '/unused',
      appDir: '/unused',
    });

    const response = await app.inject('/api/health');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});
