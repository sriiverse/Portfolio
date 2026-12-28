import { newDeviceId, newSecret, sha256 } from '../cryptoSecrets.js';

export function createMemoryStore() {
  const codes = new Map();
  const devicesByHash = new Map();
  const devicesById = new Map();
  const sessions = new Map();

  return {
    kind: 'memory',
    insertPairCode({ codeHash, expiresAt }) {
      if (codes.has(codeHash)) {
        throw new Error('Pairing code is already stored.');
      }
      codes.set(codeHash, { codeHash, expiresAt, usedAt: null, deviceId: null });
    },
    findPairCode(codeHash) {
      const row = codes.get(codeHash);
      return row ? { ...row } : null;
    },
    consumePairCode(codeHash, now) {
      const row = codes.get(codeHash);
      if (!row || row.usedAt != null || row.expiresAt <= now) return null;
      const deviceToken = newSecret();
      const tokenHash = sha256(deviceToken);
      const deviceId = newDeviceId();
      row.usedAt = now;
      row.deviceId = deviceId;
      const device = { deviceId, tokenHash, createdAt: now, revokedAt: null };
      devicesByHash.set(tokenHash, device);
      devicesById.set(deviceId, device);
      return { deviceId, deviceToken };
    },
    findDeviceByTokenHash(tokenHash) {
      const device = devicesByHash.get(tokenHash);
      if (!device || device.revokedAt != null) return null;
      return { deviceId: device.deviceId };
    },
    revokeDevice(deviceId) {
      const device = devicesById.get(deviceId);
      if (!device || device.revokedAt != null) return false;
      device.revokedAt = Date.now();
      return true;
    },
    listDevices() {
      return [...devicesById.values()]
        .sort((a, b) => a.createdAt - b.createdAt || a.deviceId.localeCompare(b.deviceId))
        .map((device) => ({
          deviceId: device.deviceId,
          createdAt: device.createdAt,
          revokedAt: device.revokedAt,
          sessionCount: [...sessions.keys()].filter((key) => key.startsWith(`${device.deviceId}\0`)).length,
        }));
    },
    rotateDevice(deviceId) {
      const device = devicesById.get(deviceId);
      if (!device || device.revokedAt != null) return null;
      const deviceToken = newSecret();
      const tokenHash = sha256(deviceToken);
      devicesByHash.delete(device.tokenHash);
      device.tokenHash = tokenHash;
      devicesByHash.set(tokenHash, device);
      return { deviceId, deviceToken };
    },
    countDevices() {
      return devicesById.size;
    },
    getSession(deviceId, sessionId) {
      const row = sessions.get(sessionKey(deviceId, sessionId));
      return row ? clone(row) : null;
    },
    saveSession(deviceId, sessionId, snapshot) {
      sessions.set(sessionKey(deviceId, sessionId), clone(snapshot));
    },
    deleteSession(deviceId, sessionId) {
      sessions.delete(sessionKey(deviceId, sessionId));
    },
    probe() {
      return true;
    },
    close() {},
  };
}

function sessionKey(deviceId, sessionId) {
  return `${deviceId}\0${sessionId}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
