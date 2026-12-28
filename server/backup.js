import { existsSync, rmSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acquireMaintenanceLock, assertMaintenanceOwnership } from './maintenanceLock.js';

const REQUIRED_COLUMNS = {
  devices: ['device_id', 'token_hash', 'created_at', 'revoked_at'],
  pair_codes: ['code_hash', 'expires_at', 'used_at', 'device_id'],
  sessions: ['device_id', 'session_id', 'snapshot_json', 'updated_at'],
};

const PUBLIC_ERRORS = new Set([
  'Backup destination already exists. Refusing to overwrite it.',
  'Backup path must be absolute.',
  'Backup path is not usable.',
  'Backup destination directory is not available.',
  'No database is available to back up.',
  'Backup file is not available.',
  'Backup integrity check failed.',
  'Backup is missing the expected database structure.',
  'The backup must be outside DATA_DIR.',
  'RESTORE_CONFIRM must exactly equal DATA_DIR. Restore was not started.',
  'The database is in use. Stop the service before restoring.',
  'Maintenance lock is held by another process. Refusing to continue.',
  'Maintenance lock could not be acquired. Refusing to continue.',
  'Maintenance lock ownership could not be proved.',
  'DATA_DIR is not available.',
  'A previous restore file is still present.',
  'Restore failed.',
]);

export function operatorError(error, fallback) {
  if (error instanceof Error && PUBLIC_ERRORS.has(error.message)) return error.message;
  return fallback;
}

export function backupDatabase(dataDir, destination) {
  assertDataDir(dataDir);
  const source = databaseFile(dataDir);
  if (!existsSync(source)) throw new Error('No database is available to back up.');
  const dest = assertOutsideDataDir(dataDir, destination);
  if (!directoryExists(path.dirname(dest))) {
    throw new Error('Backup destination directory is not available.');
  }
  if (existsSync(dest)) {
    throw new Error('Backup destination already exists. Refusing to overwrite it.');
  }
  const lock = acquireMaintenanceLock(dataDir, 'backup');
  try {
    if (existsSync(dest)) {
      throw new Error('Backup destination already exists. Refusing to overwrite it.');
    }
    const db = openOwned(source, lock, dataDir, 'backup');
    try {
      db.exec('PRAGMA busy_timeout = 3000');
      db.exec(`VACUUM INTO ${sqlLiteral(dest)}`);
    } catch (error) {
      rmSync(dest, { force: true });
      throw wrap(error, 'Backup failed.');
    } finally {
      db.close();
    }
    try {
      assertDatabaseShape(dest, lock, dataDir, 'backup');
    } catch (error) {
      rmSync(dest, { force: true });
      throw wrap(error, 'Backup integrity check failed.');
    }
  } finally {
    lock.release();
  }
}

export function restoreDatabase({ dataDir, backupPath, confirm, hooks } = {}) {
  assertDataDir(dataDir);
  if (confirm !== dataDir) {
    throw new Error('RESTORE_CONFIRM must exactly equal DATA_DIR. Restore was not started.');
  }
  const source = assertOutsideDataDir(dataDir, backupPath);
  if (!existsSync(source)) throw new Error('Backup file is not available.');
  const lock = acquireMaintenanceLock(dataDir, 'restore');
  const live = databaseFile(dataDir);
  const incoming = path.join(dataDir, 'brain.sqlite.incoming');
  try {
    if (existsSync(incoming)) throw new Error('A previous restore file is still present.');
    assertDatabaseShape(source, lock, dataDir, 'restore');
    const db = openOwned(source, lock, dataDir, 'restore');
    try {
      db.exec(`VACUUM INTO ${sqlLiteral(incoming)}`);
    } finally {
      db.close();
    }
    assertDatabaseShape(incoming, lock, dataDir, 'restore');
    assertStopped(live, lock, dataDir);
    replaceLive(live, incoming, hooks, lock, dataDir);
  } catch (error) {
    if (existsSync(incoming)) rmSync(incoming, { force: true });
    throw wrap(error, 'Restore failed.');
  } finally {
    lock.release();
  }
}

function assertDataDir(dataDir) {
  if (typeof dataDir !== 'string' || !path.isAbsolute(dataDir) || !directoryExists(dataDir)) {
    throw new Error('DATA_DIR is not available.');
  }
}

function assertOutsideDataDir(dataDir, candidate) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) {
    throw new Error('Backup path must be absolute.');
  }
  if (candidate.includes('\0') || candidate.includes('\n') || candidate.includes('\r')) {
    throw new Error('Backup path is not usable.');
  }
  const root = path.resolve(dataDir);
  const file = path.resolve(candidate);
  if (file === root || file.startsWith(`${root}${path.sep}`)) {
    throw new Error('The backup must be outside DATA_DIR.');
  }
  return file;
}

function assertStopped(live, lock, dataDir) {
  if (!existsSync(live)) return;
  const db = openOwned(live, lock, dataDir, 'restore');
  try {
    db.exec('PRAGMA busy_timeout = 500');
    db.exec('BEGIN EXCLUSIVE');
    db.exec('ROLLBACK');
  } catch {
    throw new Error('The database is in use. Stop the service before restoring.');
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

function replaceLive(live, incoming, hooks, lock, dataDir) {
  const stamp = Date.now();
  const sidecars = [live, `${live}-wal`, `${live}-shm`].filter((file) => existsSync(file));
  const moves = sidecars.map((file) => ({ from: file, to: `${file}.previous-${stamp}` }));
  if (moves.some((item) => existsSync(item.to))) {
    throw new Error('A previous restore file is still present.');
  }
  const moved = [];
  try {
    for (const item of moves) {
      renameSync(item.from, item.to);
      moved.push(item);
    }
    hooks?.afterPreserve?.();
    renameSync(incoming, live);
    hooks?.beforeVerify?.();
    assertDatabaseShape(live, lock, dataDir, 'restore');
  } catch (error) {
    restorePreserved(live, incoming, moved, stamp);
    throw error;
  }
}

function restorePreserved(live, incoming, moved, stamp) {
  if (!existsSync(incoming) && existsSync(live) && moved.length > 0) {
    const failed = `${live}.failed-${stamp}`;
    if (!existsSync(failed)) renameSync(live, failed);
  }
  for (const item of [...moved].reverse()) {
    if (!existsSync(item.from) && existsSync(item.to)) renameSync(item.to, item.from);
  }
}

function openOwned(file, lock, dataDir, role, options) {
  assertMaintenanceOwnership(lock, dataDir, role);
  return options === undefined ? new DatabaseSync(file) : new DatabaseSync(file, options);
}

function assertDatabaseShape(file, lock, dataDir, role) {
  const wal = `${file}-wal`;
  const shm = `${file}-shm`;
  const hadWal = existsSync(wal);
  const hadShm = existsSync(shm);
  const db = openOwned(file, lock, dataDir, role, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    if (!integrity || integrity.integrity_check !== 'ok') {
      throw new Error('Backup integrity check failed.');
    }
    for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
      const found = db.prepare(`PRAGMA table_info(${table})`).all()
        .sort((left, right) => left.cid - right.cid)
        .map((row) => row.name);
      if (found.join(',') !== columns.join(',')) {
        throw new Error('Backup is missing the expected database structure.');
      }
    }
  } finally {
    db.close();
    if (!hadWal) rmSync(wal, { force: true });
    if (!hadShm) rmSync(shm, { force: true });
  }
}

function databaseFile(dataDir) {
  return path.join(dataDir, 'brain.sqlite');
}

function directoryExists(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function sqlLiteral(filePath) {
  return `'${filePath.replaceAll("'", "''")}'`;
}

function wrap(error, fallback) {
  if (error instanceof Error && PUBLIC_ERRORS.has(error.message)) return error;
  return new Error(fallback);
}
