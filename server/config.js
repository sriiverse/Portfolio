import net from 'node:net';
import path from 'node:path';

/**
 * Production refuses to boot unless persistent storage is named explicitly.
 * A missing DATA_DIR must not fall back to memory or to a relative folder.
 */
export function resolveStorageConfig(env) {
  const production = env.NODE_ENV === 'production';
  const storage = String(env.STORAGE || '').trim().toLowerCase();

  if (production) {
    if (storage !== 'sqlite') {
      throw new Error(
        'Production requires explicit persistent storage: set STORAGE=sqlite and DATA_DIR to an absolute path on a persistent disk.',
      );
    }
    return { kind: 'sqlite', dataDir: assertAbsoluteDataDir(env.DATA_DIR), production: true };
  }

  if (!storage || storage === 'memory') {
    return { kind: 'memory', production: false };
  }
  if (storage === 'sqlite') {
    return { kind: 'sqlite', dataDir: assertAbsoluteDataDir(env.DATA_DIR), production: false };
  }
  throw new Error('STORAGE must be sqlite or memory.');
}

function assertAbsoluteDataDir(dataDir) {
  if (typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) {
    throw new Error('DATA_DIR must be an explicit absolute path to persistent storage.');
  }
  return dataDir;
}

export const RENDER_DISK_VERIFY = 'render-disk';

/**
 * Production must name the Render disk check. Unset, skip, and unknown
 * values all refuse to start. The mount table is read later, before SQLite opens.
 */
export function resolveStorageVerify(env) {
  const mode = env.STORAGE_VERIFY;
  if (mode == null || mode === '') {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        'Production requires STORAGE_VERIFY=render-disk. DATA_DIR must be the mounted Render disk. Directory existence is not accepted.',
      );
    }
    return null;
  }
  if (mode !== RENDER_DISK_VERIFY) {
    throw new Error(
      'STORAGE_VERIFY must be render-disk. Other values are rejected so persistence cannot be skipped.',
    );
  }
  return RENDER_DISK_VERIFY;
}

/**
 * Local development binds loopback unless HOST is set.
 * Production has no default: the operator names the bind address.
 * Render and similar platforms need HOST=0.0.0.0, written in the environment on purpose.
 */
export function resolveHost(env) {
  const production = env.NODE_ENV === 'production';
  const raw = env.HOST;
  if (raw == null || raw === '') {
    if (production) {
      throw new Error(
        'Production requires an explicit HOST. Set HOST=0.0.0.0 when the platform routes traffic into the container. Loopback is not assumed.',
      );
    }
    return '127.0.0.1';
  }
  if (typeof raw !== 'string' || raw !== raw.trim() || !isBindHost(raw)) {
    throw new Error('HOST must be an IP address or hostname with no scheme, port, or whitespace.');
  }
  return raw;
}

const HOSTNAME = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;

function isBindHost(value) {
  if (net.isIP(value) !== 0) return true;
  return HOSTNAME.test(value);
}

export function loadRuntimeConfig(env) {
  const storage = resolveStorageConfig(env);
  const port = env.PORT == null || env.PORT === '' ? 8787 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535.');
  }
  const host = resolveHost(env);
  const storageVerify = resolveStorageVerify(env);
  const maxConcurrent = positiveInt(env.MAX_CONCURRENT, 2, 'MAX_CONCURRENT');
  const requestTimeoutMs = positiveInt(env.REQUEST_TIMEOUT_MS, 12_000, 'REQUEST_TIMEOUT_MS');
  const shutdownTimeoutMs = positiveInt(
    env.SHUTDOWN_TIMEOUT_MS,
    requestTimeoutMs + 5_000,
    'SHUTDOWN_TIMEOUT_MS',
  );
  const corsOrigins = String(env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return {
    storage,
    host,
    port,
    storageVerify,
    maxConcurrent,
    requestTimeoutMs,
    shutdownTimeoutMs,
    corsOrigins,
    trustProxy: env.TRUST_PROXY === '1',
  };
}

function positiveInt(value, fallback, label) {
  if (value == null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return parsed;
}
