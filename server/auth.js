import { assertHighEntropySecret, sha256 } from './cryptoSecrets.js';

const PAIR_TTL_MS = 10 * 60 * 1000;

/**
 * Install a one-time code from the host environment.
 * The raw code is never written to the store and never written to the log.
 * Remove BOOTSTRAP_PAIR_CODE after the phone service pairs.
 */
export function installBootstrapCode(store, env, now = Date.now(), log = console.error) {
  const code = env.BOOTSTRAP_PAIR_CODE;
  if (code == null || code === '') return { installed: false, reason: 'absent' };
  assertHighEntropySecret(code, 'BOOTSTRAP_PAIR_CODE');
  if (store.countDevices() > 0) {
    log('Bootstrap pairing code ignored because a device is already paired. Remove BOOTSTRAP_PAIR_CODE.');
    return { installed: false, reason: 'devices_exist' };
  }
  const codeHash = sha256(code);
  if (store.findPairCode(codeHash)) {
    log('Bootstrap pairing code is already stored. Remove BOOTSTRAP_PAIR_CODE after pairing.');
    return { installed: false, reason: 'already_stored' };
  }
  store.insertPairCode({ codeHash, expiresAt: now + PAIR_TTL_MS });
  log('Bootstrap pairing code is pending. Pair the phone service, then remove BOOTSTRAP_PAIR_CODE.');
  return { installed: true, reason: 'installed' };
}

export function readBearer(header) {
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(header);
  return match ? match[1] : null;
}
