# Deployment readiness audit

Read-only review of the standalone Digital Brain HTTP API. No application code was changed, no credentials were issued, and nothing was deployed. This audit did not start Render and did not re-run the test suite.

Prior local evidence, not repeated here:

- API and host tests were last reported as 26 passed, 0 failed.
- The Digital Brain regression suite was last reported as 14 files passed, 0 failed.
- A local Node process with SQLite completed pairing, chat, restart persistence, and revocation on `127.0.0.1`. That run also showed the pre-hardening process listening on every IPv4 interface. Host binding was changed after that run.

**Recommendation: do not deploy yet.**

One blocker would make a Render service look healthy and then drop devices and sessions on restart. The other findings are warnings or checks that have not been executed on Render.

## Verdict

| Area | Result |
|---|---|
| Render start command and blueprint | WARNING |
| SQLite durability | BLOCKER |
| Production environment validation | PASS, with warnings |
| `HOST`, `PORT`, `TRUST_PROXY` | PASS for bind rules; WARNING for proxy and `PORT` |
| Pairing codes | PASS for the mechanism; WARNING for delivery |
| Device tokens | PASS for storage and revocation; WARNING for recovery |
| Sessions | PASS |
| Limits, timeout, concurrency | PASS for one process |
| Shutdown and database close | WARNING |
| Health check | WARNING |
| Logging and errors | PASS |
| Backup and restore | WARNING |
| Single instance and scale-out | WARNING |
| Node and dependencies | PASS locally; NOT VERIFIED on Render |

## 1. Render configuration and start command

**WARNING.** The README is the only deploy description. The repo has no `render.yaml`, Dockerfile, or Procfile.

`server/README.md` tells the operator to use the repository root, an empty build command, start command `node server/index.js`, health path `/health`, `NODE_VERSION=22.13.0` or newer, and a disk mounted at `/var/data`.

`server/index.js` loads that configuration and listens. `server/package.json` has `"start": "node index.js"` and `"engines": { "node": ">=22.13" }`. The root `package.json` is only:

```json
{ "name": "sriiverseai", "private": true, "type": "module" }
```

Render reads the root package when the service root is the repository. It will not see `server/package.json` engines or start script. An auto-detected Node service can miss both the start command and Node 22.13. Startup then depends on someone copying the README into the dashboard. That copy has not been applied.

Why it matters: a wrong root (`server/` only) cannot import `src/assistant/engine.js`. An old Node exits in `assertNodeSqlite()` before listen, which is safe, but the dashboard will show a failed deploy with no committed service definition to correct it.

Remediation: add a Render blueprint later, or treat the README table as a checklist that a person confirms in the dashboard. Do not point the service root at `server/`. Set the start command explicitly to `node server/index.js`.

## 2. Persistent SQLite disk

**BLOCKER.** Production requires `STORAGE=sqlite` and an absolute `DATA_DIR`. It does not require that path to be a persistent mount.

`resolveStorageConfig()` in `server/config.js` rejects memory storage and relative paths when `NODE_ENV=production`. `openSqliteStore()` in `server/store/sqlite.js` then runs `mkdirSync(dataDir, { recursive: true })` and opens `brain.sqlite` with WAL and `busy_timeout` of 3000 ms.

On a Render container, `/var/data` can be created on the writable overlay even when no disk is attached. The process listens, `/health` returns 200, and pairing appears to work. The next deploy or restart creates an empty database. Device tokens and sessions from the local SQLite test will not survive that.

The file layout is `DATA_DIR/brain.sqlite` plus WAL sidecars. `.gitignore` ignores `*.sqlite`, `*.sqlite-wal`, and `*.sqlite-shm`, so a local database is not meant to be committed. There is still no committed disk resource.

Why it matters: this is the failure mode that undoes the restart test. The local test used a real directory on the operator's machine. Render's default filesystem does not.

Remediation before any deploy:

1. Attach a Render persistent disk and set its mount path equal to `DATA_DIR`.
2. Restart the service once and confirm `brain.sqlite` is still present and the same device still authenticates.
3. Keep the service at one instance. Render persistent disks mount on one instance.

This audit did not check current Render plan limits for disks.

## 3. Production environment validation

**PASS.** Missing production storage or host stops the process before listen. The error text is the message only, from the `catch` in `server/index.js`. No stack is printed there.

Enforced today:

| Variable | Production behavior |
|---|---|
| `NODE_ENV=production` | Selects the strict path |
| `STORAGE` | Must be `sqlite` |
| `DATA_DIR` | Must be absolute |
| `HOST` | Required. Empty does not become `127.0.0.1` or `0.0.0.0` |
| `PORT` | Integer from 1 to 65535. Empty becomes 8787 |
| `MAX_CONCURRENT`, `REQUEST_TIMEOUT_MS` | Positive integers, or the defaults 2 and 12000 |
| Node | `assertNodeSqlite()` requires 22.13 or newer and a working `node:sqlite` |

Not enforced:

| Variable | Gap |
|---|---|
| `TRUST_PROXY` | Optional. Omitted means the socket address is used |
| Disk mount | Absolute path only |
| Instance count | Not represented in code |

`STORAGE=memory` remains available when `NODE_ENV` is not `production`. A production service that forgets `NODE_ENV` would boot on loopback with in-memory sessions. The README's production block sets `NODE_ENV=production`.

## 4. HOST, PORT, TRUST_PROXY, and forwarded IP

**PASS** for the bind rules.

`resolveHost()` returns `127.0.0.1` only when `NODE_ENV` is not production and `HOST` is unset or empty. Production without `HOST` throws. Values with a scheme, an embedded port, whitespace, `*`, or a slash are rejected. IPv4, IPv6, and a hostname are allowed. `server/listen.js` passes that host to `server.listen` and logs the address Node opened, plus the port and storage kind. The log does not include secrets.

A local production-style process with `HOST=127.0.0.1` was previously observed listening on `127.0.0.1` rather than `*:port`. An in-process listen of `0.0.0.0` reported `0.0.0.0` and was closed. This audit did not bind a new public socket.

**WARNING.** `server/.env.example` and the README production block set `PORT=8787`. Render injects `PORT` and routes to that value. Copying `PORT=8787` into the Render environment can make the process listen on a different port from the proxy. On Render, omit `PORT` and keep the platform value. The code already honors `process.env.PORT`.

**WARNING.** `trustProxy` is true only when `TRUST_PROXY` is exactly `1`. `clientIp()` then uses the first hop of `X-Forwarded-For` when the header is shorter than 512 characters and the hop is shorter than 80 characters. Otherwise it uses `req.socket.remoteAddress`.

Auth does not use this address. Rate limits do. On Render, without `TRUST_PROXY=1`, every client shares the proxy's socket address, so the IP ceilings become one global bucket. With `TRUST_PROXY=1`, a client-supplied first hop can evade the IP bucket if the platform appends rather than replaces the header. Render's actual header behavior was not observed.

`HOST=0.0.0.0` is the documented platform bind. It exposes the process on every container interface. TLS is expected to stop at Render. This process speaks plain HTTP. That split was not verified on a live URL.

## 5. Pairing codes

**PASS** for issuance, expiry, and one-time use.

`server/scripts/issue-pair-code.mjs` requires SQLite, draws 32 bytes from `crypto.randomBytes`, prints the base64url form once on stdout, and stores only `sha256(code)`. TTL is 10 minutes, duplicated as `PAIR_TTL_MS` in `server/auth.js` for `BOOTSTRAP_PAIR_CODE`. `consumePairCode()` takes `BEGIN IMMEDIATE`, rejects a missing, used, or expired row, and requires the update to change one row before it inserts a device.

`parsePairBody()` accepts only a 43–128 character base64url code. A wrong, reused, or expired code returns `401` `{"error":"unauthorized"}` and no token field. The local lifecycle observed that once. It was not repeated in this audit.

**WARNING** for delivery. The raw code is written to the script's stdout. A Render shell transcript can retain it for the 10 minute window. `BOOTSTRAP_PAIR_CODE` is an alternative that stays in the environment until a person removes it. The process logs that a bootstrap code is pending and does not log the code. Prefer the script, then clear the shell scrollback. Do not leave the bootstrap variable in the dashboard.

There is no second channel that confirms the phone received the code. Clock skew on the host moves the 10 minute deadline.

## 6. Device tokens

**PASS** for storage, authentication, and revocation.

The token is 32 random bytes, base64url, returned once in the `201` body as `deviceToken`, next to `deviceId`. The `devices` table stores `token_hash` with a unique constraint, plus `created_at` and `revoked_at`. Lookup hashes the bearer and rejects a row whose `revoked_at` is set. `readBearer()` accepts only `Authorization: Bearer` plus a 43–128 character token. Missing and unknown tokens get the same `401` body.

`server/scripts/revoke-device.mjs` sets `revoked_at` for one UUID. The local lifecycle observed a following chat return `401`. SQLite bytes from that local run contained the hash and not the raw token. This audit did not open a database.

**WARNING** for recovery. Tokens do not expire. There is no rotation route and no list-devices command. The device id is shown once, to the phone, in the pair response. An operator who did not record it has to query `devices` from a shell to revoke a lost phone. Revocation does not delete old session rows; those rows become unreachable because chat requires a live token. A new pairing creates a new device id and does not inherit old sessions. That is the recovery path: revoke if you still know the id, then pair again.

## 7. Session isolation and persistence

**PASS.**

Session ids come from `crypto.randomUUID()`. A client id must be a UUID v4. Rows are keyed by `(device_id, session_id)`. Another device's id returns `404` `session_not_found` when no snapshot is supplied. If a row exists, the stored snapshot is used and the client `session` object is ignored. A snapshot is accepted only for a cold restore when this device has no row, and `validateSessionSnapshot()` allows only the `serialize()` shape: at most 10 turns, bounded strings, and a fixed profile. `generateResponse()` is the only intelligence call. The portfolio interview UI is not part of this service.

The local restart test continued a QueryForgeAI session with `session: null` after a new process opened the same file. Turn count increased. That file was deleted afterward. Render durability is the blocker in section 2, not the SQL itself.

**WARNING.** A paired device may upload a schema-valid snapshot for a new UUID it chooses. That cannot read another device's row. It can plant that device's own memory after a wiped disk. The phone should send `session: null` on ordinary turns and keep the snapshot only as a backup.

Session locks are keyed by session id alone, inside one process. Two devices that present the same UUID wait on one lock. Their rows stay separate.

## 8. Validation, limits, timeout, concurrency

**PASS** for a single process.

| Control | Behavior | Evidence |
|---|---|---|
| Chat fields | `message`, `sessionId`, `session` only | `parseChatBody()` |
| Message length | 8,000 characters, then `413` | `validate.js` |
| Body | 256 KB from `Content-Length` or the stream, then `413` | `DEFAULT_LIMITS`, `readLimitedBody()` |
| Content type | `application/json` required on POST | `assertJsonContent()` |
| Generation timeout | 12 seconds. Late output is not saved. The slot is held until `generateResponse()` settles | `handleChat()` |
| Concurrency | Default 2. Further calls get `429` `engine_busy` | `createConcurrencyGate()` |
| Chat rate | 30 per 5 minutes per device, 60 per 5 minutes per IP | `limits.js` |
| Pair rate | 8 per hour per IP | `limits.js` |
| Per-session work | One generation at a time | `createSessionLocks()` |

These counters live in process memory. A restart clears them. A second instance would not share them.

Node's own `requestTimeout` is left at the runtime default. The 12 second budget starts after the body has been read, around `generateResponse()`, not around the whole socket.

Local tests covered timeout, `engine_busy`, rate limits, oversized bodies, and engine failures. This audit did not re-execute them.

## 9. Graceful shutdown and database cleanup

**WARNING.** `server/index.js` never handles `SIGTERM` or `SIGINT`, and it never calls `store.close()`.

`close()` would run `PRAGMA wal_checkpoint(TRUNCATE)` and `db.close()`. The issue and revoke scripts call it. The long-running server does not. Render stops a service with `SIGTERM`. The default action ends the process immediately. Committed SQLite transactions remain durable and WAL recovers them on the next open. An in-flight `BEGIN IMMEDIATE` rolls back. In-flight HTTP responses are cut off. A file copy taken while the server is up can miss WAL pages because the checkpoint never runs on the way down.

Remediation: on `SIGTERM`, stop accepting connections, wait for in-flight generations up to the request timeout, checkpoint, close the database, then exit.

## 10. Health check

**WARNING.** `GET /health` is public and does not read SQLite.

The handler returns `200` `{"status":"ok","engine":"available"}` when `generate` is a function. In `server/index.js` that function is the imported `generateResponse`. If the import or the database open fails, the process exits and Render never gets a healthy listener. That part fails closed.

After listen, the route does not check that `brain.sqlite` is still writable. A later disk fault still looks ready. The route also does not report host, storage path, or version. It does not run a generation. That last part is appropriate.

Use `/health` as a process liveness probe. It is not a durability or readiness probe. A restart test against the mounted disk is the readiness check, and it has not been done on Render.

## 11. Logging, sensitive data, and errors

**PASS.**

Request logs are one JSON object on stderr: `requestId`, `method`, `path`, `status`, `deviceId`. The path is the pathname only. The body, `Authorization` header, pairing code, and device token are not fields in that object. Pairing and chat failures return `{ "error": "<code>" }` with `cache-control: no-store` and `x-content-type-options: nosniff`. `mapError()` does not copy `Error.message` or a stack. Engine failures are turned into `{ ok: false }` before the client sees them, so the thrown text is also dropped from the log. That hides useful diagnostics and also hides accidental echoes of user text.

Startup failures print `error.message` only. The host and bootstrap validators do not include the rejected secret in the message.

Conversation text is stored in `sessions.snapshot_json`. The database file is plaintext. Encryption at rest depends on the disk product and was not verified.

`deviceId` in the success log is an identifier, not the bearer token. Some `401` and `404` paths leave `deviceId` null because it is set from the handler's return value after authentication throws. That avoids logging a token. It also makes those lines harder to attribute.

## 12. Backup, restore, and disaster recovery

**WARNING.** There is no backup command, no restore command, and no runbook.

A copy of `brain.sqlite` while the process is running is not a consistent backup under WAL unless the WAL and shm files are copied with it, or the database is checkpointed first. Nothing in the server does that on a schedule.

If the disk is lost:

- Issue a new pairing code and pair the phone again.
- Previous sessions are gone.
- Old device tokens stop working because the `devices` table is gone.
- The phone can cold-restore a session only if it still has the snapshot and the new device sends it. The new device id will not match the old rows even if a partial file is found.

That recovery is acceptable for a single personal device only if the operator accepts losing history. It is not a backup.

Remediation: stop the process or run a SQLite online backup, store the file outside the container, and rehearse one restore. This audit did not.

## 13. Single instance and horizontal scaling

**WARNING.** The design is one process and one database file.

These are process-local:

- pair, chat, and IP rate-limit maps
- the concurrency gate
- the per-session lock

SQLite WAL allows one writer. Render attaches a persistent disk to a single instance. A second instance either cannot see that disk or would race on a shared file the service is not built to coordinate. Session continuity would split across memories.

Do not enable autoscaling. Do not run a second copy of `node server/index.js` against the same file from another host.

The local tests exercised one process. They do not demonstrate two instances.

## 14. Dependencies and Node runtime

**PASS** for the dependency set. **NOT VERIFIED** on a Render image.

The API has no npm dependencies. Persistence is `node:sqlite` `DatabaseSync`, which `server/nodeCompat.js` refuses to start without Node 22.13 or newer. The machine used for earlier local runs was Node v26.12.1. The root package does not declare that engine, so Render will not infer it. Set `NODE_VERSION=22.13.0` or newer on the service.

`generateResponse` is imported from `src/assistant/engine.js` and pulls the existing local brain with it. The portfolio page is not part of the request path. Deploying the API still requires the repository root so that import resolves.

No lockfile is required for the server itself. There is nothing to install.

Whether the official Node buildpack on Render includes `node:sqlite` was not checked. If it does not, `assertNodeSqlite()` exits before listen. That is a failed deploy, not a silent fallback to memory.

## Deploy gate

Do not deploy until all of the following are true:

1. A persistent disk is mounted at the same absolute path as `DATA_DIR`.
2. The service runs one instance, with start command `node server/index.js` from the repository root.
3. `NODE_VERSION` is 22.13.0 or newer.
4. Environment is `NODE_ENV=production`, `STORAGE=sqlite`, `DATA_DIR` set to that mount, `HOST=0.0.0.0`, and `TRUST_PROXY=1`.
5. `PORT` is the platform-provided value, not a hardcoded `8787`, unless Render is shown to route to 8787.
6. A restart on that service still accepts the same device token. That test has not been run.
7. The first pairing code is issued from a shell with `node server/scripts/issue-pair-code.mjs`, and `BOOTSTRAP_PAIR_CODE` is absent.
8. Someone has recorded the `deviceId` from the pair response so revocation is possible.

Code changes that are still worth doing before a long-lived deploy, but that this audit did not make: handle `SIGTERM` and close SQLite, add a device-list command that prints ids and revocation state only, and add a real SQLite backup step.

## Files inspected

- `package.json`
- `.gitignore`
- `server/package.json`
- `server/index.js`
- `server/listen.js`
- `server/config.js`
- `server/app.js`
- `server/auth.js`
- `server/validate.js`
- `server/limits.js`
- `server/concurrency.js`
- `server/sessions.js`
- `server/errors.js`
- `server/cryptoSecrets.js`
- `server/nodeCompat.js`
- `server/store/sqlite.js`
- `server/store/memory.js`
- `server/store/open.js`
- `server/scripts/issue-pair-code.mjs`
- `server/scripts/revoke-device.mjs`
- `server/README.md`
- `server/.env.example`
- `server/test/api.test.mjs`
- `server/test/host.test.mjs`

No `render.yaml`, Dockerfile, or Procfile is present. `src/assistant/engine.js` was not modified and was not re-audited beyond confirming `server/app.js` imports `generateResponse` from it.
