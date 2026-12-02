import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  let root: string;
  let dataDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'family-hub-'));
    dataDir = join(root, 'data');
    mkdirSync(dataDir);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const load = (env: NodeJS.ProcessEnv = {}) =>
    loadConfig({ DATA_DIR: dataDir, APP_DIR: join(root, 'app'), ...env });

  it('applies defaults and creates the app folder', () => {
    const config = load();

    expect(config).toMatchObject({ host: '127.0.0.1', port: 3000 });
    expect(existsSync(config.appDir)).toBe(true);
  });

  it.each([undefined, '', '  '])('trusts no proxy for %j', (value) => {
    expect(load({ TRUST_PROXY: value }).trustProxy).toBeUndefined();
  });

  it('reads the trusted proxy addresses', () => {
    const config = load({ TRUST_PROXY: ' 127.0.0.1, 172.18.0.0/16 ' });

    expect(config.trustProxy).toBe('127.0.0.1, 172.18.0.0/16');
  });

  it.each(['DATA_DIR', 'APP_DIR'])('requires %s', (name) => {
    expect(() => load({ [name]: '' })).toThrow(`${name} is not set`);
  });

  it('rejects a missing data folder', () => {
    expect(() => load({ DATA_DIR: join(root, 'missing') })).toThrow('DATA_DIR');
  });

  it.each(['', 'app', '..app'])(
    'rejects an app folder at data/%s without creating it',
    (name) => {
      const appDir = join(dataDir, name);

      expect(() => load({ APP_DIR: appDir })).toThrow('inside DATA_DIR');
      if (name) expect(existsSync(appDir)).toBe(false);
    },
  );

  it('rejects an app folder that is a symlink into the data folder', () => {
    const link = join(root, 'link');
    symlinkSync(dataDir, link);

    expect(() => load({ APP_DIR: link })).toThrow('inside DATA_DIR');
  });

  it.each([undefined, ''])(
    'checks for no marker for DATA_MARKER %j',
    (value) => {
      expect(load({ DATA_MARKER: value }).dataMarker).toBeUndefined();
    },
  );

  // It isn't there, as when the app starts without the disk.
  it('accepts the name of a marker that is missing', () => {
    const config = load({ DATA_MARKER: '.family-hub-disk' });

    expect(config.dataMarker).toBe('.family-hub-disk');
  });

  it.each(['.', '..', '../marker', '/etc/hostname', 'shared/marker'])(
    'rejects DATA_MARKER %j',
    (value) => {
      expect(() => load({ DATA_MARKER: value })).toThrow('DATA_MARKER');
    },
  );

  it.each([undefined, ''])('serves no web app for WEB_DIR %j', (value) => {
    expect(load({ WEB_DIR: value }).webDir).toBeUndefined();
  });

  it('returns the real path of the web folder', () => {
    const web = join(root, 'web');
    mkdirSync(web);
    const link = join(root, 'link');
    symlinkSync(web, link);

    expect(load({ WEB_DIR: link }).webDir).toBe(realpathSync(web));
  });

  it('accepts a web folder whose name only starts like the data folder', () => {
    mkdirSync(join(root, 'data-web'));

    expect(() => load({ WEB_DIR: join(root, 'data-web') })).not.toThrow();
  });

  it.each(['missing', 'a-file'])('rejects WEB_DIR %s', (name) => {
    writeFileSync(join(root, 'a-file'), '');

    expect(() => load({ WEB_DIR: join(root, name) })).toThrow(
      'WEB_DIR is not an existing folder',
    );
  });

  // Paths below the test's own folder; '' is that folder, which holds the rest.
  it.each(['data', 'data/web', 'app', 'app/web', ''])(
    'rejects a web folder at %j, which overlaps a private one',
    (path) => {
      mkdirSync(join(root, path), { recursive: true });

      expect(() => load({ WEB_DIR: join(root, path) })).toThrow('overlap');
    },
  );

  it.each(['data', 'app'])(
    'rejects a web folder that is a symlink into %s',
    (name) => {
      mkdirSync(join(root, name), { recursive: true });
      const link = join(root, 'link');
      symlinkSync(join(root, name), link);

      expect(() => load({ WEB_DIR: link })).toThrow('overlap');
    },
  );

  it.each(['0', '65536', '3000.5', 'abc'])('rejects port %s', (port) => {
    expect(() => load({ PORT: port })).toThrow('PORT');
  });
});
