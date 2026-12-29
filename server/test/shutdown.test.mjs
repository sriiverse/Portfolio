import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadRuntimeConfig } from '../config.js';
import { createShutdownController } from '../shutdown.js';
import { openOperatedStore } from './operatedStore.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

test('shutdown timeout defaults past the chat timeout and stays explicit', () => {
  const config = loadRuntimeConfig({ NODE_ENV: 'development' });
  assert.equal(config.requestTimeoutMs, 12_000);
  assert.equal(config.shutdownTimeoutMs, 17_000);
  const configured = loadRuntimeConfig({
    NODE_ENV: 'production',
    STORAGE: 'sqlite',
    DATA_DIR: '/var/data',
    HOST: '0.0.0.0',
    STORAGE_VERIFY: 'render-disk',
    PORT: '10000',
    SHUTDOWN_TIMEOUT_MS: '20000',
  });
  assert.equal(configured.port, 10000);
  assert.equal(configured.host, '0.0.0.0');
  assert.equal(configured.storageVerify, 'render-disk');
  assert.equal(configured.shutdownTimeoutMs, 20_000);
  assert.throws(
    () => loadRuntimeConfig({ NODE_ENV: 'development', SHUTDOWN_TIMEOUT_MS: '0' }),
    /SHUTDOWN_TIMEOUT_MS/,
  );
});

test('shutdown finishes the current request, closes once, and ignores a second signal', async () => {
  const events = [];
  const server = http.createServer((req, res) => {
    setTimeout(() => {
      events.push('response');
      res.writeHead(200, { connection: 'close' });
      res.end('done');
    }, 80);
  });
  await listen(server);
  const controller = createShutdownController({
    server,
    timeoutMs: 2_000,
    closeResources() { events.push('close'); },
    exit(code) { events.push(`exit:${code}`); },
    log() {},
  });
  const pending = textRequest(server);
  await delay(20);
  controller.shutdown('SIGTERM');
  controller.shutdown('SIGINT');
  assert.equal(await pending, 'done');
  await waitFor(() => events.includes('exit:0'));
  assert.deepEqual(events, ['response', 'close', 'exit:0']);
});

test('shutdown stops accepting and still closes the database when a request never finishes', async () => {
  const events = [];
  let received = false;
  const server = http.createServer(() => {
    received = true;
  });
  await listen(server);
  const controller = createShutdownController({
    server,
    timeoutMs: 80,
    closeResources() { events.push('close'); },
    exit(code) { events.push(`exit:${code}`); },
    log() {},
  });
  const pending = textRequest(server).then(
    () => 'completed',
    () => 'closed',
  );
  await waitFor(() => received);
  controller.shutdown('SIGTERM');
  await waitFor(() => events.includes('exit:1'));
  assert.equal(events.filter((event) => event === 'close').length, 1);
  assert.equal(events.at(-1), 'exit:1');
  assert.equal(server.listening, false);
  assert.equal(await pending, 'closed');
});

test('a running process checkpoints SQLite on SIGTERM and SIGINT', async () => {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const root = mkdtempSync(path.join(tmpdir(), 'brain-stop-'));
    const dataDir = path.join(root, 'data');
    const store = openOperatedStore(dataDir);
    const deviceId = '11111111-1111-4111-8111-111111111111';
    const sessionId = '22222222-2222-4222-8222-222222222222';
    store.saveSession(deviceId, sessionId, { lastProject: 'queryforge', note: 'SECRET_SESSION_NOTE' });
    store.close();
    const port = 23000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, ['server/index.js'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        STORAGE: 'sqlite',
        DATA_DIR: dataDir,
        HOST: '127.0.0.1',
        PORT: String(port),
        BOOTSTRAP_PAIR_CODE: '',
        SHUTDOWN_TIMEOUT_MS: '',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    try {
      await waitFor(() => stderr.includes('"event":"listening"'));
      const health = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(health.status, 200);
      child.kill(signal);
      const code = await exitCode(child, 5_000);
      assert.equal(code, 0);
      assert.match(stderr, new RegExp(`"event":"shutdown","signal":"${signal}"`));
      assert.equal(stderr.includes('SECRET_SESSION_NOTE'), false);
      rmSync(path.join(dataDir, 'brain.sqlite-wal'), { force: true });
      rmSync(path.join(dataDir, 'brain.sqlite-shm'), { force: true });
      const restored = openOperatedStore(dataDir);
      assert.equal(restored.getSession(deviceId, sessionId).lastProject, 'queryforge');
      restored.close();
    } finally {
      if (child.exitCode == null) child.kill('SIGKILL');
      rmSync(root, { recursive: true, force: true });
    }
  }
});

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
}

function textRequest(server) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/',
      headers: { connection: 'close' },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.end();
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > 4_000) throw new Error('timed out');
    await delay(10);
  }
}

function exitCode(child, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('process did not exit')), ms);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}
