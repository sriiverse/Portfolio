import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { loadRuntimeConfig } from '../config.js';
import { verifyRenderDiskMount } from '../storageVerify.js';
import { openOperatedStore } from './operatedStore.mjs';

const sentinel = 'SQL_PATH_SHOULD_NOT_LEAK_/var/secret-data';

function mountsFor(dir) {
  return `overlay / overlay rw 0 0\n/dev/render-disk ${dir} ext4 rw,relatime 0 0\n`;
}

function writableDirectoryIsNotEnough(dir) {
  writeFileSync(path.join(dir, 'marker.txt'), 'present');
}

test('production storage verification is required and cannot be skipped', () => {
  assert.throws(
    () => loadRuntimeConfig({
      NODE_ENV: 'production',
      STORAGE: 'sqlite',
      DATA_DIR: '/var/data',
      HOST: '0.0.0.0',
    }),
    /STORAGE_VERIFY=render-disk/,
  );
  for (const mode of ['', 'skip', 'true', 'memory', 'disk']) {
    assert.throws(
      () => loadRuntimeConfig({
        NODE_ENV: 'production',
        STORAGE: 'sqlite',
        DATA_DIR: '/var/data',
        HOST: '0.0.0.0',
        STORAGE_VERIFY: mode,
      }),
      /STORAGE_VERIFY/,
      mode || 'empty',
    );
  }
  assert.throws(
    () => loadRuntimeConfig({ NODE_ENV: 'development', STORAGE_VERIFY: 'skip' }),
    /must be render-disk/,
  );
  const configured = loadRuntimeConfig({
    NODE_ENV: 'production',
    STORAGE: 'sqlite',
    DATA_DIR: '/var/data',
    HOST: '0.0.0.0',
    STORAGE_VERIFY: 'render-disk',
  });
  assert.equal(configured.storageVerify, 'render-disk');
  assert.equal(configured.storage.dataDir, '/var/data');
});

test('only a dedicated mount point satisfies render-disk verification', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-mount-'));
  const other = mkdtempSync(path.join(tmpdir(), 'brain-plain-'));
  try {
    writableDirectoryIsNotEnough(other);
    assert.throws(
      () => verifyRenderDiskMount(other, () => 'overlay / overlay rw 0 0\n'),
      /ordinary directory is not persistent storage/,
    );
    assert.throws(
      () => verifyRenderDiskMount(other, () => { throw new Error(`${sentinel} SQLITE_CANTOPEN`); }),
      /could not read the mount table/,
    );
    assert.throws(
      () => verifyRenderDiskMount('/', () => 'overlay / overlay rw 0 0\n'),
      /container root/,
    );
    verifyRenderDiskMount(dir, () => mountsFor(dir));
    verifyRenderDiskMount(`${dir}/`, () => mountsFor(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test('verified storage still round-trips a session through SQLite', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-persist-'));
  try {
    verifyRenderDiskMount(dir, () => mountsFor(dir));
    const store = openOperatedStore(dir);
    assert.equal(store.probe(), true);
    store.saveSession('device-a', '11111111-1111-4111-8111-111111111111', {
      turns: [{ role: 'user', text: 'Tell me about QueryForgeAI', ts: 1, entities: {} }],
      lastProject: 'queryforge',
    });
    store.close();
    const restored = openOperatedStore(dir);
    assert.equal(restored.probe(), true);
    assert.equal(
      restored.getSession('device-a', '11111111-1111-4111-8111-111111111111').lastProject,
      'queryforge',
    );
    restored.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readiness reports SQLite health without paths or engine errors', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-ready-'));
  const store = openOperatedStore(dir);
  const server = http.createServer(createApp({
    store,
    generate() {
      return { text: 'ok', session: { marker: true } };
    },
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const ready = await getJson(server, '/ready');
    assert.equal(ready.status, 200);
    assert.deepEqual(ready.json, { ready: true, engine: 'available', database: 'available' });
    assert.equal(ready.raw.includes(dir), false);
    const health = await getJson(server, '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { status: 'ok', engine: 'available' });

    store.close();
    const down = await getJson(server, '/ready');
    assert.equal(down.status, 503);
    assert.deepEqual(down.json, { ready: false, engine: 'available', database: 'unavailable' });
    assert.equal(down.raw.includes(dir), false);
    assert.equal(down.raw.includes('SQLITE'), false);
    assert.equal(down.raw.includes(sentinel), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

function getJson(server, requestPath) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: requestPath }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, raw, json: JSON.parse(raw) });
      });
    });
    req.on('error', reject);
    req.end();
  });
}
