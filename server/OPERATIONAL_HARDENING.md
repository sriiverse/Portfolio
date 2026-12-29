# Operational hardening

This note covers the standalone API in `server/`. It does not deploy the service, and a passing local test does not prove Render disk, signal, or shell behavior.

Chat and pairing response bodies are unchanged. Bearer authentication is unchanged. The Digital Brain is unchanged. There is still one SQLite database.

## Graceful shutdown

`SIGTERM` and `SIGINT` call the same controller. A second signal is ignored.

1. The process stops accepting connections.
2. Idle keep-alive connections are closed.
3. A request that has already started is allowed to finish, including its session write.
4. The HTTP server closes, then SQLite runs `PRAGMA wal_checkpoint(TRUNCATE)` and closes.
5. The process exits 0.

`SHUTDOWN_TIMEOUT_MS` bounds the wait. When it is unset, the limit is `REQUEST_TIMEOUT_MS + 5000` (17000 ms with the default 12 second chat timeout). At the deadline the open connections are closed, SQLite is still closed, and the process exits 1. The database close runs once.

The shutdown log is `{"event":"shutdown","signal":"SIGTERM"}` or `SIGINT`. It does not include the data directory, SQL, or session text.

## Backup and restore

Backup uses SQLite `VACUUM INTO`. That writes a new, consistent database file from committed pages. It does not copy `brain.sqlite`, `brain.sqlite-wal`, and `brain.sqlite-shm` as raw files. An in-flight transaction that has not committed is not part of the snapshot. After the snapshot, the file is opened read-only and must pass `PRAGMA integrity_check` and contain `devices`, `pair_codes`, and `sessions`.

Run this from the repository root, with `STORAGE=sqlite` and `DATA_DIR` set to the live directory:

```bash
node server/scripts/backup.mjs /tmp/brain-backup.sqlite
```

The destination must be an absolute path outside `DATA_DIR`, its parent directory must already exist, and the file must not already exist. The command refuses to overwrite. stderr says `Backup complete.` It does not print tokens, hashes, or session text. Copy the file off the instance. A backup that stays on the same Render disk is lost with that disk.

Restore is refused unless `RESTORE_CONFIRM` is exactly the same string as `DATA_DIR`. The backup path must again be absolute and outside `DATA_DIR`. The API holds byte 0 of `brain.maintenance.lock` for its whole life. Restore must take that byte and the operator byte, so it stops while the API is running, including when the API is idle, and it also stops while a backup or device command is running. Stop the process before restore. Backup itself is allowed while the API is up. The matrix is in `server/DATABASE_COORDINATION.md`. Rollback is in `server/RESTORE_SAFETY.md`.

```bash
# confirm the process is stopped, then:
RESTORE_CONFIRM=/var/data node server/scripts/restore.mjs /tmp/brain-backup.sqlite
```

Restore writes `brain.sqlite.incoming` with `VACUUM INTO`, checks that file, moves the live database and any WAL sidecar aside as `brain.sqlite.previous-<timestamp>`, and then puts the incoming file in place. The previous files stay in `DATA_DIR` so a wrong restore can be identified. They are not deleted by the command. Do not point `RESTORE_CONFIRM` at a different directory to try to redirect the write. The live path is always `DATA_DIR/brain.sqlite`.

## Device administration

Listing, revocation, rotation, and pairing-code issue are operator shell commands. They use the same SQLite file as the API and take the operator byte of `brain.maintenance.lock`, so they can run while the API is up and they refuse during restore or while another operator command is running. They are not HTTP routes. `GET` or `POST` of `/api/devices`, `/api/devices/revoke`, and `/api/devices/rotate` returns `404` `not_found`, including for a valid bearer token.

The shell is the authentication boundary. Anyone who can open a shell on the service can read the database file, so these commands do not add a second, weaker password on the public port.

```bash
node server/scripts/list-devices.mjs
node server/scripts/revoke-device.mjs <deviceId>
node server/scripts/rotate-device.mjs <deviceId>
```

The list is JSON with `deviceId`, `createdAt`, `revokedAt`, and `sessionCount`. It omits bearer tokens, token hashes, and session text. Revoke sets `revoked_at` through the existing store path. The stored value remains a SHA-256 hash.

### Lost or compromised phone

1. In the Render shell, run `list-devices.mjs` and copy the device id.
2. Run `revoke-device.mjs` with that id. The old bearer token starts receiving `401`.
3. Issue a new pairing code with `node server/scripts/issue-pair-code.mjs` and pair the replacement phone once.
4. Remove any `BOOTSTRAP_PAIR_CODE` still set on the service.

The new phone receives a new device id. Sessions stay on the old device id and are not readable by the new phone. That is intentional for a compromised token. A lost phone uses the same steps, because the token may still be on that phone.

Rotation is for a phone you still control. `rotate-device.mjs` replaces the hash, prints the new token once on stdout, and leaves the device id and its sessions in place. The previous token stops working immediately. stderr does not repeat the token. If the printed token is lost before the phone is updated, run rotate again, or revoke and pair again. Close the shell so the token is not left in scrollback.

## Token lifecycle

Paired tokens do not expire. An expiry clock would lock out phones that are already paired and have no refresh step. Bearer checks are the same as before: `Authorization: Bearer`, the 43–128 character token pattern, SHA-256 lookup, and rejection when `revoked_at` is set.

A token issued long ago still authenticates until an operator revokes it or rotates it. Rotation does not weaken that check. The old token fails the lookup because its hash is gone. The new token is another 256-bit random value, stored only as a hash, and returned once.

There is no public rotate endpoint, so a stolen token cannot mint a replacement through the API. The holder of a stolen token can keep calling chat until the operator revokes the device.

## Deployment configuration

Render should keep one instance. The persistent disk mounts on one instance. One API holds the instance lock. Operator commands may write the same file while that API is up. A second API process must fail before it opens `brain.sqlite`.

Leave `PORT` unset in the Render dashboard. Render injects `PORT`, and the process binds that value when it is present. The local fallback, used only when `PORT` is unset, is `8787`. Setting `PORT=8787` in the dashboard replaces the injected port and the platform health check can miss the process. `HOST` stays explicit. Production still requires `HOST=0.0.0.0` for Render. `STORAGE_VERIFY=render-disk` is still required, and `DATA_DIR` must be the disk mount path.

| Variable | Production value | Role |
|---|---|---|
| `NODE_ENV` | `production` | Enables the production checks |
| `NODE_VERSION` | `22.13.0` or newer | Render image. `node:sqlite` is required |
| `STORAGE` | `sqlite` | Refuses the memory store |
| `DATA_DIR` | `/var/data` | Must equal the disk mount path |
| `STORAGE_VERIFY` | `render-disk` | Requires that path to be a mount point |
| `HOST` | `0.0.0.0` | Required. No default in production |
| `PORT` | unset on Render | Uses the port Render injects |
| `TRUST_PROXY` | `1` | Uses the first `X-Forwarded-For` hop |
| `CORS_ORIGINS` | empty | Phone service does not need browser CORS |
| `BOOTSTRAP_PAIR_CODE` | unset after pairing | One-time code. Remove it after the phone pairs |
| `MAX_CONCURRENT` | `2` when unset | Cap on overlapping generations |
| `REQUEST_TIMEOUT_MS` | `12000` when unset | Chat deadline |
| `SHUTDOWN_TIMEOUT_MS` | `17000` when unset | Shutdown deadline |
| `RESTORE_CONFIRM` | only for restore | Must equal `DATA_DIR`. Not read by the server |

Health check path remains `/ready`. Instance count remains 1. Root directory remains the repository root, the build command remains empty, and the start command remains `node server/index.js`.

## Tests

Commands run from the repository root:

```bash
node --test server/test/*.test.mjs
node --test tests/*.test.mjs
```

Results for this change:

| Suite | Result |
|---|---|
| API suite, `server/test/*.test.mjs` | 40 passed, 0 failed |
| Digital Brain suite, `tests/*.test.mjs` | 14 files passed, 0 failed |

The API suite includes the existing health, pairing, chat, session, revocation, host, and storage tests, plus:

- Shutdown: in-flight request completes, a second signal does not close twice, a stuck request hits the timeout and the database close still runs, and a live process exits 0 on both `SIGTERM` and `SIGINT` with the session readable after the WAL sidecar is removed.
- Backup and restore: a snapshot taken while the database is open does not include a later commit, overwrite and inside-`DATA_DIR` destinations are refused, the wrong `RESTORE_CONFIRM` leaves the live database unchanged, a held exclusive lock refuses restore, and command output omits the token and session text.
- Administration and tokens: public device routes return 404 with a valid bearer, an old `created_at` still authenticates, rotation invalidates the old token and keeps the session, a revoked device cannot rotate, and the list output has no token or hash.

## Remaining risks

- Render’s disk mount, `SIGTERM` timing, and shell access were not exercised on Render.
- Backups are operator-started. Nothing schedules them, and a file left on the persistent disk does not survive loss of that disk.
- Restore keeps `.previous-*` files in `DATA_DIR`. The operator deletes them after checking the restored service.
- The exclusive lock only detects a database that is open at that moment. Stop the service before restore.
- A second instance is still an operator setting. This change does not add a lock file, because a stale lock would block the next boot.
- `node:sqlite` on the Render image is still unverified.
- A compromised token works until someone revokes it. Tokens do not expire.
- The rotated token appears once on shell stdout and can remain in shell history.
- Sessions for a lost phone stay under the old device id. Re-pairing does not move them.
- Rate limits are still in memory and reset on restart.
- A shutdown that hits the deadline drops the in-flight response. The default deadline is longer than the chat timeout so a normal turn can finish.
