import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** 32 bytes, base64url, no padding. High enough entropy that a raw SHA-256 is the stored form. */
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;

export function newSecret() {
  return randomBytes(32).toString('base64url');
}

export function newDeviceId() {
  return randomUUID();
}

export function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isHighEntropySecret(value) {
  return typeof value === 'string' && SECRET_PATTERN.test(value);
}

export function assertHighEntropySecret(value, label) {
  if (!isHighEntropySecret(value)) {
    throw new Error(`${label} must be a 256-bit base64url secret.`);
  }
}
