import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

let serialTail = Promise.resolve();
function serial(name, fn) {
  test(name, async () => {
    const previous = serialTail;
    let release;
    serialTail = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      await fn();
    } finally {
      release();
    }
  });
}
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../cryptoSecrets.js';
import { acquireMaintenanceLock, maintenanceLockPath } from '../maintenanceLock.js';
import { openOperatedStore } from './operatedStore.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const sessionId = '55555555-5555-4555-8555-555555555555';
const marker = 'active-marker';

serial('backup runs while the API is up and does not change the live database', async () => {
  const dirs = makeDirs();
  const server = startServer(dirs.data);
  try {
    const paired = seed(dirs.data);
    await waitFor(() => server.log().includes('"event":"listening"'));
    const backupFile = path.join(dirs.backups, 'live.sqlite');
    const attempt = run('server/scripts/backup.mjs', [backupFile], dirs.data);
    const ready = await fetch(`http://127.0.0.1:${server.port}/ready`);
    const live = readSnapshot(dirs.data);
    assert.equal(attempt.status, 0, attempt.stderr);
    assert.match(attempt.stderr, /Backup complete/);
    assert.equal(attempt.stdout.includes(marker), false);
    assert.equal(attempt.stderr.includes(marker), false);
    assert.equal(attempt.stdout.includes(paired.deviceToken), false);
    assert.equal(ready.status, 200);
    assert.equal(live.snapshot.note, marker);
    assert.equal(live.deviceId, paired.deviceId);
    assert.equal(live.tokenHash, sha256(paired.deviceToken));
    assert.equal(readNote(backupFile), marker);
  } finally {
    await stop(server.child);
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('backup during restore is refused and the live database stays in place', async () => {
  const dirs = makeDirs();
  const paired = seed(dirs.data);
  const lock = acquireMaintenanceLock(dirs.data, 'restore');
  try {
    const backupFile = path.join(dirs.backups, 'during-restore.sqlite');
    const attempt = run('server/scripts/backup.mjs', [backupFile], dirs.data);
    const live = readSnapshot(dirs.data);
    assert.notEqual(attempt.status, 0);
    assert.match(attempt.stderr, /Maintenance lock is held by another process/);
    assert.equal(existsSync(backupFile), false);
    assert.equal(live.snapshot.note, marker);
    assert.equal(live.tokenHash, sha256(paired.deviceToken));
    assert.equal(attempt.stderr.includes(marker), false);
  } finally {
    lock.release();
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('device listing, revocation, and rotation coordinate with a running API', async () => {
  const dirs = makeDirs();
  const paired = seed(dirs.data);
  const server = startServer(dirs.data);
  try {
    await waitFor(() => server.log().includes('"event":"listening"'));
    const listed = run('server/scripts/list-devices.mjs', [], dirs.data);
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, new RegExp(paired.deviceId));
    assert.equal(listed.stdout.includes(paired.deviceToken), false);
    assert.equal(listed.stdout.includes('token_hash'), false);
    assert.equal(listed.stdout.includes(marker), false);
    assert.equal((await fetch(`http://127.0.0.1:${server.port}/ready`)).status, 200);

    const revoked = run('server/scripts/revoke-device.mjs', [paired.deviceId], dirs.data);
    assert.equal(revoked.status, 0, revoked.stderr);
    assert.match(revoked.stderr, /Device revoked/);
    assert.equal(revoked.stdout.includes(paired.deviceToken), false);
    assert.equal(revoked.stderr.includes(paired.deviceToken), false);
    assert.equal(await chatStatus(server.port, paired.deviceToken), 401);
    const afterRevoke = readSnapshot(dirs.data);
    assert.equal(afterRevoke.deviceId, paired.deviceId);
    assert.equal(afterRevoke.snapshot.note, marker);
    assert.notEqual(afterRevoke.revokedAt, null);

    const rotated = run('server/scripts/rotate-device.mjs', [paired.deviceId], dirs.data);
    assert.notEqual(rotated.status, 0);
    assert.equal(rotated.stdout.includes(paired.deviceToken), false);
    const again = seed(dirs.data, 'admin');
    const spun = run('server/scripts/rotate-device.mjs', [again.deviceId], dirs.data);
    const newToken = spun.stdout.trim();
    assert.equal(spun.status, 0, spun.stderr);
    assert.match(newToken, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(spun.stderr.includes(newToken), false);
    assert.equal(spun.stderr.includes(marker), false);
    assert.equal(await chatStatus(server.port, again.deviceToken), 401);
    assert.equal(await chatStatus(server.port, newToken), 200);
    const afterRotate = readSnapshot(dirs.data);
    assert.equal(afterRotate.tokenHash, sha256(newToken));
    assert.ok(afterRotate.deviceId === paired.deviceId || afterRotate.deviceId === again.deviceId);
  } finally {
    await stop(server.child);
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('two operator commands cannot run together', () => {
  const dirs = makeDirs();
  const paired = seed(dirs.data);
  const lock = acquireMaintenanceLock(dirs.data, 'admin');
  try {
    const listed = run('server/scripts/list-devices.mjs', [], dirs.data);
    const backupFile = path.join(dirs.backups, 'raced.sqlite');
    const backedUp = run('server/scripts/backup.mjs', [backupFile], dirs.data);
    assert.notEqual(listed.status, 0);
    assert.notEqual(backedUp.status, 0);
    assert.match(listed.stderr, /Maintenance lock is held by another process/);
    assert.match(backedUp.stderr, /Maintenance lock is held by another process/);
    assert.equal(existsSync(backupFile), false);
    assert.equal(readSnapshot(dirs.data).tokenHash, sha256(paired.deviceToken));
    assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
  } finally {
    lock.release();
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('API startup during restore is refused', async () => {
  const dirs = makeDirs();
  seed(dirs.data);
  const lock = acquireMaintenanceLock(dirs.data, 'restore');
  const server = startServer(dirs.data);
  try {
    await waitFor(() => server.child.exitCode != null);
    assert.notEqual(server.child.exitCode, 0);
    assert.match(server.log(), /Maintenance lock is held by another process/);
    assert.equal(server.log().includes('"event":"listening"'), false);
    assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
    assert.equal(existsSync(maintenanceLockPath(dirs.data)), true);
  } finally {
    await stop(server.child);
    lock.release();
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('termination releases the maintenance lock and leaves the lock file in place', async () => {
  const dirs = makeDirs();
  try {
    seed(dirs.data);
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGKILL']) {
      const holder = holdLock(dirs.data);
      await waitFor(() => holder.log().includes('held'));
      const inode = statSync(maintenanceLockPath(dirs.data)).ino;
      const exited = new Promise((resolve) => holder.child.once('exit', resolve));
      holder.child.kill(signal);
      await exited;
      assert.equal(existsSync(maintenanceLockPath(dirs.data)), true);
      assert.equal(statSync(maintenanceLockPath(dirs.data)).ino, inode);
      const again = acquireMaintenanceLock(dirs.data, 'restore');
      again.release();
      assert.equal(statSync(maintenanceLockPath(dirs.data)).ino, inode);
      assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
    }
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('failed startup does not delete a damaged maintenance lock', async () => {
  const dirs = makeDirs();
  const lockFile = maintenanceLockPath(dirs.data);
  writeFileSync(lockFile, 'not a database');
  const server = startServer(dirs.data);
  try {
    await waitFor(() => server.child.exitCode != null);
    assert.notEqual(server.child.exitCode, 0);
    assert.match(server.log(), /could not be acquired/);
    assert.equal(server.log().includes('"event":"listening"'), false);
    assert.equal(readFileSync(lockFile, 'utf8'), 'not a database');
  } finally {
    await stop(server.child);
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('pairing-code issue is allowed during API operation and refused during restore', async () => {
  const dirs = makeDirs();
  seed(dirs.data);
  const server = startServer(dirs.data);
  try {
    await waitFor(() => server.log().includes('"event":"listening"'));
    const issued = run('server/scripts/issue-pair-code.mjs', [], dirs.data);
    const code = issued.stdout.trim();
    assert.equal(issued.status, 0, issued.stderr);
    assert.match(code, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(issued.stderr.includes(code), false);
    assert.equal((await fetch(`http://127.0.0.1:${server.port}/ready`)).status, 200);
  } finally {
    await stop(server.child);
  }

  const lock = acquireMaintenanceLock(dirs.data, 'restore');
  try {
    const refused = run('server/scripts/issue-pair-code.mjs', [], dirs.data);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Maintenance lock is held by another process/);
    assert.equal(refused.stdout.trim(), '');
    assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
  } finally {
    lock.release();
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

function makeDirs() {
  const root = mkdtempSync(path.join(tmpdir(), 'brain-coordination-'));
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  mkdirSync(data);
  mkdirSync(backups);
  return { root, data, backups };
}

function seed(dataDir, operation = 'operate') {
  const store = openOperatedStore(dataDir, operation);
  const codeHash = sha256(`code-${process.pid}-${Date.now()}-${Math.random()}`);
  store.insertPairCode({ codeHash, expiresAt: Date.now() + 60_000 });
  const paired = store.consumePairCode(codeHash, Date.now());
  store.saveSession(paired.deviceId, sessionId, { lastProject: 'queryforge', note: marker });
  store.close();
  return paired;
}

function readSnapshot(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'brain.sqlite'), { readOnly: true });
  try {
    const device = db.prepare('SELECT device_id, token_hash, revoked_at FROM devices ORDER BY created_at DESC').get();
    const session = db.prepare('SELECT snapshot_json FROM sessions WHERE session_id = ?').get(sessionId);
    return {
      deviceId: device?.device_id ?? null,
      tokenHash: device?.token_hash ?? null,
      revokedAt: device?.revoked_at ?? null,
      snapshot: session ? JSON.parse(session.snapshot_json) : null,
    };
  } finally {
    db.close();
  }
}

function readNote(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const session = db.prepare('SELECT snapshot_json FROM sessions WHERE session_id = ?').get(sessionId);
    return JSON.parse(session.snapshot_json).note;
  } finally {
    db.close();
  }
}

function startServer(dataDir) {
  const port = 37000 + Math.floor(Math.random() * 20000);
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
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  return { child, port, log: () => stderr };
}

function holdLock(dataDir) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
import { acquireMaintenanceLock } from './server/maintenanceLock.js';
const lock = acquireMaintenanceLock(process.env.LOCK_DIR, 'operate');
process.stdout.write('held\\n');
setInterval(() => lock, 1000);
`], {
    cwd: repoRoot,
    env: { ...process.env, LOCK_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  return { child, log: () => stdout };
}

function run(script, args, dataDir) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      STORAGE: 'sqlite',
      DATA_DIR: dataDir,
      BOOTSTRAP_PAIR_CODE: '',
    },
    encoding: 'utf8',
  });
}

async function chatStatus(port, token) {
  const response = await fetch(`http://127.0.0.1:${port}/api/assistant/chat`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ message: 'Hi' }),
  });
  return response.status;
}

async function waitFor(predicate) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 8000) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

function stop(child) {
  if (child.exitCode != null) return Promise.resolve(child.exitCode);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(child.exitCode);
    }, 4000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
    child.kill('SIGTERM');
  });
}
