import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadRuntimeConfig } from '../config.js';
import { listen } from '../listen.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

function baseEnv(overrides) {
  return {
    ...process.env,
    BOOTSTRAP_PAIR_CODE: '',
    CORS_ORIGINS: '',
    ...overrides,
  };
}

test('local development defaults to loopback and production requires a host', () => {
  assert.equal(loadRuntimeConfig({ NODE_ENV: 'development' }).host, '127.0.0.1');
  assert.equal(loadRuntimeConfig({ NODE_ENV: 'development', HOST: '' }).host, '127.0.0.1');
  assert.equal(
    loadRuntimeConfig({ NODE_ENV: 'development', HOST: '127.0.0.1' }).host,
    '127.0.0.1',
  );
  assert.equal(
    loadRuntimeConfig({ NODE_ENV: 'development', HOST: 'localhost' }).host,
    'localhost',
  );

  const production = loadRuntimeConfig({
    NODE_ENV: 'production',
    STORAGE: 'sqlite',
    DATA_DIR: '/var/data',
    HOST: '0.0.0.0',
    PORT: '8787',
    STORAGE_VERIFY: 'render-disk',
  });
  assert.equal(production.host, '0.0.0.0');
  assert.equal(production.port, 8787);
  assert.equal(production.storage.kind, 'sqlite');
  assert.equal(production.storage.dataDir, '/var/data');
  assert.equal(production.storageVerify, 'render-disk');

  assert.throws(
    () => loadRuntimeConfig({
      NODE_ENV: 'production',
      STORAGE: 'sqlite',
      DATA_DIR: '/var/data',
    }),
    /explicit HOST/,
  );
  assert.throws(
    () => loadRuntimeConfig({
      NODE_ENV: 'production',
      STORAGE: 'sqlite',
      DATA_DIR: '/var/data',
      HOST: '',
    }),
    /explicit HOST/,
  );
});

test('invalid host and port values are rejected before listen', () => {
  const hosts = ['*', 'http://127.0.0.1', '127.0.0.1:8787', ' 127.0.0.1', '127.0.0.1 ', '0.0.0.0/0'];
  for (const host of hosts) {
    assert.throws(
      () => loadRuntimeConfig({ NODE_ENV: 'development', HOST: host }),
      /HOST must be an IP address or hostname/,
      host,
    );
  }
  for (const port of ['0', '-1', '65536', '8787.5', 'nope']) {
    assert.throws(
      () => loadRuntimeConfig({ NODE_ENV: 'development', PORT: port }),
      /PORT must be an integer/,
      port,
    );
  }
});

test('the HTTP listener receives the configured host', async () => {
  const loopback = createServer((req, res) => res.end('ok'));
  const boundLoopback = await listen(loopback, { port: 0, host: '127.0.0.1' });
  assert.equal(boundLoopback.host, '127.0.0.1');
  assert.ok(boundLoopback.port > 0);
  await new Promise((resolve) => loopback.close(resolve));

  const wildcard = createServer((req, res) => res.end('ok'));
  const boundWildcard = await listen(wildcard, { port: 0, host: '0.0.0.0' });
  assert.equal(boundWildcard.host, '0.0.0.0');
  await new Promise((resolve) => wildcard.close(resolve));
});

test('a production process stays down until HOST is set', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-host-'));
  const result = spawnSync(process.execPath, ['server/index.js'], {
    cwd: repoRoot,
    env: baseEnv({
      NODE_ENV: 'production',
      STORAGE: 'sqlite',
      DATA_DIR: dir,
      HOST: '',
      PORT: '8787',
    }),
    encoding: 'utf8',
  });
  rmSync(dir, { recursive: true, force: true });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /explicit HOST/);
  assert.doesNotMatch(result.stderr, /"event":"listening"|SECRET|deviceToken/);
});

test('production refuses to listen when the data directory is not a mounted disk', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-host-'));
  const result = spawnSync(process.execPath, ['server/index.js'], {
    cwd: repoRoot,
    env: baseEnv({
      NODE_ENV: 'production',
      STORAGE: 'sqlite',
      DATA_DIR: dir,
      HOST: '127.0.0.1',
      PORT: '8787',
      STORAGE_VERIFY: 'render-disk',
    }),
    encoding: 'utf8',
  });
  rmSync(dir, { recursive: true, force: true });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Production storage verification/);
  assert.doesNotMatch(result.stderr, /"event":"listening"|SECRET|deviceToken/);
  assert.doesNotMatch(result.stderr, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
