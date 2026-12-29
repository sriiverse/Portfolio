# SRIIVERSEAI Digital Brain API

Standalone HTTP service for the extracted Digital Brain. It imports `generateResponse()` from `src/assistant/engine.js`. The portfolio page does not call this service.

Requires Node.js 22.13 or newer (`node:sqlite`).

## Local development

Unset `HOST` binds `127.0.0.1` only. The process does not open every network interface unless you set `HOST`.

```bash
export NODE_ENV=development
export STORAGE=memory
export PORT=8787
node server/index.js
```

`STORAGE=memory` keeps sessions in the process. It is for local development only.

```bash
export NODE_ENV=development
export STORAGE=sqlite
export DATA_DIR=/absolute/path/to/data
export HOST=127.0.0.1
node server/index.js
```

`HOST` may be an IP address (`127.0.0.1`, `0.0.0.0`, `::1`) or a hostname (`localhost`). Do not include a scheme or a port. `PORT` is a separate integer from 1 to 65535.

## Production

Production does not choose a bind address for you. Startup fails until `HOST` is set. `127.0.0.1` is accepted only when you set it yourself. It is not the production default, because a platform router outside the container cannot reach loopback.

`NODE_ENV=production` also requires `STORAGE=sqlite`, an absolute `DATA_DIR`, and `STORAGE_VERIFY=render-disk`. The data directory must be the Render disk's mount path. Creating the directory, making it absolute, or writing a file there does not count.

Platform-compatible example:

```bash
export NODE_ENV=production
export STORAGE=sqlite
export DATA_DIR=/var/data
export STORAGE_VERIFY=render-disk
export HOST=0.0.0.0
export TRUST_PROXY=1
node server/index.js
```

Leave `PORT` unset on Render so the process uses the port Render assigns.

### Render disk

In the Render dashboard, add a persistent disk to this one service:

| Disk setting | Value |
|---|---|
| Mount path | `/var/data` |
| Environment `DATA_DIR` | `/var/data` |
| Environment `STORAGE_VERIFY` | `render-disk` |

The mount path and `DATA_DIR` must be the same path. `STORAGE_VERIFY=render-disk` tells startup to read `/proc/mounts` and continue only when that path is its own mount point. The container root and a normal folder under it fail the check, and the process exits before it creates `brain.sqlite`.

After the disk is attached:

1. Deploy with the environment above and one instance.
2. If the logs say `Production storage verification failed`, the disk is not mounted at `DATA_DIR`.
3. In the Render shell, confirm the mount with `findmnt /var/data` or by reading `/proc/mounts`. The line's mount path must be `/var/data`.
4. Restart the service. Pair again only if this is the first boot. A later restart must still accept the same device token.
5. A passing local test does not show that the Render disk is mounted.

`GET /health` is liveness. It reports whether the process and the engine module are up. It does not report the database.

`GET /ready` is readiness. It runs `SELECT 1` against the open SQLite database. The body is `ready`, `engine`, and `database`, each `available` or not. A failure is HTTP 503 with `ready: false` and `database: "unavailable"`. The body does not include paths or database errors. Point the Render health check at `/ready` so traffic waits until SQLite answers.

## Pairing

The watch application stores no API key, pairing code, or device token. The Zepp phone-side service is the HTTP client.

1. On the host, with `STORAGE=sqlite` and `DATA_DIR` set, issue a code:

   ```bash
   node server/scripts/issue-pair-code.mjs
   ```

   The code is 256 bits, printed once, and expires in 10 minutes. The database stores only its SHA-256 hash.

2. The phone service sends:

   ```http
   POST /api/devices/pair
   Content-Type: application/json

   { "code": "<the one-time code>" }
   ```

3. The response is shown once:

   ```json
   { "deviceId": "<uuid>", "deviceToken": "<256-bit token>" }
   ```

   The server stores `SHA-256(deviceToken)`, not the token.

4. The phone service keeps the token in phone storage and sends `Authorization: Bearer <deviceToken>` on chat requests. The watch sends the user's text to the phone. The phone adds the token.

5. Remove `BOOTSTRAP_PAIR_CODE` from the host if you used it for the first device. A later restart will not print that code. If a device is already paired, the bootstrap value is ignored.

A first boot can also read `BOOTSTRAP_PAIR_CODE` when no device exists yet. The value must be a 256-bit base64url secret. The process logs that a code is pending and does not log the code. Prefer the issue script so the secret never sits in the environment.

Revoke a lost phone from the host shell:

```bash
node server/scripts/revoke-device.mjs <deviceId>
```

## Chat

```http
POST /api/assistant/chat
Authorization: Bearer <deviceToken>
Content-Type: application/json

{
  "message": "Tell me about QueryForgeAI",
  "sessionId": null,
  "session": null
}
```

```json
{
  "text": "Digital Brain response",
  "sessionId": "<uuid v4>",
  "session": {}
}
```

Omit `sessionId` to start a conversation. The server generates the id. Send that id on follow-up turns. Sessions are stored under the paired device. Another device receives `404` for an id it does not own.

The returned `session` is the engine snapshot. The phone can keep the `sessionId` and ignore the snapshot. To restore after the server loses its disk, send the same `sessionId` and the last snapshot. The snapshot is accepted only when this device has no row for that id, and only if it matches the engine shape. If a row exists, the server keeps its copy and ignores the client object.

`GET /health` is liveness. It is public and does not run a generation or check SQLite:

```json
{ "status": "ok", "engine": "available" }
```

`GET /ready` is readiness. It checks that SQLite answers `SELECT 1`:

```json
{ "ready": true, "engine": "available", "database": "available" }
```

When SQLite is unavailable the status is 503, `ready` is false, and `database` is `unavailable`. The body has no filesystem path and no database error.

There is no anonymous chat route.

## Limits

- Messages: 8,000 characters. Bodies: 256 KB.
- Chat timeout: 12 seconds (`REQUEST_TIMEOUT_MS`).
- Concurrent generations: 2 (`MAX_CONCURRENT`). Extra calls receive `429` `engine_busy`.
- A timed-out turn does not write a session. The in-flight generation keeps its concurrency slot until it finishes, then its result is discarded.
- Chat: 30 requests per 5 minutes per device, plus an IP backstop.
- Pairing: 8 attempts per hour per IP.
- Errors are `{ "error": "<code>" }` with no stack trace.

## Render

Do not set the service root to `server/` alone. The brain lives in `src/`.

| Setting | Value |
|---|---|
| Root directory | repository root |
| Build command | empty |
| Start command | `node server/index.js` |
| Health check path | `/ready` |
| Node | `NODE_VERSION=22.13.0` or newer |
| Persistent disk | one disk mounted at `/var/data` |
| Instances | 1 |

Environment:

```
NODE_ENV=production
STORAGE=sqlite
DATA_DIR=/var/data
STORAGE_VERIFY=render-disk
HOST=0.0.0.0
TRUST_PROXY=1
```

`DATA_DIR` must equal the disk mount path. `STORAGE_VERIFY=render-disk` refuses to start when that path is only a normal directory. `HOST=0.0.0.0` lets Render reach the process. Leaving `HOST` unset stops the process. `GET /ready` is the health check. `GET /health` does not claim the database is ready.

Leave `CORS_ORIGINS` empty for the phone service. Set it only for an explicit browser origin. The API does not send `Access-Control-Allow-Origin: *`.

Terminate TLS at Render. This process speaks HTTP.

`SIGTERM` and `SIGINT` stop new connections, wait for the current request, then checkpoint and close SQLite. The wait is `SHUTDOWN_TIMEOUT_MS`, which defaults to five seconds past `REQUEST_TIMEOUT_MS`. Leave `PORT` unset on Render so the injected port is the one this process binds. Keep the instance count at 1.

Operator commands run in the service shell. They are not HTTP routes. Device tokens and session text are not written to stderr.

```bash
node server/scripts/list-devices.mjs
node server/scripts/revoke-device.mjs <deviceId>
node server/scripts/rotate-device.mjs <deviceId>
node server/scripts/backup.mjs /tmp/brain-backup.sqlite
RESTORE_CONFIRM=/var/data node server/scripts/restore.mjs /tmp/brain-backup.sqlite
```

Backup, list, revoke, rotate, and pairing-code issue can run while the API is up. Restore cannot, and a second API cannot. Only one of those operator commands runs at a time. `RESTORE_CONFIRM` must equal `DATA_DIR`. The backup file must be outside `DATA_DIR`. The matrix and recovery steps are in `server/DATABASE_COORDINATION.md`.

## Tests

```bash
node --test server/test/*.test.mjs
```
