import { operatorError } from '../backup.js';
import { assertNodeSqlite } from '../nodeCompat.js';
import { resolveStorageConfig } from '../config.js';
import { newSecret, sha256 } from '../cryptoSecrets.js';
import { withMaintenanceLock } from '../maintenanceLock.js';
import { openStoreFromEnv } from '../store/open.js';

const PAIR_TTL_MS = 10 * 60 * 1000;

await assertNodeSqlite();
const storage = resolveStorageConfig(process.env);
if (storage.kind !== 'sqlite') {
  process.stderr.write('issue-pair-code requires STORAGE=sqlite and an absolute DATA_DIR.\n');
  process.exit(1);
}

let code = null;
try {
  code = withMaintenanceLock(storage.dataDir, 'admin', (lock) => {
    const store = openStoreFromEnv(process.env, lock, 'admin');
    const issued = newSecret();
    try {
      store.insertPairCode({ codeHash: sha256(issued), expiresAt: Date.now() + PAIR_TTL_MS });
    } finally {
      store.close();
    }
    return issued;
  });
} catch (error) {
  process.stderr.write(`${operatorError(error, 'Pairing code could not be stored.')}\n`);
  process.exit(1);
}
process.stderr.write('Single-use pairing code expires in 10 minutes and will not be shown again.\n');
process.stdout.write(`${code}\n`);
