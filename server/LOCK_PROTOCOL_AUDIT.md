# Lock protocol audit

Read-only audit of the POSIX `fcntl` maintenance lock. No implementation files were changed. This was run on this Mac. It is not a Render test and it is not a deployment decision.

The lock file is `DATA_DIR/brain.maintenance.lock`. The process that owns the `fcntl` record locks is the helper, not the API or the operator script. The parent holds the helper's stdin pipe open for the whole operation. `F_GETLK` on this machine reports the helper pid.

| Role | Bytes | Owner while the operation runs |
|---|---|---|
| API `operate` | 0 | Helper spawned by `server/index.js` |
| Backup | 1 | Helper spawned inside `backupDatabase` |
| Device administration | 1 | Helper spawned by list, revoke, rotate, and pairing-code issue |
| Restore | 0 and 1 | Helper spawned inside `restoreDatabase` |

Byte 0 and byte 1 are exclusive and non-blocking. A conflict returns `busy` and the caller refuses. Nothing in the protocol deletes the lock file.

## What was inspected

- `server/maintenanceLock.js`, `server/maintenance-lock.c`, `server/maintenance-lock.py`
- `server/index.js` and `server/shutdown.js`
- `server/backup.js` and `server/scripts/{backup,restore,list-devices,revoke-device,rotate-device,issue-pair-code}.mjs`
- `server/store/open.js`, `server/store/sqlite.js`, `server/nodeCompat.js`, `server/storageVerify.js`
- `server/test/coordination.test.mjs`, `server/test/restore-lock.test.mjs`, and `server/DATABASE_COORDINATION.md`

`openSqliteStore` is the only function that opens `brain.sqlite`. It does not take the lock itself. Every production caller takes the lock before calling it. Tests open temporary databases directly. `nodeCompat.js` opens `:memory:` only. The mount check reads mount data, not SQLite. The Digital Brain tree does not reference `brain.sqlite`. Memory storage does not open SQLite and does not take this lock.

## Helper semantics

Both helpers were invoked directly. In this tree `acquireMaintenanceLock` uses `server/build/maintenance-lock` when that binary is newer than or as new as `maintenance-lock.c`. The Python script is the fallback when `cc` cannot produce a binary and `python3` can import `fcntl`. This audit did not hide the binary, so the Node wrapper's Python fallback was not the path under test. The script was tested on its own, and against the C helper.

| Behavior | C helper | Python helper | Observed |
|---|---|---|---|
| `operate` | `F_SETLK` write lock, byte 0 | `fcntl.lockf(LOCK_EX\|LOCK_NB)` length 1 at byte 0 | Same. CPython `lockf` is `F_SETLK`. |
| `backup` and `admin` | Byte 1 | Byte 1 | Same |
| `restore` | Bytes 0 and 1 | Bytes 0 and 1 | Same |
| Conflict | Status `busy`, exit 2, no byte left behind | Status `busy`, exit 2 | Same, including C against Python in both directions |
| Bad header | Status `unreadable`, file bytes and inode unchanged | Same | `not a database` left unchanged for both |
| Older `SQLite format 3` header | Locked in place, bytes unchanged | Same | Both |
| New file | `SRIILOCK1\n`, mode `0600` | Same | Both |
| Unknown role | Exit 3, no status file, no lock | Same | Both |
| Unreadable path (`chmod 000`) | Exit 3, header unchanged | Same | Both |
| Release | Stdin EOF, then `close` of the lock fd | Stdin EOF, then `close` in `finally` | Both free the bytes and leave the file |
| `SIGKILL` of the helper | Kernel drops both bytes, inode unchanged | Same | Both |
| `SIGKILL` of the parent | Pipe EOF, helper exits, byte freed, inode unchanged | Same | Both |

`operate` does not take byte 1, so one operator can hold byte 1 while the API holds byte 0. Restore needs both, so it conflicts with the API and with any operator.

## Lifetime, inheritance, and death

The helper opens the lock file after it starts. `lsof` on a held lock showed one descriptor, fd 3, in the helper only. The API pid was not in that list. `F_GETLK` named the helper pid.

The parent does not own the record lock, so closing unrelated descriptors in the parent cannot release it. POSIX releases a process's locks on a file when that process closes any descriptor for the file. The helper keeps its one descriptor until stdin reaches EOF, or until the process dies. The helper does not fork or exec. The open does not set `O_CLOEXEC`. That does not matter for the current helper because the fd never crosses `fork` or `exec`.

| Event | Result in this audit |
|---|---|
| Parent closes the helper stdin | Helper writes `released`, both bytes free, file remains |
| `SIGKILL` the API (pid 19444) | Helper pid 19445 exited, both bytes free, same inode |
| `SIGKILL` a Node `operate` helper | Byte 0 free, lock file remains, parent exits 1 with `Maintenance lock could not be acquired. Refusing to continue.` |
| `SIGKILL` a C or Python restore helper | Both bytes free, same inode |
| Failed API startup on `not a database` | Exit 1, same message, `brain.sqlite` was not created, lock bytes unchanged |

Shutdown closes the store and then releases the helper. `SIGTERM` and `SIGINT` use that path. `SIGKILL` does not run it. The kernel closes the pipe, the helper exits, and the kernel drops the locks. The file is not removed.

Helper death drops the kernel lock immediately. The parent exits once its event loop sees the helper exit. A synchronous section already running can still be inside that call for the rest of the turn. Ending that window requires killing the helper, which is the same local privilege as opening the database directly.

## Races and production openers

25 concurrent admin/backup pairs for the C helper had one winner and no pair where both recorded `held`. The same 25 pairs for Python behaved the same way. 25 backup/restore pairs for each helper never both held. After each restore-side `SIGKILL`, both bytes were free.

With a C restore helper already holding both bytes:

| Command | Result | Live database |
|---|---|---|
| `backup.mjs` | Exit 1, `Maintenance lock is held by another process. Refusing to continue.` | Bytes unchanged, destination not created |
| `restore.mjs` | Same refusal | Bytes unchanged |
| `list-devices.mjs`, `revoke-device.mjs`, `rotate-device.mjs`, `issue-pair-code.mjs` | Same refusal, empty stdout | `brain.sqlite` was not created |
| Node `acquireMaintenanceLock(..., 'backup')` | Throws the same public error | Bytes unchanged |

`backup.mjs` and `restore.mjs` do not open SQLite themselves. They call `backupDatabase` and `restoreDatabase`. Those functions check the path, the confirm string, and whether the file exists before the lock. Those checks do not open the live database. The `DatabaseSync` open, `VACUUM INTO`, and the live-file replacement happen only after the lock is held, and `finally` releases it. If the database or the backup file is missing, the script exits before the lock for that reason. That path does not replace a database.

The API acquires `operate` after the mount check and before `openStore`. An unreadable lock exits before any `brain.sqlite` file is created.

No operator script opens `brain.sqlite` outside `withMaintenanceLock` or `backupDatabase` / `restoreDatabase`.

## Documentation

`server/DATABASE_COORDINATION.md` matches the code: byte map, command matrix, signal behavior, and the rule that the lock file is not deleted. One wording detail is easy to misread. The helper writes `held`, `busy`, or `unreadable` to a temporary status file. It does not print those words on its own stdout. The parent maps them to the existing public errors.

## Residual limits

These are properties of the protocol, not failures of the checks above.

- The locks are advisory and local to one host. Two machines on one disk do not coordinate.
- A program that opens `brain.sqlite` without this protocol is not stopped. `openSqliteStore` will not stop a future caller that forgets the lock. The current production entry points do not do that.
- Without `cc` and without `python3`, acquire fails closed.
- This audit did not run on Render.

## Verdict

**GO** for the lock protocol.

Both helpers implement the same byte ownership. The lock is held by the helper for the whole operation and is released on orderly stdin close, parent death, and helper death. Malformed lock files fail closed and are left in place. Backup and restore do not both proceed. Two operators do not both proceed. Every current production opener takes the lock before it opens `brain.sqlite`, and the API does not open that file before the lock. This is not a deployment approval.
