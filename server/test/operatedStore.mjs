import { mkdirSync } from 'node:fs';
import { acquireMaintenanceLock } from '../maintenanceLock.js';
import { openSqliteStore } from '../store/sqlite.js';

/**
 * Test fixture. Acquires the API operate lock and releases it when the store
 * closes. Production code passes its own handle into `openSqliteStore`.
 */
export function openOperatedStore(dataDir, operation = 'operate') {
  mkdirSync(dataDir, { recursive: true });
  const lock = acquireMaintenanceLock(dataDir, operation);
  try {
    const store = openSqliteStore(dataDir, lock, operation);
    const closeStore = store.close.bind(store);
    let released = false;
    store.close = () => {
      try {
        closeStore();
      } finally {
        if (!released) {
          released = true;
          lock.release();
        }
      }
    };
    return store;
  } catch (error) {
    lock.release();
    throw error;
  }
}
