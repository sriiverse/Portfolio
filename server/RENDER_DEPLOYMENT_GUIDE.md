# Render deployment guide

Controlled first deployment for the Digital Brain HTTP API. This guide was written from the server code and from local tests. Nothing in this repository was deployed, and Render was not contacted.

Local regression on this workspace, Node `v26.12.1`:

- API: 58 passed, 0 failed (`node --test server/test/*.test.mjs`)
- Digital Brain: 14 passed, 0 failed (`node --test tests/*.test.mjs`)

`node:sqlite` `DatabaseSync` works on that local runtime without an experimental flag. This Mac has no `/proc/mounts`. A production boot here fails closed at the disk check and does not listen. That local failure is the expected guard, not a Render result.

## Service creation

Create one Web Service from this repository. Use the Node environment. Do not set the root directory to `server/`.

`server/app.js` imports `../src/assistant/engine.js`. The brain is not inside `server/`. The start process must be able to read both trees. ESM resolution follows the file location, so the start command below is run with the repository root as the working directory.

| Render setting | Value |
|---|---|
| Service type | Web Service |
| Environment | Node |
| Root directory | repository root (leave the root-directory field empty) |
| Build command | empty |
| Start command | `node server/index.js` |
| Health check path | `/ready` |
| Instance count | 1 |
| Autoscaling | off |
| Persistent disk mount path | `/var/data` |

There are no npm dependencies in the root `package.json` or in `server/package.json`. An empty build command is correct. If the dashboard will not save an empty build, `npm install` from the repository root installs nothing.

Do not use `npm start` from the repository root. The root package has no start script. `server/package.json` has `node index.js`, which is the wrong command when the working directory is the repository root.

Do not commit `server/build/maintenance-lock`. That binary is gitignored and, on this Mac, it is a macOS executable. Render must obtain its own helper at boot (see limitations).

## Node version

The process imports `node:sqlite` and requires `DatabaseSync`. `server/nodeCompat.js` rejects anything older than Node 22.13. The start command does not pass `--experimental-sqlite`.

The root `package.json` has no `engines` field. Render will not see `server/package.json` when the root directory is the repository root. Set the version explicitly:

| Variable | Value |
|---|---|
| `NODE_VERSION` | `22.13.0` or any newer Node that still provides unflagged `node:sqlite` |

This workspace ran the suites on Node `v26.12.1` only. A Render Node 22 image was not booted here.

## Environment variables

`PORT` is not in this table on purpose. Render injects `PORT`. Do not set `PORT` in the dashboard. A fixed value would replace the injected port, and the platform health check would miss the process. When `PORT` is absent the code uses 8787, which is the local default and the wrong port on Render.

`TRUST_PROXY` is on only when the value is the single character `1`. `true`, `yes`, and an empty value leave it off.

`RESTORE_CONFIRM` is not a standing variable. Set it only for a restore command, and only as an exact character match of `DATA_DIR`.

| Variable | Required | Value | Role |
|---|---|---|---|
| `NODE_VERSION` | Yes | `22.13.0` or newer with unflagged `node:sqlite` | Runtime. Not read by application code. |
| `NODE_ENV` | Yes | `production` | Refuses memory storage, a missing `HOST`, and a missing disk check. |
| `STORAGE` | Yes | `sqlite` | Production rejects every other value, including an empty one. |
| `DATA_DIR` | Yes | `/var/data` | Absolute path. Must be the disk mount, not a subdirectory of it. |
| `STORAGE_VERIFY` | Yes | `render-disk` | Production rejects unset, `skip`, and any other string. |
| `HOST` | Yes | `0.0.0.0` | Production has no default bind address. Loopback is not assumed. |
| `TRUST_PROXY` | Yes | `1` | Uses the first `X-Forwarded-For` hop for rate limits. |
| `CORS_ORIGINS` | No | empty | The phone client is not a browser. Empty sends no allow-origin. The API never sends `*`. |
| `BOOTSTRAP_PAIR_CODE` | No | unset | Prefer the issue script. A value here is a 256-bit secret in the environment. |
| `MAX_CONCURRENT` | No | unset (default 2) | Extra generations receive `429`. |
| `REQUEST_TIMEOUT_MS` | No | unset (default 12000) | Chat timeout. |
| `SHUTDOWN_TIMEOUT_MS` | No | unset (default request timeout plus 5 seconds) | `SIGTERM` wait before the process exits. |

## Persistent disk

Attach one disk to this service.

| Disk setting | Value |
|---|---|
| Mount path | `/var/data` |
| `DATA_DIR` | `/var/data` |

The strings must match. Startup reads `/proc/mounts` and continues only when that path is its own mount point. The container root, a normal directory, and a path that merely exists are rejected. The process exits before it creates `brain.sqlite`. The error text does not include the path.

`/var/data/` with a trailing slash is not the same string as `/var/data` for `RESTORE_CONFIRM`. Use `/var/data` in both the mount path and `DATA_DIR`.

The live files on that disk are `brain.sqlite` (WAL) and `brain.maintenance.lock`. Do not delete the lock file to clear a failed boot.

## Health check

Set the platform health check path to `/ready`.

`GET /ready` runs `SELECT 1` through the open store. Success is HTTP 200:

```json
{ "ready": true, "engine": "available", "database": "available" }
```

Failure is HTTP 503. `ready` is false, and `database` is `unavailable` when SQLite does not answer. The body has no path and no database error.

`GET /health` is liveness only. Success is HTTP 200:

```json
{ "status": "ok", "engine": "available" }
```

It does not touch SQLite. Do not point the Render health check at `/health`.

## What was checked locally

| Check | Result |
|---|---|
| Start command from the repository root | `node server/index.js`. The engine import is `src/assistant/engine.js`, which is present. |
| Node and `node:sqlite` | Local `v26.12.1` loads `DatabaseSync` with no experimental flag. Versions below 22.13 are rejected in code. |
| Injected `PORT` | `loadRuntimeConfig` uses `PORT` when it is an integer from 1 to 65535. Host tests reject `0`, non-integers, and values above 65535. Leaving it unset selects 8787, so the dashboard must not set it and Render must inject it. |
| `HOST=0.0.0.0` | Production config accepts it. A listener test bound `0.0.0.0`. Production startup with an empty `HOST` exits before listen. |
| `TRUST_PROXY` | Only `TRUST_PROXY=1` enables it. The client address is the first `X-Forwarded-For` hop when that header is a short single-line string. Otherwise the socket address is used. The address is a rate-limit key, not an authentication secret. |
| `STORAGE=sqlite` and `STORAGE_VERIFY=render-disk` | Production config requires both. A real production process whose `DATA_DIR` is an ordinary directory exits with `Production storage verification` and does not log `listening`. |
| Disk path pairing | Code and tests use `/var/data` as the mount path and as `DATA_DIR`. |
| `/ready` | Storage tests require HTTP 200 `{ ready: true, engine: "available", database: "available" }` and HTTP 503 after the store is closed. |
| Operator commands | Backup, list, revoke, rotate, and pairing-code issue are allowed while one API holds the operate lock. Restore and a second API are refused. Two operator commands cannot run together. |
| Single instance | The maintenance lock is a local `fcntl` lock. A second API on the same host exits. Two machines do not coordinate. |

## First boot

1. Deploy one instance with the settings above. Do not scale it.
2. In the logs, a successful process prints one JSON line to stderr: `event` `listening`, `host` `0.0.0.0`, `port` equal to Render's port, `storage` `sqlite`. There must be no pairing code, token, or filesystem path in that line.
3. If the log says `Production storage verification failed` or that the mount table could not be read, stop. The disk is not mounted at `/var/data`. Do not create `brain.sqlite` by hand.
4. In the service shell, confirm `/proc/mounts` has a mount path of `/var/data`, or run `findmnt /var/data`.
5. `GET /ready` on the service URL must return HTTP 200 and the ready body above. `GET /health` may also return 200 and still must not be the health check.
6. Confirm the instance count is still 1.
7. Confirm the maintenance helper started. If the log says `Maintenance lock could not be acquired`, the image has neither a working `cc` nor `python3` with `fcntl`. The process is supposed to exit. Do not remove that check.

## Pair a device

Do this from the service shell after `/ready` is 200. Do not put a pairing code or a device token in the Render environment, the repository, or the logs.

The shell inherits `STORAGE`, `DATA_DIR`, and `NODE_ENV`. From the repository root:

```bash
node server/scripts/issue-pair-code.mjs
```

Stdout is the code, once. Stderr says it expires in 10 minutes and will not be shown again. The database stores only `SHA-256` of the code. The script can run while the API is up.

On the phone service, within 10 minutes:

```http
POST /api/devices/pair
Content-Type: application/json

{ "code": "<the one-time code>" }
```

The response is shown once: `deviceId` and `deviceToken`. The server stores `SHA-256(deviceToken)`. The phone keeps the token and sends `Authorization: Bearer <deviceToken>` on `POST /api/assistant/chat`. The watch does not receive the token.

Chat and pair request shapes are unchanged. There is no anonymous chat route.

If a phone is lost, revoke it from the shell. This can run while the API is up. Then issue a new code for the replacement phone.

```bash
node server/scripts/revoke-device.mjs <deviceId>
```

`list-devices.mjs` prints device ids, timestamps, and session counts. It does not print tokens or session text. `rotate-device.mjs <deviceId>` prints a new token once on stdout. The previous token stops working.

Leave `BOOTSTRAP_PAIR_CODE` unset. If it was set for a first boot, remove it after pairing. A later restart ignores it once a device exists, and the process does not log the secret.

## Backup

Backup can run while the API is up. Only one operator command may run at a time. Restore, list, revoke, rotate, and pairing-code issue all use that same operator slot.

The backup file must be an absolute path outside `DATA_DIR`. `/var/data` is the whole disk, so a path on the disk is inside `DATA_DIR` and is rejected. `/tmp` is outside the disk and is ephemeral.

```bash
node server/scripts/backup.mjs /tmp/brain-backup.sqlite
```

Copy that file off the instance before the next deploy or restart. A backup that exists only in `/tmp` is not a backup. Stdout and stderr do not include session text or tokens. The command uses `VACUUM INTO` after it holds the operator lock. It does not copy the live file over itself.

## Restore

Restore takes the exclusive maintenance lock. It refuses while the API is running, while another restore is running, and while any operator command holds the lock. `RESTORE_CONFIRM` must equal `DATA_DIR` character for character. The backup path must be outside `/var/data`.

Local command, after the API process has exited:

```bash
RESTORE_CONFIRM=/var/data node server/scripts/restore.mjs /tmp/brain-backup.sqlite
```

The previous live files are kept beside the database as `brain.sqlite.previous-*`. Do not delete them until `/ready` succeeds on the new process. Do not delete `brain.maintenance.lock`.

On Render, the service shell is attached to a running instance. A restore from that shell is refused while `node server/index.js` holds the operate lock. How to stop that process without losing the shell, and without Render starting a second copy, was not run. Do not discover that during an incident. Take an off-instance backup first. Treat a live restore on Render as unverified.

## Rollback

A Render rollback replaces the build. It does not roll back the disk. Devices and sessions remain.

1. Roll back the deploy in the dashboard if the new build is the problem and the disk is healthy. Confirm instance count is still 1. `GET /ready` must return 200. Existing device tokens must still be accepted.
2. If the database is the problem, restore an off-instance backup with the command above. That requires the API to be stopped. After it succeeds, start one instance and check `/ready`.
3. A failed restore leaves the previous database in place or rolls it back. The public message is `Restore failed.` Paths and SQL are not printed.

## Known limitations

- This service has not been started on Render. The injected `PORT`, Render's `X-Forwarded-For` value, the disk mount, and the shell were not observed there.
- This Mac cannot show a passing `/proc/mounts` check. The production path was tested only as a refusal.
- The maintenance helper is compiled with `cc` at first acquire, or run with `python3` if `cc` is missing. If the image has neither, startup fails closed. The macOS helper binary must not be copied onto Render.
- The lock is advisory and local to one host. Two instances, or two containers on one disk, are unsafe. Keep the instance count at 1.
- A program that opens `brain.sqlite` without the maintenance handle can still write the file. Do not point a SQLite client at the live file.
- `openSqliteStore` rejects a missing or wrong-mode handle. Direct use of `node:sqlite` does not.
- Backups cannot be stored on the persistent disk while `DATA_DIR` is the mount path. `/tmp` backups disappear with the container.
- The procedure for stopping the API on Render long enough to restore, without an immediate restart, is unverified.
- TLS stops at Render. This process speaks HTTP.
- Rate limits use the first forwarded hop only when `TRUST_PROXY=1`. That header was not captured from a Render request.
- Local tests do not issue a platform credential, and this guide does not contain one.

## Recommendation

**GO** for deployment preparation. The start command, root directory, Node floor, environment, disk pairing, health check, and operator commands match the code that just passed the local suites.

**NO-GO** for treating the service as already proven on Render. The first boot still has to show a `/var/data` mount, a working maintenance helper, one instance, and HTTP 200 from `/ready`.
