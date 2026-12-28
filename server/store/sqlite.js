import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { newDeviceId, newSecret, sha256 } from '../cryptoSecrets.js';
import { assertMaintenanceOwnership, LOCK_OWNERSHIP_ERROR } from '../maintenanceLock.js';

const STORE_OPERATIONS = new Set(['operate', 'admin']);

export function openSqliteStore(dataDir, lock, operation) {
  if (!STORE_OPERATIONS.has(operation)) throw new Error(LOCK_OWNERSHIP_ERROR);
  assertMaintenanceOwnership(lock, dataDir, operation);
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'brain.sqlite'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 3000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      device_id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS pair_codes (
      code_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      device_id TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      device_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (device_id, session_id)
    );
  `);

  const insertCode = db.prepare(
    'INSERT INTO pair_codes (code_hash, expires_at, used_at, device_id) VALUES (?, ?, NULL, NULL)',
  );
  const selectCode = db.prepare(
    'SELECT code_hash, expires_at, used_at, device_id FROM pair_codes WHERE code_hash = ?',
  );
  const markCode = db.prepare(
    'UPDATE pair_codes SET used_at = ?, device_id = ? WHERE code_hash = ? AND used_at IS NULL',
  );
  const insertDevice = db.prepare(
    'INSERT INTO devices (device_id, token_hash, created_at, revoked_at) VALUES (?, ?, ?, NULL)',
  );
  const selectDevice = db.prepare(
    'SELECT device_id, revoked_at FROM devices WHERE token_hash = ?',
  );
  const revoke = db.prepare(
    'UPDATE devices SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL',
  );
  const listDeviceRows = db.prepare(`
    SELECT device_id, created_at, revoked_at,
      (SELECT COUNT(*) FROM sessions s WHERE s.device_id = devices.device_id) AS session_count
    FROM devices
    ORDER BY created_at ASC, device_id ASC
  `);
  const selectDeviceById = db.prepare(
    'SELECT revoked_at FROM devices WHERE device_id = ?',
  );
  const replaceToken = db.prepare(
    'UPDATE devices SET token_hash = ? WHERE device_id = ? AND revoked_at IS NULL',
  );
  const countDevices = db.prepare('SELECT COUNT(*) AS count FROM devices');
  const selectSession = db.prepare(
    'SELECT snapshot_json FROM sessions WHERE device_id = ? AND session_id = ?',
  );
  const upsertSession = db.prepare(`
    INSERT INTO sessions (device_id, session_id, snapshot_json, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (device_id, session_id) DO UPDATE SET
      snapshot_json = excluded.snapshot_json,
      updated_at = excluded.updated_at
  `);
  const deleteSession = db.prepare(
    'DELETE FROM sessions WHERE device_id = ? AND session_id = ?',
  );

  return {
    kind: 'sqlite',
    insertPairCode({ codeHash, expiresAt }) {
      insertCode.run(codeHash, expiresAt);
    },
    findPairCode(codeHash) {
      return selectCode.get(codeHash) || null;
    },
    consumePairCode(codeHash, now) {
      const deviceToken = newSecret();
      const tokenHash = sha256(deviceToken);
      const deviceId = newDeviceId();
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = selectCode.get(codeHash);
        if (!row || row.used_at != null || row.expires_at <= now) {
          db.exec('ROLLBACK');
          return null;
        }
        const updated = markCode.run(now, deviceId, codeHash);
        if (Number(updated.changes) !== 1) {
          db.exec('ROLLBACK');
          return null;
        }
        insertDevice.run(deviceId, tokenHash, now);
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* already closed */ }
        throw error;
      }
      return { deviceId, deviceToken };
    },
    findDeviceByTokenHash(tokenHash) {
      const row = selectDevice.get(tokenHash);
      if (!row || row.revoked_at != null) return null;
      return { deviceId: row.device_id };
    },
    revokeDevice(deviceId) {
      return Number(revoke.run(Date.now(), deviceId).changes) === 1;
    },
    listDevices() {
      return listDeviceRows.all().map((row) => ({
        deviceId: row.device_id,
        createdAt: Number(row.created_at),
        revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
        sessionCount: Number(row.session_count),
      }));
    },
    rotateDevice(deviceId) {
      const existing = selectDeviceById.get(deviceId);
      if (!existing || existing.revoked_at != null) return null;
      const deviceToken = newSecret();
      const tokenHash = sha256(deviceToken);
      const updated = replaceToken.run(tokenHash, deviceId);
      if (Number(updated.changes) !== 1) return null;
      return { deviceId, deviceToken };
    },
    countDevices() {
      return Number(countDevices.get().count);
    },
    getSession(deviceId, sessionId) {
      const row = selectSession.get(deviceId, sessionId);
      return row ? JSON.parse(row.snapshot_json) : null;
    },
    saveSession(deviceId, sessionId, snapshot) {
      upsertSession.run(deviceId, sessionId, JSON.stringify(snapshot), Date.now());
    },
    deleteSession(deviceId, sessionId) {
      deleteSession.run(deviceId, sessionId);
    },
    probe() {
      const row = db.prepare('SELECT 1 AS ok').get();
      return Number(row?.ok) === 1;
    },
    close() {
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* closed */ }
      db.close();
    },
  };
}
