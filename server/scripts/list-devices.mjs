import { operatorError } from '../backup.js';
import { resolveStorageConfig } from '../config.js';
import { withMaintenanceLock } from '../maintenanceLock.js';
import { assertNodeSqlite } from '../nodeCompat.js';
import { openStoreFromEnv } from '../store/open.js';

await assertNodeSqlite();
const storage = resolveStorageConfig(process.env);
if (storage.kind !== 'sqlite') {
  process.stderr.write('list-devices requires STORAGE=sqlite and an absolute DATA_DIR.\n');
  process.exit(1);
}

let devices = null;
try {
  devices = withMaintenanceLock(storage.dataDir, 'admin', (lock) => {
    const store = openStoreFromEnv(process.env, lock, 'admin');
    try {
      return store.listDevices();
    } finally {
      store.close();
    }
  });
} catch (error) {
  process.stderr.write(`${operatorError(error, 'Device list failed.')}\n`);
  process.exit(1);
}
if (!devices) {
  process.stderr.write('Device list failed.\n');
  process.exit(1);
}
process.stdout.write(`${JSON.stringify(devices, null, 2)}\n`);
