import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, readFileSync, renameSync, rmSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROLES = new Set(['operate', 'backup', 'admin', 'restore']);
const BUSY = 'Maintenance lock is held by another process. Refusing to continue.';
const UNAVAILABLE = 'Maintenance lock could not be acquired. Refusing to continue.';
export const LOCK_OWNERSHIP_ERROR = 'Maintenance lock ownership could not be proved.';

const owners = new WeakMap();

let helperCommand;

/**
 * Cross-process maintenance lock.
 *
 * `brain.maintenance.lock` is not a data store. A helper compiled from
 * `maintenance-lock.c` (or `maintenance-lock.py` when a compiler is absent)
 * holds POSIX `fcntl` write locks until its stdin closes. The kernel releases
 * those locks when the helper exits, including after SIGKILL closes the pipe.
 * This module never deletes the lock file.
 *
 * Byte 0 is the API instance slot (`operate` and `restore`).
 * Byte 1 is the operator slot (`backup`, `admin`, and `restore`).
 */
export function maintenanceLockPath(dataDir) {
  return path.join(dataDir, 'brain.maintenance.lock');
}

export function acquireMaintenanceLock(dataDir, role) {
  if (!ROLES.has(role) || typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) {
    throw new Error(UNAVAILABLE);
  }
  const command = resolveHelperCommand();
  if (!command) throw new Error(UNAVAILABLE);

  const statusPath = path.join(tmpdir(), `srii-lock-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.status`);
  const helper = spawn(command[0], [...command.slice(1), maintenanceLockPath(dataDir), role, statusPath], {
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  helper.stdin.on('error', () => {});
  helper.on('error', () => {});

  let released = false;
  let record = null;
  helper.on('exit', () => {
    if (record && !record.released) record.released = true;
    if (!released) {
      process.stderr.write(`${UNAVAILABLE}\n`);
      process.exit(1);
    }
  });

  const status = readStatus(statusPath);
  if (status !== 'held') {
    released = true;
    finishHelper(helper, statusPath);
    throw new Error(status === 'busy' ? BUSY : UNAVAILABLE);
  }

  record = {
    dataDir: path.resolve(dataDir),
    role,
    released: false,
  };
  const handle = {
    release() {
      if (record.released) return;
      released = true;
      record.released = true;
      finishHelper(helper, statusPath);
    },
  };
  owners.set(handle, record);
  return handle;
}

/**
 * Production SQLite opens must present the handle returned by
 * `acquireMaintenanceLock` for this directory and role. A lookalike object,
 * a released handle, or a handle for another directory or role is rejected.
 * The check does not open or create the database.
 */
export function assertMaintenanceOwnership(lock, dataDir, role) {
  const record = lock && typeof lock === 'object' ? owners.get(lock) : undefined;
  if (!record || record.released || record.role !== role) throw new Error(LOCK_OWNERSHIP_ERROR);
  if (typeof dataDir !== 'string' || path.resolve(dataDir) !== record.dataDir) {
    throw new Error(LOCK_OWNERSHIP_ERROR);
  }
}

export function withMaintenanceLock(dataDir, role, fn) {
  const lock = acquireMaintenanceLock(dataDir, role);
  try {
    return fn(lock);
  } finally {
    lock.release();
  }
}

function binaryIsCurrent(bin, source) {
  try {
    return existsSync(bin) && statSync(bin).mtimeMs >= statSync(source).mtimeMs;
  } catch {
    return false;
  }
}

function resolveHelperCommand() {
  if (helperCommand) return helperCommand;
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const source = path.join(dir, 'maintenance-lock.c');
  const binDir = path.join(dir, 'build');
  const bin = path.join(binDir, 'maintenance-lock');
  if (binaryIsCurrent(bin, source)) {
    helperCommand = [bin];
    return helperCommand;
  }
  const sentinel = `${bin}.compiling`;
  let compiling = false;
  try {
    mkdirSync(binDir, { recursive: true });
    writeFileSync(sentinel, String(process.pid), { flag: 'wx' });
    compiling = true;
  } catch { /* another process is compiling */ }
  if (!compiling) {
    const view = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !binaryIsCurrent(bin, source)) {
      Atomics.wait(view, 0, 0, 20);
    }
    if (existsSync(bin)) {
      helperCommand = [bin];
      return helperCommand;
    }
    return null;
  }
  const tmp = path.join(binDir, `maintenance-lock.${process.pid}`);
  try {
    execFileSync('cc', ['-O2', '-o', tmp, source], { stdio: 'ignore' });
    renameSync(tmp, bin);
    helperCommand = [bin];
    return helperCommand;
  } catch {
    rmSync(tmp, { force: true });
  } finally {
    rmSync(sentinel, { force: true });
  }
  const python = path.join(dir, 'maintenance-lock.py');
  const probe = spawnSync('python3', ['-c', 'import fcntl'], { stdio: 'ignore' });
  if (probe.status === 0) {
    helperCommand = ['python3', python];
    return helperCommand;
  }
  return null;
}

function readStatus(statusPath) {
  const view = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const text = readStatusFile(statusPath);
    if (text === 'held' || text === 'busy' || text === 'unreadable') return text;
    Atomics.wait(view, 0, 0, 5);
  }
  return readStatusFile(statusPath);
}

function finishHelper(helper, statusPath) {
  const current = readStatusFile(statusPath);
  if (current === 'busy' || current === 'unreadable') {
    rmSync(statusPath, { force: true });
    return;
  }
  try {
    const stdin = helper.stdin;
    const handle = stdin?._handle;
    if (handle && typeof handle.fd === 'number') {
      const fd = handle.fd;
      // Detach before the raw close. closeSync makes the helper observe EOF
      // without waiting for the event loop. Leaving the libuv handle attached
      // makes a later uv_close shut whatever descriptor reused this number,
      // including the next child process's stderr.
      stdin._handle = null;
      stdin.destroyed = true;
      closeSync(fd);
    }
  } catch { /* the pipe is already closed */ }
  const view = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (readStatusFile(statusPath) === 'released') break;
    Atomics.wait(view, 0, 0, 5);
  }
  if (readStatusFile(statusPath) !== 'released') {
    try { process.kill(helper.pid, 'SIGTERM'); } catch { /* already exited */ }
  }
  rmSync(statusPath, { force: true });
}

function readStatusFile(statusPath) {
  try {
    return readFileSync(statusPath, 'utf8').split('\n')[0].trim();
  } catch {
    return '';
  }
}
