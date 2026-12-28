import { operatorError } from '../backup.js';
import { resolveStorageConfig } from '../config.js';
import { withMaintenanceLock } from '../maintenanceLock.js';
import { assertNodeSqlite } from '../nodeCompat.js';
import { isUnpredictableSessionId } from '../sessions.js';
import { openStoreFromEnv } from '../store/open.js';

await assertNodeSqlite();
const storage = resolveStorageConfig(process.env);
if (storage.kind !== 'sqlite') {
  process.stderr.write('rotate-device requires STORAGE=sqlite and an absolute DATA_DIR.\n');
  process.exit(1);
}

const deviceId = process.argv[2];
if (!isUnpredictableSessionId(deviceId || '')) {
  process.stderr.write('Usage: node scripts/rotate-device.mjs <deviceId>\n');
  process.exit(1);
}

let token = null;
try {
  token = withMaintenanceLock(storage.dataDir, 'admin', (lock) => {
    const store = openStoreFromEnv(process.env, lock, 'admin');
    try {
      const rotated = store.rotateDevice(deviceId.toLowerCase());
      return rotated ? rotated.deviceToken : null;
    } finally {
      store.close();
    }
  });
} catch (error) {
  process.stderr.write(`${operatorError(error, 'Device was not rotated.')}\n`);
  process.exit(1);
}
if (!token) {
  process.stderr.write('Device was not rotated.\n');
  process.exit(1);
}
process.stderr.write('Previous device token no longer works. The new token is printed once.\n');
process.stdout.write(`${token}\n`);
