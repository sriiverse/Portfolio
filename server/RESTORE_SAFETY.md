# Restore safety

Deployment verification showed that `BEGIN EXCLUSIVE` on `brain.sqlite` does not detect an idle API. The API process can have the database open and still hold no transaction lock. Restore then replaced the file while that process kept running.

Restore and the API now share one maintenance lock. They cannot hold it at the same time. The lock is acquired before the data file is opened, and it is not a check of `brain.sqlite`.

## Protocol

The lock file is `DATA_DIR/brain.maintenance.lock`. It is not a second database. A helper holds POSIX `fcntl` write locks on that file until the parent closes the helper's stdin. Restore takes both lock bytes, so it cannot run beside the API or beside backup and device administration. The byte map, the command matrix, and recovery are in `server/DATABASE_COORDINATION.md`.

The API takes its byte before it opens `brain.sqlite` and holds it until shutdown. A second API fails with `Maintenance lock is held by another process. Refusing to continue.` Restore fails with that same error while the API is running, including when the API is idle.

If the process is killed, the kernel closes the pipe and releases the locks. The lock file stays on disk. Nothing deletes it to recover. A damaged lock file stops the process, and its bytes are left untouched. An operator who needs to clear one has to move it aside on purpose.

## Restore steps

Run this only from the repository root, with the service environment loaded. The API must be stopped. The command refuses if it is not.

```bash
node server/scripts/backup.mjs /tmp/brain-backup.sqlite
# stop the service and confirm the process has exited
RESTORE_CONFIRM=/var/data node server/scripts/restore.mjs /tmp/brain-backup.sqlite
```

`RESTORE_CONFIRM` must be exactly `DATA_DIR`. The backup path must be absolute and outside `DATA_DIR`. The destination file for a backup must not already exist.

After the maintenance lock is held, restore:

1. Runs `PRAGMA integrity_check` on the backup.
2. Requires `devices`, `pair_codes`, and `sessions` with the columns the API writes: device id and token hash, pairing-code hash and expiry, and the session snapshot.
3. Writes `brain.sqlite.incoming` with `VACUUM INTO`, then checks that file the same way.
4. Tries `BEGIN EXCLUSIVE` on the live data file. This is a second check for a writer that does not hold the maintenance lock. It is not the check that stops the API. The API is already excluded by the maintenance lock.
5. Moves `brain.sqlite` and any WAL sidecar to `brain.sqlite.previous-<timestamp>`.
6. Moves the incoming file into place and checks it again.

Device ids, token hashes, pairing-code rows, and session snapshots are copied by `VACUUM INTO`. They are not regenerated.

## Rollback

The previous database stays at the `brain.sqlite.previous-<timestamp>` name until the replacement has passed its integrity and schema checks.

- A failure before that rename deletes `brain.sqlite.incoming` and leaves the live file where it was.
- A failure after the live file has been moved aside moves the previous file back.
- A failure after the incoming file is in place moves that file to `brain.sqlite.failed-<timestamp>` and moves the previous file back.

`.previous-*` and `.failed-*` files are not deleted by the command. Remove them after the restarted API is healthy.

If `RESTORE_CONFIRM` does not match, restore does not take the lock and does not change the directory.

## Recovery

1. Stop the service. `SIGTERM` releases the lock. If the process is already gone, the lock is free even though `brain.maintenance.lock` is still there.
2. Confirm the process is gone before restore.
3. Restore with `RESTORE_CONFIRM` set to the same string as `DATA_DIR`.
4. Start one instance. A second instance must fail before it opens `brain.sqlite`.
5. Check `GET /ready`, then remove leftover `.previous-*` and `.failed-*` files.

If startup or restore says the maintenance lock could not be acquired, and no API or restore process is running, the lock file itself is damaged. Move `brain.maintenance.lock` aside manually. Do not delete it as a routine step, and do not delete it while a process might still hold it. The next start creates a new lock when it can open the path.

A lost or compromised phone is still recovered with `revoke-device.mjs` and a new pairing code. Restore does not mint tokens.

## Limitations

- This was verified with local processes. It was not run on a Render instance.
- The maintenance lock is a POSIX `fcntl` record lock held by the helper in `server/maintenance-lock.c`, not a SQLite transaction on `brain.sqlite`. The idle API is excluded because it holds byte 0 for its whole life.
- Advisory locks are for a local disk and one host. They are not a lock across machines. Keep the Render instance count at 1.
- A sqlite client that opens `brain.sqlite` directly does not take the maintenance lock. Stop the API before restore anyway. The extra `BEGIN EXCLUSIVE` check refuses when that client holds a write lock. It does not see every idle reader.
- Backup, list, revoke, rotate, and pairing-code issue take the operator byte. They can run while the API is up. They cannot run during restore or while another operator command holds that byte. See `server/DATABASE_COORDINATION.md`.
- A damaged maintenance lock is not removed automatically.
- A backup copied onto the same Render disk does not survive loss of that disk.
