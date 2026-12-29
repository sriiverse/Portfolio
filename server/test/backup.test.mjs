import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase, restoreDatabase } from '../backup.js';
import { sha256 } from '../cryptoSecrets.js';
import { openOperatedStore } from './operatedStore.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const secretNote = 'SECRET_SESSION_NOTE';
const session = '33333333-3333-4333-8333-333333333333';

test('backup snapshots committed SQLite state and refuses to overwrite', () => {
  const dirs = makeDirs();
  try {
    const store = openOperatedStore(dirs.data);
    const paired = pair(store);
    store.saveSession(paired.deviceId, session, { lastProject: 'queryforge', note: secretNote });
    const destination = path.join(dirs.backups, 'brain-backup.sqlite');
    backupDatabase(dirs.data, destination);
    store.saveSession(paired.deviceId, session, { lastProject: 'reporadar', note: 'later' });
    store.close();

    copyFileSync(destination, path.join(dirs.snapshot, 'brain.sqlite'));
    const opened = openOperatedStore(dirs.snapshot);
    assert.equal(opened.getSession(paired.deviceId, session).lastProject, 'queryforge');
    assert.equal(opened.findDeviceByTokenHash(sha256(paired.deviceToken)).deviceId, paired.deviceId);
    assert.equal(opened.listDevices()[0].sessionCount, 1);
    opened.close();

    const live = openOperatedStore(dirs.data);
    assert.equal(live.getSession(paired.deviceId, session).lastProject, 'reporadar');
    live.close();

    assert.throws(() => backupDatabase(dirs.data, destination), /Refusing to overwrite/);
    assert.throws(() => backupDatabase(dirs.data, path.join(dirs.data, 'copy.sqlite')), /outside DATA_DIR/);
    assert.throws(() => backupDatabase(dirs.data, 'relative.sqlite'), /absolute/);
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test('restore requires the exact data directory and replaces only that database', () => {
  const dirs = makeDirs();
  const other = path.join(dirs.root, 'other-data');
  mkdirSync(other);
  try {
    const store = openOperatedStore(dirs.data);
    const paired = pair(store);
    store.saveSession(paired.deviceId, session, { lastProject: 'queryforge', note: secretNote });
    store.close();
    const destination = path.join(dirs.backups, 'brain-backup.sqlite');
    backupDatabase(dirs.data, destination);

    const live = openOperatedStore(dirs.data);
    live.saveSession(paired.deviceId, session, { lastProject: 'placementpro', note: 'changed' });
    live.close();

    assert.throws(
      () => restoreDatabase({ dataDir: dirs.data, backupPath: destination, confirm: other }),
      /RESTORE_CONFIRM/,
    );
    const untouched = openOperatedStore(dirs.data);
    assert.equal(untouched.getSession(paired.deviceId, session).lastProject, 'placementpro');
    untouched.close();
    assert.equal(existsSync(path.join(dirs.data, 'brain.sqlite.incoming')), false);

    restoreDatabase({ dataDir: dirs.data, backupPath: destination, confirm: dirs.data });
    const restored = openOperatedStore(dirs.data);
    assert.equal(restored.getSession(paired.deviceId, session).lastProject, 'queryforge');
    assert.equal(restored.findDeviceByTokenHash(sha256(paired.deviceToken)).deviceId, paired.deviceId);
    restored.close();
    assert.equal(
      readdirSync(dirs.data).some((name) => name.startsWith('brain.sqlite.previous-')),
      true,
    );

    const holder = new DatabaseSync(path.join(other, 'brain.sqlite'));
    holder.exec('BEGIN EXCLUSIVE');
    assert.throws(
      () => restoreDatabase({ dataDir: other, backupPath: destination, confirm: other }),
      /in use/,
    );
    holder.exec('ROLLBACK');
    holder.close();
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

test('backup and restore commands omit database contents', () => {
  const dirs = makeDirs();
  try {
    const store = openOperatedStore(dirs.data);
    const paired = pair(store);
    store.saveSession(paired.deviceId, session, { lastProject: 'queryforge', note: secretNote });
    store.close();
    const destination = path.join(dirs.backups, 'brain-backup.sqlite');
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      STORAGE: 'sqlite',
      DATA_DIR: dirs.data,
      BOOTSTRAP_PAIR_CODE: '',
    };
    const backup = spawnSync(process.execPath, ['server/scripts/backup.mjs', destination], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    });
    assert.equal(backup.status, 0, backup.stderr);
    assert.match(backup.stderr, /Backup complete/);
    assert.equal(`${backup.stdout}${backup.stderr}`.includes(secretNote), false);
    assert.equal(`${backup.stdout}${backup.stderr}`.includes(paired.deviceToken), false);

    const wrong = spawnSync(process.execPath, ['server/scripts/restore.mjs', destination], {
      cwd: repoRoot,
      env: { ...env, RESTORE_CONFIRM: path.join(dirs.root, 'missing') },
      encoding: 'utf8',
    });
    assert.notEqual(wrong.status, 0);
    assert.match(wrong.stderr, /RESTORE_CONFIRM/);
    assert.equal(`${wrong.stdout}${wrong.stderr}`.includes(secretNote), false);
    assert.equal(`${wrong.stdout}${wrong.stderr}`.includes(paired.deviceToken), false);
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});

function makeDirs() {
  const root = mkdtempSync(path.join(tmpdir(), 'brain-backup-'));
  const data = path.join(root, 'data');
  const backups = path.join(root, 'backups');
  const snapshot = path.join(root, 'snapshot');
  mkdirSync(data);
  mkdirSync(backups);
  mkdirSync(snapshot);
  return { root, data, backups, snapshot };
}

function pair(store) {
  const codeHash = sha256('pairing-code-placeholder-not-a-real-secret-value');
  store.insertPairCode({ codeHash, expiresAt: Date.now() + 60_000 });
  return store.consumePairCode(codeHash, Date.now());
}
