import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { acquireMaintenanceLock, LOCK_OWNERSHIP_ERROR } from '../maintenanceLock.js';
import { openStore } from '../store/open.js';
import { openSqliteStore } from '../store/sqlite.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const ownership = new RegExp(LOCK_OWNERSHIP_ERROR);

function freshDir() {
  const root = mkdtempSync(path.join(tmpdir(), 'brain-boundary-'));
  const data = path.join(root, 'data');
  mkdirSync(data);
  return { root, data, database: path.join(data, 'brain.sqlite') };
}

function rejectsWithoutCreating(dataDir, database, open) {
  assert.throws(open, ownership);
  assert.equal(existsSync(database), false);
  assert.equal(existsSync(dataDir) ? existsSync(database) : false, false);
}

test('production SQLite refuses a missing or forged lock handle', () => {
  const dirs = freshDir();
  try {
    rejectsWithoutCreating(dirs.data, dirs.database, () => openSqliteStore(dirs.data));
    rejectsWithoutCreating(dirs.data, dirs.database, () => openSqliteStore(dirs.data, undefined, 'operate'));
    rejectsWithoutCreating(dirs.data, dirs.database, () => openSqliteStore(dirs.data, null, 'operate'));
    rejectsWithoutCreating(dirs.data, dirs.database, () => openSqliteStore(dirs.data, {}, 'operate'));
    rejectsWithoutCreating(dirs.data, dirs.database, () => openSqliteStore(dirs.data, { release() {} }, 'operate'));
    rejectsWithoutCreating(dirs.data, dirs.database, () => openStore({ kind: 'sqlite', dataDir: dirs.data }));
    const memory = openStore({ kind: 'memory' });
    assert.equal(memory.kind, 'memory');
    memory.close();
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test('a released, crossed, or wrong-mode handle cannot open SQLite', () => {
  const first = freshDir();
  const second = freshDir();
  try {
    const operate = acquireMaintenanceLock(first.data, 'operate');
    operate.release();
    rejectsWithoutCreating(first.data, first.database, () => openSqliteStore(first.data, operate, 'operate'));

    const admin = acquireMaintenanceLock(first.data, 'admin');
    try {
      rejectsWithoutCreating(first.data, first.database, () => openSqliteStore(first.data, admin, 'operate'));
      rejectsWithoutCreating(second.data, second.database, () => openSqliteStore(second.data, admin, 'admin'));
      const store = openSqliteStore(first.data, admin, 'admin');
      assert.equal(store.probe(), true);
      assert.equal(existsSync(first.database), true);
      store.close();
    } finally {
      admin.release();
    }
    const stamp = statSync(first.database).mtimeMs;
    assert.throws(() => openSqliteStore(first.data, admin, 'admin'), ownership);
    assert.equal(statSync(first.database).mtimeMs, stamp);

    const backup = acquireMaintenanceLock(first.data, 'backup');
    try {
      rejectsWithoutCreating(second.data, second.database, () => openSqliteStore(second.data, backup, 'operate'));
      assert.throws(() => openSqliteStore(first.data, backup, 'backup'), ownership);
      assert.throws(() => openSqliteStore(first.data, backup, 'operate'), ownership);
    } finally {
      backup.release();
    }
    const restore = acquireMaintenanceLock(first.data, 'restore');
    try {
      assert.throws(() => openSqliteStore(first.data, restore, 'restore'), ownership);
      assert.throws(() => openSqliteStore(first.data, restore, 'admin'), ownership);
    } finally {
      restore.release();
    }
    assert.equal(statSync(first.database).mtimeMs, stamp);
    assert.equal(existsSync(second.database), false);
  } finally {
    rmSync(first.root, { recursive: true, force: true });
    rmSync(second.root, { recursive: true, force: true });
  }
});

test('C and Python helpers still split byte 0 and byte 1', async () => {
  const dirs = freshDir();
  const lock = path.join(dirs.data, 'brain.maintenance.lock');
  const cHelper = [path.join(repoRoot, 'server/build/maintenance-lock')];
  const pyHelper = ['python3', path.join(repoRoot, 'server/maintenance-lock.py')];
  const held = [];
  try {
    acquireMaintenanceLock(dirs.data, 'operate').release();
    const operate = await startHelper(cHelper, lock, 'operate', dirs.root);
    held.push(operate);
    const pythonOperate = await startHelper(pyHelper, lock, 'operate', dirs.root);
    held.push(pythonOperate);
    const pythonAdmin = await startHelper(pyHelper, lock, 'admin', dirs.root);
    held.push(pythonAdmin);
    assert.equal(operate.text, 'held');
    assert.equal(pythonOperate.text, 'busy');
    assert.equal(pythonAdmin.text, 'held');
  } finally {
    for (const helper of held) releaseHelper(helper);
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

function startHelper(command, lock, role, dir) {
  const status = path.join(dir, `${role}-${Math.random().toString(16).slice(2)}.status`);
  const child = spawn(command[0], [...command.slice(1), lock, role, status], {
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      clearInterval(poll);
      reject(new Error('helper status timed out'));
    }, 3000);
    const poll = setInterval(() => {
      let text = '';
      try { text = readFileSync(status, 'utf8').split('\n')[0].trim(); } catch { return; }
      if (!text) return;
      clearInterval(poll);
      clearTimeout(timer);
      resolve({ child, text });
    }, 10);
  });
}

function releaseHelper(helper) {
  try {
    const stdin = helper.child.stdin;
    const handle = stdin?._handle;
    if (handle && typeof handle.fd === 'number') {
      const fd = handle.fd;
      stdin._handle = null;
      stdin.destroyed = true;
      closeSync(fd);
    }
  } catch { /* already closed */ }
  try { helper.child.kill('SIGKILL'); } catch { /* exited */ }
}
