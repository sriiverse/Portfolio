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
import { backupDatabase, restoreDatabase } from '../backup.js';
import { sha256 } from '../cryptoSecrets.js';
import { acquireMaintenanceLock, maintenanceLockPath } from '../maintenanceLock.js';
import { openOperatedStore } from './operatedStore.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const sessionId = '55555555-5555-4555-8555-555555555555';
const marker = 'active-marker';
const restoredNote = 'verify-session';

serial('an idle API blocks restore and the original database stays in place', async () => {
  const dirs = makeDirs();
  try {
    const paired = seed(dirs.data, { note: restoredNote, lastProject: 'queryforge' });
    const backupFile = path.join(dirs.backups, 'brain-backup.sqlite');
    backupDatabase(dirs.data, backupFile);
    const live = openOperatedStore(dirs.data);
    live.saveSession(paired.deviceId, sessionId, { lastProject: 'reporadar', note: marker });
    live.close();
    const before = readSnapshot(dirs.data);
    const server = startServer(dirs.data);
    try {
      await waitFor(() => server.log().includes('"event":"listening"'));
      const attempt = runRestore(dirs.data, backupFile);
      const ready = await fetch(`http://127.0.0.1:${server.port}/ready`);
      const during = readSnapshot(dirs.data);
      assert.notEqual(attempt.status, 0);
      assert.match(attempt.stderr, /Maintenance lock is held by another process/);
      assert.equal(ready.status, 200);
      assert.equal(during.snapshot.note, marker);
      assert.equal(during.deviceId, before.deviceId);
      assert.equal(during.tokenHash, before.tokenHash);
      assert.equal(during.codeHash, before.codeHash);
      assert.equal(server.child.exitCode, null);
    } finally {
      await stop(server.child);
    }

    const restored = runRestore(dirs.data, backupFile);
    assert.equal(restored.status, 0, restored.stderr);
    const after = readSnapshot(dirs.data);
    assert.equal(after.snapshot.note, restoredNote);
    assert.equal(after.snapshot.lastProject, 'queryforge');
    assert.equal(after.deviceId, paired.deviceId);
    assert.equal(after.tokenHash, sha256(paired.deviceToken));
    assert.equal(after.codeHash, paired.codeHash);

    const restarted = startServer(dirs.data);
    try {
      await waitFor(() => restarted.log().includes('"event":"listening"'));
      const ready = await fetch(`http://127.0.0.1:${restarted.port}/ready`);
      const seen = readSnapshot(dirs.data);
      assert.equal(ready.status, 200);
      assert.equal(seen.deviceId, paired.deviceId);
      assert.equal(seen.tokenHash, sha256(paired.deviceToken));
      assert.equal(seen.snapshot.note, restoredNote);
      assert.equal(seen.codeHash, paired.codeHash);
    } finally {
      await stop(restarted.child);
    }
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('only one of two API processes acquires the operation lock', async () => {
  const dirs = makeDirs();
  try {
    seed(dirs.data, { note: marker, lastProject: 'queryforge' });
    const first = startServer(dirs.data, 38111);
    const second = startServer(dirs.data, 38112);
    try {
      await waitFor(() => {
        const logs = [first.log(), second.log()];
        return logs.some((line) => line.includes('"event":"listening"'))
          && logs.some((line) => line.includes('Maintenance lock is held by another process'));
      });
      const logs = [first.log(), second.log()];
      const listening = logs.filter((line) => line.includes('"event":"listening"'));
      const refused = logs.filter((line) => line.includes('Maintenance lock is held by another process'));
      assert.equal(listening.length, 1);
      assert.equal(refused.length, 1);
      assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
    } finally {
      await stop(first.child);
      await stop(second.child);
    }
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('a killed process releases the lock and the lock file is not deleted', async () => {
  const dirs = makeDirs();
  try {
    seed(dirs.data, { note: marker, lastProject: 'queryforge' });
    const holder = holdLock(dirs.data);
    await waitFor(() => holder.log().includes('held'));
    const inode = statSync(maintenanceLockPath(dirs.data)).ino;
    const killed = new Promise((resolve) => holder.child.once('exit', resolve));
    holder.child.kill('SIGKILL');
    await killed;
    assert.equal(existsSync(maintenanceLockPath(dirs.data)), true);
    assert.equal(statSync(maintenanceLockPath(dirs.data)).ino, inode);
    const again = acquireMaintenanceLock(dirs.data, 'restore');
    again.release();
    assert.equal(statSync(maintenanceLockPath(dirs.data)).ino, inode);
    assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('a failed acquire does not delete a lock whose owner is still alive', async () => {
  const dirs = makeDirs();
  try {
    seed(dirs.data, { note: marker, lastProject: 'queryforge' });
    const holder = holdLock(dirs.data);
    try {
      await waitFor(() => holder.log().includes('held'));
      const inode = statSync(maintenanceLockPath(dirs.data)).ino;
      try {
        assert.throws(
          () => acquireMaintenanceLock(dirs.data, 'restore'),
          /held by another process/,
        );
        assert.equal(statSync(maintenanceLockPath(dirs.data)).ino, inode);
        assert.equal(readSnapshot(dirs.data).snapshot.note, marker);
      } finally {
        holder.child.kill('SIGKILL');
        await new Promise((resolve) => holder.child.once('exit', resolve));
      }
    } finally {
      if (holder.child.exitCode === null) holder.child.kill('SIGKILL');
    }
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('an unreadable maintenance lock is left in place', () => {
  const dirs = makeDirs();
  try {
    const lockFile = maintenanceLockPath(dirs.data);
    writeFileSync(lockFile, 'not a database');
    assert.throws(
      () => acquireMaintenanceLock(dirs.data, 'operate'),
      /could not be acquired/,
    );
    assert.equal(readFileSync(lockFile, 'utf8'), 'not a database');
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('replacement rolls back when preserve or verification fails', () => {
  const dirs = makeDirs();
  try {
    const paired = seed(dirs.data, { note: marker, lastProject: 'queryforge' });
    const backupFile = path.join(dirs.backups, 'brain-backup.sqlite');
    backupDatabase(dirs.data, backupFile);
    const live = openOperatedStore(dirs.data);
    live.saveSession(paired.deviceId, sessionId, { lastProject: 'placementpro', note: 'keep-me' });
    live.close();

    assert.throws(
      () => restoreDatabase({
        dataDir: dirs.data,
        backupPath: backupFile,
        confirm: dirs.data,
        hooks: { afterPreserve() { throw new Error('preserve failed'); } },
      }),
      /Restore failed/,
    );
    assert.equal(readSnapshot(dirs.data).snapshot.note, 'keep-me');
    assert.equal(existsSync(path.join(dirs.data, 'brain.sqlite.incoming')), false);

    assert.throws(
      () => restoreDatabase({
        dataDir: dirs.data,
        backupPath: backupFile,
        confirm: dirs.data,
        hooks: {
          beforeVerify() {
            writeFileSync(path.join(dirs.data, 'brain.sqlite'), 'broken');
          },
        },
      }),
      /integrity check failed|Restore failed/,
    );
    const rolled = readSnapshot(dirs.data);
    assert.equal(rolled.snapshot.note, 'keep-me');
    assert.equal(rolled.deviceId, paired.deviceId);
    assert.equal(rolled.tokenHash, sha256(paired.deviceToken));
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

serial('a backup with an incompatible schema does not replace the live database', () => {
  const dirs = makeDirs();
  try {
    const paired = seed(dirs.data, { note: marker, lastProject: 'queryforge' });
    const backupFile = path.join(dirs.backups, 'partial.sqlite');
    const bad = new DatabaseSync(backupFile);
    bad.exec('CREATE TABLE devices (device_id TEXT)');
    bad.exec('CREATE TABLE pair_codes (code_hash TEXT)');
    bad.exec('CREATE TABLE sessions (device_id TEXT)');
    bad.close();
    assert.throws(
      () => restoreDatabase({ dataDir: dirs.data, backupPath: backupFile, confirm: dirs.data }),
      /expected database structure/,
    );
    const still = readSnapshot(dirs.data);
    assert.equal(still.snapshot.note, marker);
    assert.equal(still.deviceId, paired.deviceId);
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

function makeDirs() {
  const root = mkdtempSync(path.join(tmpdir(), 'brain-restore-lock-'));
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  mkdirSync(data);
  mkdirSync(backups);
  return { root, data, backups };
}

function seed(dataDir, snapshot) {
  const store = openOperatedStore(dataDir);
  const codeHash = sha256(`code-${process.pid}-${Date.now()}-${Math.random()}`);
  store.insertPairCode({ codeHash, expiresAt: Date.now() + 60_000 });
  const paired = store.consumePairCode(codeHash, Date.now());
  store.saveSession(paired.deviceId, sessionId, snapshot);
  store.close();
  return { ...paired, codeHash };
}

function readSnapshot(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'brain.sqlite'), { readOnly: true });
  try {
    const device = db.prepare('SELECT device_id, token_hash FROM devices').get();
    const session = db.prepare('SELECT snapshot_json FROM sessions WHERE session_id = ?').get(sessionId);
    const code = db.prepare('SELECT code_hash FROM pair_codes').get();
    return {
      deviceId: device?.device_id ?? null,
      tokenHash: device?.token_hash ?? null,
      snapshot: session ? JSON.parse(session.snapshot_json) : null,
      codeHash: code?.code_hash ?? null,
    };
  } finally {
    db.close();
  }
}

function childEnv(overrides) {
  const env = { ...process.env, ...overrides };
  for (const key of Object.keys(env)) {
    if (key.startsWith('NODE_CHANNEL') || key === 'NODE_TEST_CONTEXT') delete env[key];
  }
  return env;
}

function startServer(dataDir, port = 37000 + Math.floor(Math.random() * 20000)) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: repoRoot,
    env: childEnv({
      NODE_ENV: 'development',
      STORAGE: 'sqlite',
      DATA_DIR: dataDir,
      HOST: '127.0.0.1',
      PORT: String(port),
      BOOTSTRAP_PAIR_CODE: '',
    }),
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
    env: childEnv({ LOCK_DIR: dataDir }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  return { child, log: () => stdout };
}

function runRestore(dataDir, backupFile) {
  return spawnSync(process.execPath, ['server/scripts/restore.mjs', backupFile], {
    cwd: repoRoot,
    env: childEnv({
      NODE_ENV: 'development',
      STORAGE: 'sqlite',
      DATA_DIR: dataDir,
      RESTORE_CONFIRM: dataDir,
      BOOTSTRAP_PAIR_CODE: '',
    }),
    encoding: 'utf8',
  });
}

async function waitFor(predicate) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5000) throw new Error('timed out');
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
