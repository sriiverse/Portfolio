import { backupDatabase, operatorError } from '../backup.js';
import { resolveStorageConfig } from '../config.js';
import { assertNodeSqlite } from '../nodeCompat.js';

await assertNodeSqlite();
const storage = resolveStorageConfig(process.env);
if (storage.kind !== 'sqlite') {
  process.stderr.write('backup requires STORAGE=sqlite and an absolute DATA_DIR.\n');
  process.exit(1);
}

const destination = process.argv[2];
if (!destination) {
  process.stderr.write('Usage: node scripts/backup.mjs <backup-file>\n');
  process.exit(1);
}

try {
  backupDatabase(storage.dataDir, destination);
} catch (error) {
  process.stderr.write(`${operatorError(error, 'Backup failed.')}\n`);
  process.exit(1);
}
process.stderr.write('Backup complete.\n');
