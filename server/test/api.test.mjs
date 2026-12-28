import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { installBootstrapCode } from '../auth.js';
import { createApp } from '../app.js';
import { resolveStorageConfig } from '../config.js';
import { newSecret, sha256 } from '../cryptoSecrets.js';
import { nodeVersionOk } from '../nodeCompat.js';
import { isUnpredictableSessionId } from '../sessions.js';
import { createMemoryStore } from '../store/memory.js';
import { openOperatedStore } from './operatedStore.mjs';
import { validateSessionSnapshot } from '../validate.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function emptySession(overrides = {}) {
  return {
    turns: [],
    summary: '',
    lastProject: null,
    activeTopic: null,
    activeMode: null,
    lastCommitment: null,
    usedPhraseKeys: [],
    profile: {
      type: 'unknown',
      focusArea: null,
      projectsViewed: [],
      questionsAsked: 0,
      interests: [],
      inferredRole: '',
      _typeScores: { recruiter: 0, engineer: 0, founder: 0, student: 0 },
      _focusScores: { backend: 0, ai: 0, database: 0, frontend: 0, fullstack: 0 },
    },
    ...overrides,
  };
}

function echoGenerate({ message, session }) {
  const lastProject = session?.lastProject || null;
  return {
    text: `echo:${message}`,
    session: emptySession({
      lastProject,
      turns: [
        ...(session?.turns || []),
        { role: 'user', text: message, ts: 1, entities: {} },
      ].slice(-10),
    }),
  };
}

function sendHttp(server, { method = 'GET', path: requestPath = '/', headers = {}, body = null }) {
  const { port } = server.address();
  const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      method,
      path: requestPath,
      headers: {
        ...(payload != null ? {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        } : {}),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on('error', reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}

async function withServer(options, fn) {
  const store = options.store ?? createMemoryStore();
  const app = createApp({
    generate: options.generate === undefined ? echoGenerate : options.generate,
    limits: options.limits,
    corsOrigins: options.corsOrigins,
    trustProxy: options.trustProxy,
    maxConcurrent: options.maxConcurrent,
    now: options.now,
    store,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn({ server, store });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

async function pairDevice(server, store, now = Date.now()) {
  const code = newSecret();
  store.insertPairCode({ codeHash: sha256(code), expiresAt: now + 60_000 });
  const response = await sendHttp(server, {
    method: 'POST',
    path: '/api/devices/pair',
    body: { code },
  });
  assert.equal(response.status, 201, response.raw);
  return response.json;
}

function chat(server, token, body) {
  return sendHttp(server, {
    method: 'POST',
    path: '/api/assistant/chat',
    headers: { authorization: `Bearer ${token}` },
    body,
  });
}

function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('timed out waiting'));
      }
    }, 10);
  });
}

test('Node.js 22.13+ and node:sqlite are required and available', async () => {
  assert.equal(nodeVersionOk('22.13.0'), true);
  assert.equal(nodeVersionOk('22.12.9'), false);
  assert.equal(nodeVersionOk('20.18.0'), false);
  assert.equal(nodeVersionOk('24.1.0'), true);
  assert.equal(nodeVersionOk(process.versions.node), true);
  const engines = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node;
  assert.match(engines, /22\.13/);
  const probeDir = mkdtempSync(path.join(tmpdir(), 'brain-node-'));
  try {
    const database = new DatabaseSync(path.join(probeDir, 'probe.sqlite'));
    database.exec('CREATE TABLE probe (ok INTEGER)');
    database.prepare('INSERT INTO probe (ok) VALUES (?)').run(1);
    assert.equal(database.prepare('SELECT ok FROM probe').get().ok, 1);
    database.close();
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
});

test('production requires an explicit absolute sqlite directory', () => {
  assert.throws(
    () => resolveStorageConfig({ NODE_ENV: 'production' }),
    /explicit persistent storage/,
  );
  assert.throws(
    () => resolveStorageConfig({ NODE_ENV: 'production', STORAGE: 'memory', DATA_DIR: '/var/data' }),
    /explicit persistent storage/,
  );
  assert.throws(
    () => resolveStorageConfig({ NODE_ENV: 'production', STORAGE: 'sqlite', DATA_DIR: 'var/data' }),
    /absolute path/,
  );
  const resolved = resolveStorageConfig({ NODE_ENV: 'production', STORAGE: 'sqlite', DATA_DIR: '/var/data' });
  assert.deepEqual(resolved, { kind: 'sqlite', dataDir: '/var/data', production: true });
  assert.equal(resolveStorageConfig({ NODE_ENV: 'development' }).kind, 'memory');
});

test('health reports the engine without authentication', async () => {
  await withServer({ generate: echoGenerate }, async ({ server }) => {
    const health = await sendHttp(server, { path: '/health' });
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { status: 'ok', engine: 'available' });
  });
});

test('chat requires a paired device token', async () => {
  await withServer({}, async ({ server }) => {
    const missing = await sendHttp(server, {
      method: 'POST',
      path: '/api/assistant/chat',
      body: { message: 'Hello' },
    });
    assert.equal(missing.status, 401);
    assert.equal(missing.json.error, 'unauthorized');
    const bad = await sendHttp(server, {
      method: 'POST',
      path: '/api/assistant/chat',
      headers: { authorization: `Bearer ${newSecret()}` },
      body: { message: 'Hello' },
    });
    assert.equal(bad.status, 401);
  });
});

test('pairing codes are single-use and only their hash is kept', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-pair-'));
  const store = openOperatedStore(dir);
  const code = newSecret();
  store.insertPairCode({ codeHash: sha256(code), expiresAt: Date.now() + 60_000 });
  await withServer({ store }, async ({ server }) => {
    const first = await sendHttp(server, { method: 'POST', path: '/api/devices/pair', body: { code } });
    assert.equal(first.status, 201);
    assert.match(first.json.deviceId, UUID_V4);
    assert.match(first.json.deviceToken, /^[A-Za-z0-9_-]{43,128}$/);
    const second = await sendHttp(server, { method: 'POST', path: '/api/devices/pair', body: { code } });
    assert.equal(second.status, 401);
    const chatResponse = await chat(server, first.json.deviceToken, { message: 'Hi' });
    assert.equal(chatResponse.status, 200);
    store.close();
    const bytes = Buffer.concat(['brain.sqlite', 'brain.sqlite-wal'].map((name) => {
      try { return readFileSync(path.join(dir, name)); } catch { return Buffer.alloc(0); }
    }));
    assert.equal(bytes.includes(Buffer.from(code)), false);
    assert.equal(bytes.includes(Buffer.from(first.json.deviceToken)), false);
    assert.equal(bytes.includes(Buffer.from(sha256(code))), true);
    assert.equal(bytes.includes(Buffer.from(sha256(first.json.deviceToken))), true);
  });
  rmSync(dir, { recursive: true, force: true });
});

test('expired pairing codes are rejected', async () => {
  await withServer({ now: () => 10_000 }, async ({ server, store }) => {
    const code = newSecret();
    store.insertPairCode({ codeHash: sha256(code), expiresAt: 9_000 });
    const response = await sendHttp(server, { method: 'POST', path: '/api/devices/pair', body: { code } });
    assert.equal(response.status, 401);
    assert.equal(store.countDevices(), 0);
  });
});

test('a normal question returns text, a server session id, and a snapshot', async () => {
  await withServer({}, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const response = await chat(server, device.deviceToken, { message: 'Hello', session: null });
    assert.equal(response.status, 200);
    assert.equal(response.json.text, 'echo:Hello');
    assert.match(response.json.sessionId, UUID_V4);
    assert.equal(response.json.session.turns.at(-1).text, 'Hello');
    const again = await chat(server, device.deviceToken, { message: 'Again' });
    assert.notEqual(again.json.sessionId, response.json.sessionId);
  });
});

test('the real engine answers project questions, follow-ups, and isolated sessions', async () => {
  await withServer({ generate: null }, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const identity = await chat(server, device.deviceToken, { message: 'What is SRIIVERSEAI?' });
    assert.equal(identity.status, 200);
    assert.match(identity.json.text, /SRIIVERSEAI|QueryForgeAI/);
    validateSessionSnapshot(identity.json.session);

    const forge = await chat(server, device.deviceToken, { message: 'Tell me about QueryForgeAI' });
    assert.equal(forge.json.session.lastProject, 'queryforge');
    assert.match(forge.json.text, /QueryForge/);
    validateSessionSnapshot(forge.json.session);

    const more = await chat(server, device.deviceToken, {
      message: 'Tell me more.',
      sessionId: forge.json.sessionId,
    });
    assert.equal(more.status, 200);
    assert.equal(more.json.sessionId, forge.json.sessionId);
    assert.equal(more.json.session.lastProject, 'queryforge');
    assert.match(more.json.text, /QueryForge/);

    const placement = await chat(server, device.deviceToken, {
      message: 'What database does Placement Pro+ use?',
    });
    assert.equal(placement.json.session.lastProject, 'placementpro');
    assert.match(placement.json.text, /SQLite/);

    const radar = await chat(server, device.deviceToken, {
      message: 'Does RepoRadar use a generative model?',
    });
    assert.equal(radar.json.session.lastProject, 'reporadar');
    assert.match(radar.json.text, /generat|heuristic/i);

    const bound = await chat(server, device.deviceToken, {
      message: 'Tell me more.',
      sessionId: forge.json.sessionId,
    });
    assert.equal(bound.json.session.lastProject, 'queryforge');
    assert.notEqual(bound.json.sessionId, radar.json.sessionId);
  });
});

test('a device cannot read or replace another device session', async () => {
  await withServer({}, async ({ server, store }) => {
    const alpha = await pairDevice(server, store);
    const bravo = await pairDevice(server, store);
    const created = await chat(server, alpha.deviceToken, { message: 'alpha secret project' });
    const missing = await chat(server, bravo.deviceToken, {
      message: 'Tell me more.',
      sessionId: created.json.sessionId,
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, 'session_not_found');
    const alphaAgain = await chat(server, alpha.deviceToken, {
      message: 'Still here',
      sessionId: created.json.sessionId,
    });
    assert.equal(alphaAgain.status, 200);
    assert.equal(alphaAgain.json.session.turns.some((turn) => turn.text === 'alpha secret project'), true);
  });
});

test('stored sessions win over a client snapshot, and a missing row can be restored', async () => {
  const seen = [];
  await withServer({
    generate({ message, session }) {
      seen.push(session?.lastProject || null);
      return {
        text: `bound:${session?.lastProject || 'new'}`,
        session: emptySession({ lastProject: session?.lastProject || 'queryforge' }),
      };
    },
  }, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const created = await chat(server, device.deviceToken, { message: 'Tell me about QueryForgeAI' });
    const overridden = await chat(server, device.deviceToken, {
      message: 'Tell me more.',
      sessionId: created.json.sessionId,
      session: emptySession({ lastProject: 'reporadar' }),
    });
    assert.equal(overridden.status, 200);
    assert.equal(overridden.json.text, 'bound:queryforge');
    assert.equal(seen.at(-1), 'queryforge');

    const snapshot = created.json.session;
    store.deleteSession(device.deviceId, created.json.sessionId);
    const restored = await chat(server, device.deviceToken, {
      message: 'Tell me more.',
      sessionId: created.json.sessionId,
      session: snapshot,
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.json.text, 'bound:queryforge');
    assert.equal(store.getSession(device.deviceId, created.json.sessionId).lastProject, 'queryforge');
  });
});

test('malformed and oversized requests are rejected', async () => {
  let calls = 0;
  await withServer({
    limits: { maxBodyBytes: 400, maxMessageChars: 12 },
    generate() {
      calls += 1;
      return { text: 'no', session: emptySession() };
    },
  }, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const cases = [
      [{ message: '' }, 400],
      [{ message: 'x'.repeat(13) }, 413],
      [{ message: 'Hi', sessionId: '1' }, 400],
      [{ message: 'Hi', extra: true }, 400],
      [{ message: 'Hi', sessionId: '3f0b8b1a-6c1e-4a3d-9f2e-123456789abc', session: { turns: [] } }, 400],
    ];
    for (const [body, status] of cases) {
      const response = await chat(server, device.deviceToken, body);
      assert.equal(response.status, status, JSON.stringify(body));
      assert.equal(typeof response.json.error, 'string');
      assert.equal(response.raw.includes('at '), false);
    }
    const broken = await sendHttp(server, {
      method: 'POST',
      path: '/api/assistant/chat',
      headers: {
        authorization: `Bearer ${device.deviceToken}`,
        'content-type': 'application/json',
      },
      body: '{',
    });
    assert.equal(broken.status, 400);
    assert.equal(broken.json.error, 'invalid_json');
    const huge = await sendHttp(server, {
      method: 'POST',
      path: '/api/assistant/chat',
      headers: { authorization: `Bearer ${device.deviceToken}` },
      body: `{"message":"${'y'.repeat(420)}"}`,
    });
    assert.equal(huge.status, 413);
    assert.equal(calls, 0);
  });
});

test('pairing and chat are rate limited', async () => {
  await withServer({
    limits: { pair: { limit: 2, windowMs: 60_000 } },
  }, async ({ server }) => {
    const denied = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      denied.push(await sendHttp(server, {
        method: 'POST',
        path: '/api/devices/pair',
        body: { code: newSecret() },
      }));
    }
    assert.equal(denied[0].status, 401);
    assert.equal(denied[1].status, 401);
    assert.equal(denied[2].status, 429);
    assert.equal(denied[2].json.error, 'rate_limited');
  });

  await withServer({
    limits: {
      chat: { limit: 2, windowMs: 60_000 },
      chatIp: { limit: 10, windowMs: 60_000 },
    },
  }, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const first = await chat(server, device.deviceToken, { message: 'One' });
    const second = await chat(server, device.deviceToken, { message: 'Two' });
    const third = await chat(server, device.deviceToken, { message: 'Three' });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(third.status, 429);
  });
});

test('an engine failure does not persist a new session or reveal the error', async () => {
  const store = createMemoryStore();
  let saves = 0;
  const saveSession = store.saveSession.bind(store);
  store.saveSession = (...args) => {
    saves += 1;
    return saveSession(...args);
  };
  await withServer({
    store,
    generate() {
      throw new Error('SECRET_ENGINE_DETAIL');
    },
  }, async ({ server }) => {
    const device = await pairDevice(server, store);
    const response = await chat(server, device.deviceToken, { message: 'Hello' });
    assert.equal(response.status, 500);
    assert.deepEqual(response.json, { error: 'internal_error' });
    assert.equal(response.raw.includes('SECRET_ENGINE_DETAIL'), false);
    assert.equal(response.raw.includes('Error'), false);
    assert.equal(saves, 0);
  });
});

test('a timeout does not persist a late result and holds the session until the engine settles', async () => {
  let releaseLate;
  let calls = 0;
  await withServer({
    limits: { requestTimeoutMs: 40 },
    generate() {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          releaseLate = () => resolve({ text: 'LATE', session: emptySession({ lastProject: 'reporadar' }) });
        });
      }
      return { text: 'SECOND', session: emptySession({ lastProject: 'queryforge' }) };
    },
  }, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const seededId = '3f0b8b1a-6c1e-4a3d-8f2e-123456789abc';
    store.saveSession(device.deviceId, seededId, emptySession({ summary: 'kept' }));
    const timed = await chat(server, device.deviceToken, { message: 'Hang', sessionId: seededId });
    assert.equal(timed.status, 504);
    assert.equal(timed.json.error, 'timeout');
    assert.equal(store.getSession(device.deviceId, seededId).summary, 'kept');

    const follow = chat(server, device.deviceToken, { message: 'Next', sessionId: seededId });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(store.getSession(device.deviceId, seededId).summary, 'kept');
    releaseLate();
    const completed = await follow;
    assert.equal(completed.status, 200);
    assert.equal(completed.json.text, 'SECOND');
    assert.equal(store.getSession(device.deviceId, seededId).lastProject, 'queryforge');
    assert.equal(store.getSession(device.deviceId, seededId).summary, '');
  });
});

test('concurrent generations are bounded', async () => {
  let releaseFirst;
  let started = false;
  await withServer({
    maxConcurrent: 1,
    generate() {
      started = true;
      return new Promise((resolve) => {
        releaseFirst = () => resolve({ text: 'ok', session: emptySession() });
      });
    },
  }, async ({ server, store }) => {
    const device = await pairDevice(server, store);
    const first = chat(server, device.deviceToken, { message: 'Hold' });
    await waitFor(() => started);
    const busy = await chat(server, device.deviceToken, { message: 'Overflow' });
    assert.equal(busy.status, 429);
    assert.equal(busy.json.error, 'engine_busy');
    releaseFirst();
    const finished = await first;
    assert.equal(finished.status, 200);
  });
});

test('CORS allows only configured origins', async () => {
  await withServer({ corsOrigins: ['https://brain.example'] }, async ({ server }) => {
    const open = await sendHttp(server, {
      path: '/health',
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(open.status, 200);
    assert.equal(open.headers['access-control-allow-origin'], undefined);
    const allowed = await sendHttp(server, {
      path: '/health',
      headers: { origin: 'https://brain.example' },
    });
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://brain.example');
    const preflight = await sendHttp(server, {
      method: 'OPTIONS',
      path: '/api/assistant/chat',
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers['access-control-allow-origin'], undefined);
  });
});

test('bootstrap codes are hashed, high-entropy, and omitted from logs', () => {
  const store = createMemoryStore();
  const code = newSecret();
  const logs = [];
  const installed = installBootstrapCode(
    store,
    { BOOTSTRAP_PAIR_CODE: code },
    1_000,
    (line) => logs.push(String(line)),
  );
  assert.equal(installed.installed, true);
  assert.equal(logs.some((line) => line.includes(code)), false);
  assert.ok(store.findPairCode(sha256(code)));
  assert.equal(store.countDevices(), 0);
  assert.throws(
    () => installBootstrapCode(createMemoryStore(), { BOOTSTRAP_PAIR_CODE: 'short-code' }, Date.now(), () => {}),
    /256-bit/,
  );
});

test('issue and revoke scripts store hashes and invalidate the device', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brain-script-'));
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    STORAGE: 'sqlite',
    DATA_DIR: dir,
    BOOTSTRAP_PAIR_CODE: '',
  };
  const issued = spawnSync(process.execPath, ['server/scripts/issue-pair-code.mjs'], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });
  assert.equal(issued.status, 0, issued.stderr);
  const code = issued.stdout.trim();
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(issued.stderr.includes(code), false);
  const store = openOperatedStore(dir);
  const paired = store.consumePairCode(sha256(code), Date.now());
  assert.ok(paired);
  assert.equal(store.consumePairCode(sha256(code), Date.now()), null);
  store.close();
  const revoked = spawnSync(process.execPath, ['server/scripts/revoke-device.mjs', paired.deviceId], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });
  assert.equal(revoked.status, 0, revoked.stderr);
  const check = openOperatedStore(dir);
  assert.equal(check.findDeviceByTokenHash(sha256(paired.deviceToken)), null);
  check.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the process refuses a production boot without persistent storage', () => {
  const result = spawnSync(process.execPath, ['server/index.js'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      STORAGE: '',
      DATA_DIR: '',
      BOOTSTRAP_PAIR_CODE: '',
    },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /explicit persistent storage/);
  assert.doesNotMatch(result.stderr, /at loadRuntimeConfig|SECRET|BOOTSTRAP/);
});

test('a development process serves health from memory storage', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      STORAGE: 'memory',
      DATA_DIR: '',
      HOST: '',
      BOOTSTRAP_PAIR_CODE: '',
      PORT: String(port),
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  try {
    const started = Date.now();
    while (!stderr.includes('"event":"listening"')) {
      if (child.exitCode != null || Date.now() - started > 5000) {
        throw new Error(`server did not start: ${stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.match(stderr, /"host":"127\.0\.0\.1"/);
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', engine: 'available' });
  } finally {
    child.kill('SIGTERM');
    await once(child, 'exit').catch(() => {});
  }
});

test('session ids issued by the server are uuid v4', () => {
  assert.equal(isUnpredictableSessionId('1'), false);
  assert.equal(isUnpredictableSessionId('3f0b8b1a-6c1e-4a3d-8f2e-123456789abc'), true);
});
