# Database coordination

Every production process that opens `brain.sqlite` takes `DATA_DIR/brain.maintenance.lock` first. The lock file is not a second database and it is not deleted to recover a lock. Local tests do not prove Render.

## Processes that open the data file

| Process | Lock role | Opens `brain.sqlite` |
|---|---|---|
| `server/index.js` | `operate` | Yes, after the lock and after the production mount check |
| `server/scripts/restore.mjs` | `restore` | Yes, only after the lock, and only to replace the live file |
| `server/scripts/backup.mjs` | `backup` | Yes, for `VACUUM INTO` after the lock |
| `server/scripts/list-devices.mjs` | `admin` | Yes, read-only listing after the lock |
| `server/scripts/revoke-device.mjs` | `admin` | Yes, after the lock |
| `server/scripts/rotate-device.mjs` | `admin` | Yes, after the lock |
| `server/scripts/issue-pair-code.mjs` | `admin` | Yes, after the lock |

Tests call `openSqliteStore` on temporary directories. Those calls are not production processes. A `sqlite3` shell, or any other program that opens `brain.sqlite` directly, does not take this lock.

## Lock modes

The helper is `server/maintenance-lock.c`. The first acquire compiles it with `cc` into `server/build/maintenance-lock`. If `cc` is not available, the same protocol runs through `server/maintenance-lock.py`. If neither can start, the process stops. It does not fall open.

The helper takes non-blocking POSIX `fcntl` write locks and holds them until its stdin closes:

| Byte | Who takes it | Meaning |
|---|---|---|
| 0 | API `operate`, and restore | One normal-operation owner. A second API cannot start. |
| 1 | backup, device administration, and restore | One operator. Backup, restore, list, revoke, rotate, and pairing-code issue cannot overlap. |
| 0 and 1 | restore | Exclusive maintenance. The API and every operator stop. |

`operate` does not take byte 1, so one operator can run while the API is serving. Restore takes both bytes, so it cannot start while the API or an operator is alive, and the API cannot start during restore.

The helper records only `held`, `busy`, or `unreadable` in a temporary status file. The parent turns that into the existing public errors. Paths and SQL are not added.

A lock file whose contents are neither the `SRIILOCK1` header nor an older SQLite header is left byte for byte unchanged, and the process stops. An older SQLite lock file is locked in place and is not rewritten or deleted.

## What can run while the API is running

| Command | API running | Restore running | Another operator running |
|---|---|---|---|
| Backup | Allowed | Refused | Refused |
| List devices | Allowed | Refused | Refused |
| Revoke device | Allowed | Refused | Refused |
| Rotate device | Allowed | Refused | Refused |
| Issue pairing code | Allowed | Refused | Refused |
| Restore | Refused | Refused | Refused |
| Start the API | Refused (already running) | Refused | Allowed |

Restore and a second API are the commands that require the API to be stopped. Backup and device administration do not. They still refuse while restore is in progress, and only one of them runs at a time. A refusal does not replace `brain.sqlite`, does not overwrite a backup destination, and does not print a token or session text.

Backup uses `VACUUM INTO` after it holds the operator slot. That is a committed snapshot. It does not copy the live file, the WAL, or the shared-memory file over the live database.

SQLite still serializes API writes with an operator write. The maintenance lock is what stops restore from swapping the file underneath either of them. `BEGIN EXCLUSIVE` on `brain.sqlite` remains a secondary check inside restore. It is not the check that sees an idle API.

## Signals and failed startup

The API acquires the lock before it opens `brain.sqlite`. Shutdown closes the data file and then releases the lock. `SIGTERM` and `SIGINT` take that path. `SIGKILL` does not. The kernel closes the pipe to the helper, the helper exits, and the kernel drops the `fcntl` locks. The lock file stays, with the same inode.

A failed startup releases the helper when this process still owns it. A damaged lock file is not removed. Nothing in this protocol deletes `brain.maintenance.lock` because a pid looks dead or a process looks stuck.

## Recovery

1. See which command was refused. `Maintenance lock is held by another process` means a live owner still has the byte. Stop that owner with `SIGTERM` and wait until the process is gone. Do not delete the lock file.
2. Restore only after the API and every operator command have exited. `RESTORE_CONFIRM` must equal `DATA_DIR`. The steps and rollback are in `server/RESTORE_SAFETY.md`.
3. If the process is already gone and the next command still says the lock is held, the helper from that process has not exited yet. Wait, then retry. Do not delete the lock file.
4. If the message is `Maintenance lock could not be acquired` and no API, restore, or operator process is running, the lock file is damaged or the helper could not start. Move `brain.maintenance.lock` aside manually. Do not do that while a process might still hold it. The next start creates a new file when it can open the path. A missing `cc` and a missing `python3` produce this same message; install one of them, or run `cc -O2 -o server/build/maintenance-lock server/maintenance-lock.c` before start.
5. After a successful restore, start one API, check `GET /ready`, then remove leftover `brain.sqlite.previous-*` and `brain.sqlite.failed-*` files.

A lost phone is still `revoke-device.mjs` and a new pairing code. Restore does not mint tokens.

## Limits

- These checks used local processes. They were not run on a Render instance.
- The locks are advisory and local to one host. Keep the Render instance count at 1. Two machines that share a disk do not coordinate through this file.
- The official Node image may not include `cc` or `python3`. Without the helper, the API refuses to start. That is intentional.
- A program that opens `brain.sqlite` without this protocol can still write it. Do not point a raw SQLite client at the live file while the API is up.
- Operator commands must be able to open the lock file. A new lock file is mode `0600`.
