import { operatorError } from '../backup.js';
import { resolveStorageConfig } from '../config.js';
import { withMaintenanceLock } from '../maintenanceLock.js';
import { assertNodeSqlite } from '../nodeCompat.js';
import { isUnpredictableSessionId } from '../sessions.js';
import { openStoreFromEnv } from '../store/open.js';

await assertNodeSqlite();
const storage = resolveStorageConfig(process.env);
if (storage.kind !== 'sqlite') {
  process.stderr.write('revoke-device requires STORAGE=sqlite and an absolute DATA_DIR.\n');
  process.exit(1);
}

const deviceId = process.argv[2];
if (!isUnpredictableSessionId(deviceId || '')) {
  process.stderr.write('Usage: node scripts/revoke-device.mjs <deviceId>\n');
  process.exit(1);
}

let revoked = false;
try {
  revoked = withMaintenanceLock(storage.dataDir, 'admin', (lock) => {
    const store = openStoreFromEnv(process.env, lock, 'admin');
    try {
      return store.revokeDevice(deviceId.toLowerCase());
    } finally {
      store.close();
    }
  });
} catch (error) {
  process.stderr.write(`${operatorError(error, 'Device was not revoked.')}\n`);
  process.exit(1);
}
if (!revoked) {
  process.stderr.write('Device was not revoked.\n');
  process.exit(1);
}
process.stderr.write('Device revoked.\n');
