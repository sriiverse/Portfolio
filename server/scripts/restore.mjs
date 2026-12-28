import { operatorError, restoreDatabase } from '../backup.js';
import { resolveStorageConfig } from '../config.js';
import { assertNodeSqlite } from '../nodeCompat.js';

await assertNodeSqlite();
const storage = resolveStorageConfig(process.env);
if (storage.kind !== 'sqlite') {
  process.stderr.write('restore requires STORAGE=sqlite and an absolute DATA_DIR.\n');
  process.exit(1);
}

const backupPath = process.argv[2];
if (!backupPath) {
  process.stderr.write('Usage: RESTORE_CONFIRM="$DATA_DIR" node scripts/restore.mjs <backup-file>\n');
  process.exit(1);
}

try {
  restoreDatabase({
    dataDir: storage.dataDir,
    backupPath,
    confirm: process.env.RESTORE_CONFIRM,
  });
} catch (error) {
  process.stderr.write(`${operatorError(error, 'Restore failed.')}\n`);
  process.exit(1);
}
process.stderr.write('Restore complete. Previous database files were kept beside the live database.\n');
