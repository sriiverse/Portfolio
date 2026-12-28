import { randomBytes } from 'node:crypto';
import { generateResponse } from '../src/assistant/engine.js';
import { readBearer } from './auth.js';
import { createConcurrencyGate, createSessionLocks } from './concurrency.js';
import { sha256 } from './cryptoSecrets.js';
import { HttpError } from './errors.js';
import { DEFAULT_LIMITS, clientIp, createLimiter } from './limits.js';
import { isUnpredictableSessionId, newSessionId } from './sessions.js';
import { parseChatBody, parsePairBody, validateSessionSnapshot } from './validate.js';

const MAX_STORED_SNAPSHOT = 200_000;

/**
 * HTTP adapter in front of generateResponse().
 * The portfolio page does not use this module.
 */
export function createApp(options = {}) {
  if (!options.store) throw new Error('createApp requires a store.');
  const store = options.store;
  const generate = options.generate ?? generateResponse;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const now = options.now ?? (() => Date.now());
  const corsOrigins = new Set(options.corsOrigins ?? []);
  const trustProxy = Boolean(options.trustProxy);
  const gate = createConcurrencyGate(options.maxConcurrent ?? limits.maxConcurrent);
  const lockSession = createSessionLocks();
  const chatLimiter = createLimiter(limits.chat);
  const chatIpLimiter = createLimiter(limits.chatIp);
  const pairLimiter = createLimiter(limits.pair);

  return function app(req, res) {
    const requestId = randomBytes(8).toString('hex');
    let pathname = '';
    let status = 500;
    let deviceId = null;
    const cors = corsHeaders(req, corsOrigins);

    handle().catch((error) => {
      if (res.headersSent) return;
      const mapped = mapError(error);
      status = mapped.status;
      writeJson(res, mapped.status, { error: mapped.error }, cors);
    }).finally(() => {
      console.error(JSON.stringify({
        requestId,
        method: req.method,
        path: pathname,
        status,
        deviceId,
      }));
    });

    async function handle() {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      pathname = url.pathname;

      if (req.method === 'OPTIONS') {
        if (typeof req.headers.origin === 'string' && !cors['access-control-allow-origin']) {
          status = 403;
          writeJson(res, 403, { error: 'forbidden' }, cors);
          return;
        }
        status = 204;
        res.writeHead(204, { ...cors, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end();
        return;
      }

      if (req.method === 'GET' && pathname === '/health') {
        const available = typeof generate === 'function';
        status = available ? 200 : 503;
        writeJson(res, status, {
          status: available ? 'ok' : 'degraded',
          engine: available ? 'available' : 'unavailable',
        }, cors);
        return;
      }

      if (req.method === 'GET' && pathname === '/ready') {
        const engineAvailable = typeof generate === 'function';
        const databaseAvailable = databaseIsAvailable(store);
        const ready = engineAvailable && databaseAvailable;
        status = ready ? 200 : 503;
        writeJson(res, status, {
          ready,
          engine: engineAvailable ? 'available' : 'unavailable',
          database: databaseAvailable ? 'available' : 'unavailable',
        }, cors);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/devices/pair') {
        status = await handlePair(req, res, { store, now, limits, pairLimiter, trustProxy, cors });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/assistant/chat') {
        const result = await handleChat(req, res, {
          store,
          generate,
          now,
          limits,
          gate,
          lockSession,
          chatLimiter,
          chatIpLimiter,
          trustProxy,
          cors,
        });
        status = result.status;
        deviceId = result.deviceId;
        return;
      }

      status = 404;
      writeJson(res, 404, { error: 'not_found' }, cors);
    }
  };
}

async function handlePair(req, res, ctx) {
  const ip = clientIp(req, ctx.trustProxy);
  if (!ctx.pairLimiter.check(ip, ctx.now())) {
    writeJson(res, 429, { error: 'rate_limited' }, { ...ctx.cors, 'retry-after': '60' });
    return 429;
  }
  assertJsonContent(req);
  const raw = await readLimitedBody(req, ctx.limits.maxBodyBytes);
  const body = parsePairBody(parseJson(raw));
  const paired = ctx.store.consumePairCode(sha256(body.code), ctx.now());
  if (!paired) {
    writeJson(res, 401, { error: 'unauthorized' }, ctx.cors);
    return 401;
  }
  writeJson(res, 201, { deviceId: paired.deviceId, deviceToken: paired.deviceToken }, ctx.cors);
  return 201;
}

async function handleChat(req, res, ctx) {
  const ip = clientIp(req, ctx.trustProxy);
  if (!ctx.chatIpLimiter.check(ip, ctx.now())) {
    writeJson(res, 429, { error: 'rate_limited' }, { ...ctx.cors, 'retry-after': '30' });
    return { status: 429, deviceId: null };
  }
  const device = authenticate(req, ctx.store);
  if (!ctx.chatLimiter.check(device.deviceId, ctx.now())) {
    writeJson(res, 429, { error: 'rate_limited' }, { ...ctx.cors, 'retry-after': '30' });
    return { status: 429, deviceId: device.deviceId };
  }

  assertJsonContent(req);
  const raw = await readLimitedBody(req, ctx.limits.maxBodyBytes);
  const body = parseChatBody(parseJson(raw), ctx.limits.maxMessageChars);
  const resolved = resolveSession(ctx.store, device.deviceId, body);
  const releaseLock = await ctx.lockSession(resolved.sessionId);
  let releaseSlot = null;
  let holdUntilSettled = false;
  try {
    const stored = ctx.store.getSession(device.deviceId, resolved.sessionId);
    const snapshot = stored || resolved.coldSnapshot;
    releaseSlot = ctx.gate.tryAcquire();
    if (!releaseSlot) {
      writeJson(res, 429, { error: 'engine_busy' }, { ...ctx.cors, 'retry-after': '1' });
      return { status: 429, deviceId: device.deviceId };
    }

    const generation = Promise.resolve().then(() => ctx.generate({
      message: body.message,
      session: snapshot,
      context: {},
    }));
    const settled = generation.then(
      (value) => ({ ok: true, value }),
      () => ({ ok: false }),
    );
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timeout: true }), ctx.limits.requestTimeoutMs);
    });
    const outcome = await Promise.race([settled, timeout]);
    clearTimeout(timer);

    if (outcome.timeout) {
      holdUntilSettled = true;
      settled.finally(() => {
        releaseSlot();
        releaseLock();
      });
      writeJson(res, 504, { error: 'timeout' }, ctx.cors);
      return { status: 504, deviceId: device.deviceId };
    }

    if (!outcome.ok || !isCompleteResult(outcome.value)) {
      throw new HttpError(500, 'internal_error');
    }
    if (JSON.stringify(outcome.value.session).length > MAX_STORED_SNAPSHOT) {
      throw new HttpError(500, 'internal_error');
    }
    ctx.store.saveSession(device.deviceId, resolved.sessionId, outcome.value.session);
    writeJson(res, 200, {
      text: outcome.value.text,
      sessionId: resolved.sessionId,
      session: outcome.value.session,
    }, ctx.cors);
    return { status: 200, deviceId: device.deviceId };
  } finally {
    if (!holdUntilSettled) {
      if (releaseSlot) releaseSlot();
      releaseLock();
    }
  }
}

function resolveSession(store, deviceId, body) {
  if (body.sessionId == null) {
    return { sessionId: newSessionId(), coldSnapshot: null };
  }
  if (!isUnpredictableSessionId(body.sessionId)) {
    throw new HttpError(400, 'invalid_request', 'sessionId must be a server-issued id.');
  }
  const sessionId = body.sessionId.toLowerCase();
  if (store.getSession(deviceId, sessionId)) {
    return { sessionId, coldSnapshot: null };
  }
  if (body.session == null) {
    throw new HttpError(404, 'session_not_found');
  }
  return { sessionId, coldSnapshot: validateSessionSnapshot(body.session) };
}

function databaseIsAvailable(store) {
  try {
    return typeof store.probe === 'function' && store.probe() === true;
  } catch {
    return false;
  }
}

function authenticate(req, store) {
  const token = readBearer(req.headers.authorization);
  if (!token) throw new HttpError(401, 'unauthorized', 'Authentication is required.');
  const device = store.findDeviceByTokenHash(sha256(token));
  if (!device) throw new HttpError(401, 'unauthorized', 'Authentication is required.');
  return device;
}

function assertJsonContent(req) {
  const type = String(req.headers['content-type'] || '');
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(400, 'invalid_request', 'Content-Type must be application/json.');
  }
}

function parseJson(raw) {
  if (!raw) throw new HttpError(400, 'invalid_json', 'Malformed JSON.');
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Malformed JSON.');
  }
}

function readLimitedBody(req, maxBytes) {
  const declared = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return Promise.reject(new HttpError(413, 'payload_too_large', 'Request body exceeds the size limit.'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > maxBytes) {
        failed = true;
        reject(new HttpError(413, 'payload_too_large', 'Request body exceeds the size limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => {
      if (!failed) reject(error);
    });
  });
}

function isCompleteResult(value) {
  return Boolean(value)
    && typeof value.text === 'string'
    && value.session != null
    && typeof value.session === 'object'
    && !Array.isArray(value.session);
}

function corsHeaders(req, allowed) {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !allowed.has(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    vary: 'Origin',
    'access-control-allow-headers': 'Authorization, Content-Type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '600',
  };
}

function writeJson(res, status, body, extra) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    ...extra,
  });
  res.end(payload);
}

function mapError(error) {
  if (error instanceof HttpError) return { status: error.status, error: error.error };
  return { status: 500, error: 'internal_error' };
}
