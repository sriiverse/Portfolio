import { HttpError } from './errors.js';

const MAX_MESSAGE_CHARS = 8000;
const MAX_TURN_CHARS = 32_000;
const MAX_TURNS = 10;
const MAX_SUMMARY = 280;
const MAX_SNAPSHOT_CHARS = 200_000;

const SNAPSHOT_KEYS = new Set([
  'turns',
  'summary',
  'lastProject',
  'activeTopic',
  'activeMode',
  'lastCommitment',
  'usedPhraseKeys',
  'profile',
]);
const TURN_KEYS = new Set(['role', 'text', 'ts', 'entities']);
const PROFILE_KEYS = new Set([
  'type',
  'focusArea',
  'projectsViewed',
  'questionsAsked',
  'interests',
  'inferredRole',
  '_typeScores',
  '_focusScores',
]);
const VISITOR_TYPES = new Set(['unknown', 'recruiter', 'engineer', 'founder', 'student']);
const FOCUS_AREAS = new Set(['backend', 'ai', 'database', 'frontend', 'fullstack']);
const TYPE_SCORE_KEYS = ['recruiter', 'engineer', 'founder', 'student'];
const FOCUS_SCORE_KEYS = ['backend', 'ai', 'database', 'frontend', 'fullstack'];
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SLUG = /^[a-z0-9_-]{1,64}$/;

export function parseChatBody(value, maxMessageChars = MAX_MESSAGE_CHARS) {
  if (!isPlainObject(value)) {
    throw new HttpError(400, 'invalid_request', 'Expected a JSON object.');
  }
  rejectUnknown(value, new Set(['message', 'sessionId', 'session']));
  if (typeof value.message !== 'string') {
    throw new HttpError(400, 'invalid_request', 'message must be a string.');
  }
  const message = value.message.trim();
  if (!message) {
    throw new HttpError(400, 'invalid_request', 'message is required.');
  }
  if (message.length > maxMessageChars) {
    throw new HttpError(413, 'payload_too_large', 'message exceeds the size limit.');
  }
  if (value.sessionId != null && typeof value.sessionId !== 'string') {
    throw new HttpError(400, 'invalid_request', 'sessionId must be a string.');
  }
  if (value.session != null && !isPlainObject(value.session)) {
    throw new HttpError(400, 'invalid_request', 'session must be an object.');
  }
  return {
    message,
    sessionId: value.sessionId ?? null,
    session: value.session ?? null,
  };
}

export function parsePairBody(value) {
  if (!isPlainObject(value)) {
    throw new HttpError(400, 'invalid_request', 'Expected a JSON object.');
  }
  rejectUnknown(value, new Set(['code']));
  if (typeof value.code !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(value.code)) {
    throw new HttpError(401, 'unauthorized', 'Pairing code was rejected.');
  }
  return { code: value.code };
}

/**
 * Accept a serialize() snapshot and nothing else.
 * Called only for a cold restore when this device has no stored row.
 */
export function validateSessionSnapshot(value) {
  if (!isPlainObject(value)) {
    throw new HttpError(400, 'invalid_request', 'session must be an object.');
  }
  const serialized = JSON.stringify(value);
  if (serialized.length > MAX_SNAPSHOT_CHARS) {
    throw new HttpError(413, 'payload_too_large', 'session exceeds the size limit.');
  }
  const keys = Object.keys(value);
  if (keys.length !== SNAPSHOT_KEYS.size || keys.some((key) => !SNAPSHOT_KEYS.has(key))) {
    throw new HttpError(400, 'invalid_request', 'session has an unexpected shape.');
  }
  return {
    turns: validateTurns(value.turns),
    summary: boundedString(value.summary, MAX_SUMMARY, 'summary'),
    lastProject: optionalSlug(value.lastProject, 'lastProject'),
    activeTopic: optionalShort(value.activeTopic, 'activeTopic'),
    activeMode: optionalShort(value.activeMode, 'activeMode'),
    lastCommitment: value.lastCommitment == null ? null : plainTree(value.lastCommitment, 'lastCommitment'),
    usedPhraseKeys: validatePhraseKeys(value.usedPhraseKeys),
    profile: validateProfile(value.profile),
  };
}

function validateTurns(turns) {
  if (!Array.isArray(turns) || turns.length > MAX_TURNS) {
    throw new HttpError(400, 'invalid_request', 'session.turns is invalid.');
  }
  return turns.map((turn) => {
    if (!isPlainObject(turn)) {
      throw new HttpError(400, 'invalid_request', 'session.turns is invalid.');
    }
    rejectUnknown(turn, TURN_KEYS);
    if (turn.role !== 'user' && turn.role !== 'assistant') {
      throw new HttpError(400, 'invalid_request', 'session.turns is invalid.');
    }
    if (typeof turn.text !== 'string' || turn.text.length > MAX_TURN_CHARS) {
      throw new HttpError(400, 'invalid_request', 'session.turns is invalid.');
    }
    const next = { role: turn.role, text: turn.text, entities: {} };
    if (turn.ts != null) {
      if (typeof turn.ts !== 'number' || !Number.isFinite(turn.ts) || turn.ts < 0 || turn.ts > 1e15) {
        throw new HttpError(400, 'invalid_request', 'session.turns is invalid.');
      }
      next.ts = turn.ts;
    }
    if (turn.entities != null) {
      next.entities = plainTree(turn.entities, 'entities');
    }
    return next;
  });
}

function validatePhraseKeys(keys) {
  if (!Array.isArray(keys) || keys.length > 400) {
    throw new HttpError(400, 'invalid_request', 'session.usedPhraseKeys is invalid.');
  }
  return keys.map((key) => {
    if (typeof key !== 'string' || key.length < 1 || key.length > 160) {
      throw new HttpError(400, 'invalid_request', 'session.usedPhraseKeys is invalid.');
    }
    return key;
  });
}

function validateProfile(profile) {
  if (!isPlainObject(profile)) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  rejectUnknown(profile, PROFILE_KEYS);
  if (!VISITOR_TYPES.has(profile.type)) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  if (profile.focusArea != null && !FOCUS_AREAS.has(profile.focusArea)) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  return {
    type: profile.type,
    focusArea: profile.focusArea ?? null,
    projectsViewed: slugList(profile.projectsViewed, 20),
    questionsAsked: count(profile.questionsAsked),
    interests: stringList(profile.interests, 80, 64),
    inferredRole: boundedString(profile.inferredRole ?? '', 120, 'inferredRole'),
    _typeScores: scoreMap(profile._typeScores, TYPE_SCORE_KEYS),
    _focusScores: scoreMap(profile._focusScores, FOCUS_SCORE_KEYS),
  };
}

function scoreMap(value, keys) {
  if (!isPlainObject(value) || Object.keys(value).length !== keys.length) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  const next = {};
  for (const key of keys) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0 || value[key] > 100_000) {
      throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
    }
    next[key] = value[key];
  }
  return next;
}

function slugList(value, max) {
  if (!Array.isArray(value) || value.length > max) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  return value.map((item) => {
    if (typeof item !== 'string' || !SLUG.test(item)) {
      throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
    }
    return item;
  });
}

function stringList(value, maxItems, maxLen) {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  return value.map((item) => {
    if (typeof item !== 'string' || item.length > maxLen) {
      throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
    }
    return item;
  });
}

function count(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100_000) {
    throw new HttpError(400, 'invalid_request', 'session.profile is invalid.');
  }
  return value;
}

function optionalSlug(value, label) {
  if (value == null) return null;
  if (typeof value !== 'string' || !SLUG.test(value)) {
    throw new HttpError(400, 'invalid_request', `${label} is invalid.`);
  }
  return value;
}

function optionalShort(value, label) {
  if (value == null) return null;
  return boundedString(value, 80, label);
}

function boundedString(value, max, label) {
  if (typeof value !== 'string' || value.length > max) {
    throw new HttpError(400, 'invalid_request', `${label} is invalid.`);
  }
  return value;
}

function plainTree(value, label) {
  const serialized = JSON.stringify(value);
  if (!serialized || serialized.length > 8192) {
    throw new HttpError(400, 'invalid_request', `${label} is invalid.`);
  }
  assertPlain(value, 0);
  return JSON.parse(serialized);
}

function assertPlain(value, depth) {
  if (value == null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new HttpError(400, 'invalid_request', 'session contains a non-finite number.');
    return;
  }
  if (typeof value === 'string') {
    if (value.length > 8000) throw new HttpError(400, 'invalid_request', 'session contains an oversized string.');
    return;
  }
  if (depth > 5) throw new HttpError(400, 'invalid_request', 'session is nested too deeply.');
  if (Array.isArray(value)) {
    if (value.length > 30) throw new HttpError(400, 'invalid_request', 'session contains an oversized list.');
    for (const item of value) assertPlain(item, depth + 1);
    return;
  }
  if (!isPlainObject(value)) {
    throw new HttpError(400, 'invalid_request', 'session contains an unsupported value.');
  }
  const keys = Object.keys(value);
  if (keys.length > 30) throw new HttpError(400, 'invalid_request', 'session contains an oversized object.');
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key) || key.length > 64) {
      throw new HttpError(400, 'invalid_request', 'session contains an unsupported field.');
    }
    assertPlain(value[key], depth + 1);
  }
}

function rejectUnknown(value, allowed) {
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key) || !allowed.has(key)) {
      throw new HttpError(400, 'invalid_request', 'Unexpected field.');
    }
  }
}

function isPlainObject(value) {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
