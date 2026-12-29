import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../app.js';
import { sha256 } from '../cryptoSecrets.js';
import { createMemoryStore } from '../store/memory.js';
import { openOperatedStore } from './operatedStore.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const secretNote = 'SECRET_SESSION_NOTE';
const session = '44444444-4444-4444-8444-444444444444';

test('device administration stays off the public API', async () => {
  const store = createMemoryStore();
  const paired = pair(store);
  store.saveSession(paired.deviceId, session, { lastProject: 'queryforge', note: secretNote });
  const server = http.createServer(createApp({
    store,
    generate() {
      return { text: 'ok', session: { marker: true } };
    },
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const pathName of ['/api/devices', '/api/devices/revoke', '/api/devices/rotate']) {
      const hidden = await request(server, 'POST', pathName, {
        authorization: `Bearer ${paired.deviceToken}`,
      });
      assert.equal(hidden.status, 404);
      assert.deepEqual(hidden.json, { error: 'not_found' });
      assert.equal(hidden.raw.includes(paired.deviceToken), false);
      assert.equal(hidden.raw.includes(secretNote), false);
    }
    const chat = await request(server, 'POST', '/api/assistant/chat', {
      authorization: `Bearer ${paired.deviceToken}`,
      'content-type': 'application/json',
    }, JSON.stringify({ message: 'hello', sessionId: session }));
    assert.equal(chat.status, 200);
    assert.equal(chat.json.sessionId, session);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('rotation replaces the bearer token and keeps the device session', () => {
  const dirs = makeData();
  const store = openOperatedStore(dirs.dataDir);
  try {
    const paired = pair(store);
    store.saveSession(paired.deviceId, session, { lastProject: 'queryforge', note: secretNote });
    const created = store.listDevices()[0].createdAt;
    store.close();
    const raw = new DatabaseSync(path.join(dirs.dataDir, 'brain.sqlite'));
    raw.prepare('UPDATE devices SET created_at = 1 WHERE device_id = ?').run(paired.deviceId);
    raw.close();
    const aged = openOperatedStore(dirs.dataDir);
    assert.equal(aged.findDeviceByTokenHash(sha256(paired.deviceToken)).deviceId, paired.deviceId);
    assert.equal(aged.listDevices()[0].createdAt, 1);
    assert.notEqual(created, 1);

    const rotated = aged.rotateDevice(paired.deviceId);
    assert.ok(rotated);
    assert.notEqual(rotated.deviceToken, paired.deviceToken);
    assert.equal(aged.findDeviceByTokenHash(sha256(paired.deviceToken)), null);
    assert.equal(aged.findDeviceByTokenHash(sha256(rotated.deviceToken)).deviceId, paired.deviceId);
    assert.equal(aged.getSession(paired.deviceId, session).lastProject, 'queryforge');
    assert.equal(aged.revokeDevice(paired.deviceId), true);
    assert.equal(aged.rotateDevice(paired.deviceId), null);
    assert.equal(aged.findDeviceByTokenHash(sha256(rotated.deviceToken)), null);
    const listed = aged.listDevices()[0];
    assert.equal(listed.deviceId, paired.deviceId);
    assert.equal(listed.sessionCount, 1);
    assert.equal(listed.revokedAt == null, false);
    assert.equal(JSON.stringify(listed).includes(rotated.deviceToken), false);
    assert.equal(JSON.stringify(listed).includes(sha256(rotated.deviceToken)), false);
    aged.close();
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test('operator list and rotate commands do not print tokens or session text', () => {
  const dirs = makeData();
  const store = openOperatedStore(dirs.dataDir);
  const paired = pair(store);
  store.saveSession(paired.deviceId, session, { lastProject: 'queryforge', note: secretNote });
  store.close();
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    STORAGE: 'sqlite',
    DATA_DIR: dirs.dataDir,
    BOOTSTRAP_PAIR_CODE: '',
  };
  try {
    const listed = spawnSync(process.execPath, ['server/scripts/list-devices.mjs'], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    });
    assert.equal(listed.status, 0, listed.stderr);
    const rows = JSON.parse(listed.stdout);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].deviceId, paired.deviceId);
    assert.equal(rows[0].sessionCount, 1);
    assert.equal(Object.hasOwn(rows[0], 'token'), false);
    assert.equal(Object.hasOwn(rows[0], 'tokenHash'), false);
    const listText = `${listed.stdout}${listed.stderr}`;
    assert.equal(listText.includes(paired.deviceToken), false);
    assert.equal(listText.includes(sha256(paired.deviceToken)), false);
    assert.equal(listText.includes(secretNote), false);

    const rotated = spawnSync(process.execPath, ['server/scripts/rotate-device.mjs', paired.deviceId], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    });
    assert.equal(rotated.status, 0, rotated.stderr);
    const newToken = rotated.stdout.trim();
    assert.match(newToken, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(rotated.stderr.includes(newToken), false);
    assert.equal(rotated.stderr.includes(secretNote), false);
    assert.equal(rotated.stderr.includes(paired.deviceToken), false);

    const check = openOperatedStore(dirs.dataDir);
    assert.equal(check.findDeviceByTokenHash(sha256(paired.deviceToken)), null);
    assert.equal(check.findDeviceByTokenHash(sha256(newToken)).deviceId, paired.deviceId);
    assert.equal(check.getSession(paired.deviceId, session).note, secretNote);
    check.close();

    const revoked = spawnSync(process.execPath, ['server/scripts/revoke-device.mjs', paired.deviceId], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    });
    assert.equal(revoked.status, 0, revoked.stderr);
    const again = spawnSync(process.execPath, ['server/scripts/rotate-device.mjs', paired.deviceId], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    });
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /not rotated/);
    assert.equal(again.stdout.includes(newToken), false);
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

function makeData() {
  const root = mkdtempSync(path.join(tmpdir(), 'brain-admin-'));
  const dataDir = path.join(root, 'data');
  mkdirSync(dataDir);
  return { root, dataDir };
}

function pair(store) {
  const codeHash = sha256('pairing-code-placeholder-not-a-real-secret-value');
  store.insertPairCode({ codeHash, expiresAt: Date.now() + 60_000 });
  return store.consumePairCode(codeHash, Date.now());
}

function request(server, method, pathName, headers, body) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path: pathName, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, raw, json: JSON.parse(raw) });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
