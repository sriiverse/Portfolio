import { resolveStorageConfig } from '../config.js';
import { createMemoryStore } from './memory.js';
import { openSqliteStore } from './sqlite.js';

export function openStoreFromEnv(env, lock, operation) {
  return openStore(resolveStorageConfig(env), lock, operation);
}

export function openStore(storage, lock, operation) {
  if (storage.kind !== 'sqlite') return createMemoryStore();
  return openSqliteStore(storage.dataDir, lock, operation);
}
