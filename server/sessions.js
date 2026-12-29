import { randomUUID } from 'node:crypto';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function newSessionId() {
  return randomUUID();
}

export function isUnpredictableSessionId(value) {
  return typeof value === 'string' && UUID_V4.test(value);
}
