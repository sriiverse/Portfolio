# Final deployment checklist

Verification only. No application code was changed. Nothing was deployed. No production credential was issued. Disposable databases used for these checks were deleted afterward.

Local success does not prove that a Render disk is mounted or that Render delivers `SIGTERM` the same way.

## Recommendation

**NO-GO.**

Restore does not refuse a database that a running API process already has open. In a live check, `restore.mjs` exited 0, printed `Restore complete`, and replaced the on-disk session while the server was still running. `GET /ready` stayed `200`. The automatic guard is `BEGIN EXCLUSIVE` with a 500 ms busy timeout. An idle SQLite connection does not hold a lock, so that statement succeeds and the file is renamed underneath the process.

Stop the API before any restore. Do not treat the current guard as protection against a live process. Application code was left unchanged pending review.

## Verified checks

### 1. Backup uses `VACUUM INTO`

Pass. `server/scripts/backup.mjs` was run against a disposable SQLite directory. The `exec` path was traced. stderr contained `TRACE vacuum_into` and `Backup complete.` The backup file opened on its own and contained the committed session (`lastProject` `queryforge`). The command output did not contain the device token or the session note.

### 2. Restore into a disposable database

Pass. A second directory was seeded with a different session (`placementpro`). Restore with `RESTORE_CONFIRM` set to a different directory exited 1 and printed `RESTORE_CONFIRM must exactly equal DATA_DIR. Restore was not started.` The decoy session was still `placementpro`.

Restore with `RESTORE_CONFIRM` equal to that directory exited 0. The trace showed `TRACE begin_exclusive` and `TRACE vacuum_into`. The previous database file was kept under a `brain.sqlite.previous-` name.

### 3. Device and session preservation

Pass, on the disposable directory above. After restore:

- Device id `7d478fa2-9306-4ad2-9bf8-b42d370eff56` was present.
- Session count was 1.
- Session `lastProject` was `queryforge` and the note was the pre-backup value.
- The original token hash still resolved to that device id.

### 4. Restore into an active database

Fail. A third disposable directory held a session note `active-marker`. The API was started on it and reached `listening`. Restore was then run with `RESTORE_CONFIRM` set to that same directory.

- Exit status was 0.
- stderr was `Restore complete. Previous database files were kept beside the live database.`
- The process was still running.
- `GET /ready` returned 200.
- A new connection to the on-disk database read `verify-session`, the backup contents, in place of `active-marker`.

The unit test that holds `BEGIN EXCLUSIVE` in the same process still refuses restore. That is a different condition from an idle server.

### 5. `SIGTERM` during an active HTTP request

Pass. With `SHUTDOWN_TIMEOUT_MS=5000`, a real `POST /api/assistant/chat` was in flight (no chat access log yet). `SIGTERM` was sent. The chat response completed with HTTP 200 in 343 ms. The process logged `{"event":"shutdown","signal":"SIGTERM"}` and exited 0. The log did not contain the bearer token.

The process exited 3320 ms after the signal. The response itself was done in 343 ms. The remaining time was the client holding the HTTP connection after the body. That was still inside the 5000 ms limit. `closeIdleConnections()` runs when shutdown starts, so a socket that is busy at that moment and becomes idle afterward is not closed until the client drops it or the timeout fires.

After exit, a new connection took `BEGIN EXCLUSIVE` in 1 ms, so the server had released SQLite.

### 6. SQLite closure and exit within `SHUTDOWN_TIMEOUT_MS`

Pass, with the measurement below. A second process used `SHUTDOWN_TIMEOUT_MS=120` and another in-flight chat. `SIGTERM` aborted the chat. The process exited 1 in 127 ms. The 7 ms after the 120 ms timer is connection teardown and `process.exit`. The chat did not run to completion. A new connection then took `BEGIN EXCLUSIVE` immediately.

The default timeout, when `SHUTDOWN_TIMEOUT_MS` is unset, is `REQUEST_TIMEOUT_MS + 5000`, which is 17000 ms.

### 7. Device listing, revocation, and rotation

Pass, using the operator scripts on a stopped disposable database.

- `list-devices.mjs` exited 0 and printed one device, with a session count of 1. The JSON had no token field and no token hash. stdout and stderr did not contain the token or the session note.
- `rotate-device.mjs` exited 0 and printed one new 43-character token on stdout. stderr did not repeat it. The old token hash no longer resolved. The new hash resolved to the same device id. The session was still there.
- `revoke-device.mjs` exited 0 and printed `Device revoked.`
- A later rotate exited 1. The list then showed `revokedAt`.

### 8. Public administrative routes

Pass. Against the running API, with and without a valid bearer token:

| Route | Anonymous | Bearer |
|---|---|---|
| `POST /api/devices` | 404 | 404 |
| `POST /api/devices/revoke` | 404 | 404 |
| `POST /api/devices/rotate` | 404 | 404 |

There is no public list, revoke, or rotate route.

### 9. Production environment and Render settings

Pass for the local configuration rules. `loadRuntimeConfig` accepts the production set below and returns `storage.kind` `sqlite`, `DATA_DIR` `/var/data`, `storageVerify` `render-disk`, `HOST` `0.0.0.0`, `trustProxy` true, and `shutdownTimeoutMs` 17000.

Unset `PORT` resolves to 8787. An explicit `PORT=10000` resolves to 10000. On Render, leave `PORT` unset in the dashboard so the injected value is the one the process reads.

Startup is refused when any of these is missing:

- `STORAGE_VERIFY` — `Production requires STORAGE_VERIFY=render-disk...`
- `HOST` — `Production requires an explicit HOST...`
- `STORAGE=sqlite` — `Production requires explicit persistent storage...`

A production process pointed at a normal temporary directory with `STORAGE_VERIFY=render-disk` exited 1 before `listening` and printed `Production storage verification could not read the mount table. Refusing to start.` This machine has no `/proc/mounts`. That confirms the fail-closed path. It does not confirm a Render mount.

### 10. Node runtime and `node:sqlite`

Pass on this machine. `process.versions.node` is `26.12.1`. `nodeVersionOk` is true. `assertNodeSqlite()` completed and `DatabaseSync` is present. `server/package.json` requires `node` `>=22.13`. `VACUUM INTO` ran successfully through that API.

The Render image was not started.

## Regression tests

| Run | Result |
|---|---|
| `node --test tests/*.test.mjs` | 14 files passed, 0 failed |
| `node --test server/test/*.test.mjs`, run alone after the live checks | 40 passed, 0 failed |

One earlier API run overlapped the live servers and reported 39 passed, 1 failed. The failure was `ECONNRESET` in `shutdown finishes the current request, closes once, and ignores a second signal`. That test then passed in five consecutive runs of `server/test/shutdown.test.mjs`, and it passed again in the isolated 40-test run. It is not treated as a confirmed product defect.

## Unverified Render-specific checks

- The persistent disk is actually mounted at `/var/data` on a Render instance.
- `/proc/mounts` on that instance lists `/var/data` as its own mount point.
- `node:sqlite` and `VACUUM INTO` work in Render’s Node 22.13 image.
- Render sends `SIGTERM` and allows the process to exit inside the platform’s stop timeout.
- A proxy-held keep-alive connection delays shutdown only until `SHUTDOWN_TIMEOUT_MS`.
- The Render shell can run the operator scripts against the mounted disk.
- A backup file copied off the instance can be restored after a real stop.
- Instance count stays at 1 for the life of the disk.

## Render environment

Set these on the service. Do not set `PORT`. Do not set `BOOTSTRAP_PAIR_CODE` after the phone has paired. `RESTORE_CONFIRM` is not a server variable. Set it only in the shell command that runs restore, and only while the process is stopped.

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22.13.0` or newer |
| `STORAGE` | `sqlite` |
| `DATA_DIR` | `/var/data` |
| `STORAGE_VERIFY` | `render-disk` |
| `HOST` | `0.0.0.0` |
| `PORT` | unset |
| `TRUST_PROXY` | `1` |
| `CORS_ORIGINS` | empty |
| `BOOTSTRAP_PAIR_CODE` | unset after pairing |
| `MAX_CONCURRENT` | unset, or `2` |
| `REQUEST_TIMEOUT_MS` | unset, or `12000` |
| `SHUTDOWN_TIMEOUT_MS` | unset, or `17000` |

`DATA_DIR` and the disk mount path must be the same string.

## Persistent disk

| Setting | Value |
|---|---|
| Instances | 1 |
| Mount path | `/var/data` |
| `DATA_DIR` | `/var/data` |
| `STORAGE_VERIFY` | `render-disk` |

Startup reads `/proc/mounts` and continues only when `/var/data` is an exact mount point. A normal directory at that path is refused. One instance only: the disk attaches to a single instance, and this process is the only intended writer of `brain.sqlite`.

## Start command and health check

| Setting | Value |
|---|---|
| Root directory | repository root |
| Build command | empty |
| Start command | `node server/index.js` |
| Health check path | `/ready` |

`GET /ready` returns 200 only when the engine is loaded and SQLite answers `SELECT 1`. Otherwise it returns 503. The body has no filesystem path and no SQL error. `GET /health` is liveness only and does not report the database.

## Backup and recovery

From the repository root, with the service environment loaded:

```bash
node server/scripts/backup.mjs /tmp/brain-backup.sqlite
```

The destination must be a new absolute path outside `DATA_DIR`. The command uses `VACUUM INTO`, checks integrity, and requires the `devices`, `pair_codes`, and `sessions` tables. Copy the file off the instance. A copy left on the same disk is lost with the disk.

Before restore, stop the service and confirm the process has exited. The active-database guard did not do this for you in the live check.

```bash
RESTORE_CONFIRM=/var/data node server/scripts/restore.mjs /tmp/brain-backup.sqlite
```

`RESTORE_CONFIRM` must equal `DATA_DIR` exactly. The backup path must be outside `DATA_DIR`. Restore writes a new file, moves the current database aside as `brain.sqlite.previous-<timestamp>`, and then puts the new file in place. Check the service, then delete the `.previous-` files.

A wrong `RESTORE_CONFIRM` does not modify the live file. That check passed.

## Operator access

Use the Render shell for the one service. These commands are not HTTP routes. Shell access is the authentication boundary.

```bash
node server/scripts/list-devices.mjs
node server/scripts/revoke-device.mjs <deviceId>
node server/scripts/rotate-device.mjs <deviceId>
node server/scripts/issue-pair-code.mjs
```

The list shows `deviceId`, `createdAt`, `revokedAt`, and `sessionCount`. It does not show bearer tokens, token hashes, or session text. Rotation prints the new token once on stdout and keeps the device id and its sessions. Revoke makes the current token fail bearer authentication.

Lost or compromised phone:

1. List devices and copy the device id.
2. Revoke that id.
3. Issue a pairing code and pair the replacement phone.
4. Remove `BOOTSTRAP_PAIR_CODE` if it is still set.

The replacement phone gets a new device id. Sessions stay on the revoked device and are not transferred.

## What remains before a GO

The restore guard needs to detect a running server, not only a connection that currently holds an exclusive transaction. Until that is fixed and rechecked, do not restore while the API is up, and do not deploy on the assumption that the guard will stop that mistake.
