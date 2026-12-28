/**
 * memory.js — Conversation memory + Visitor Profile for SRIIVERSE AI 2.0.
 *
 * Sliding-window memory of recent turns + rolling summary (unchanged from v2).
 * NEW: VisitorProfile model — silently infers visitor type and focus area
 * from their vocabulary so the assistant can personalize every response.
 *
 * The default export is the portfolio page's single visitor session. It
 * persists in sessionStorage. createSession() returns a separate in-memory
 * session for callers that host more than one conversation, including Node.
 * Those isolated sessions do not read or write sessionStorage.
 */

import { logWarn } from '../log.js';

const MAX_TURNS = 10;
const SUMMARY_EVERY = 6;
// v4 (Sprint 3): added activeTopic + usedPhraseKeys. No migration from v3 —
// same "tolerant defaults on load" strategy already used across prior bumps;
// an old v3 sessionStorage entry is simply not read, a fresh v4 record starts.
const STORAGE_KEY = 'sriiverse.memory.v4';

/* ============================================================
   VISITOR PROFILE SIGNALS
   Used to classify the visitor as they converse.
   ============================================================ */
const PROFILE_SIGNALS = {
  recruiter:  /\b(recruit|hir(e|ing)|employ|candidate|team|opening|role|position|looking for|seeking|fit for|on behalf)\b/i,
  engineer:   /\b(implement|codebase|refactor|optimiz|debug|system|deploy|architecture|build|scale|latency|throughput|api|rest|auth|docker|sql|nosql|orm)\b/i,
  founder:    /\b(startup|product|ship|mvp|customers|revenue|business|growth|traction|founder|co.?found)\b/i,
  student:    /\b(learn(ing)?|intern|fresher|graduate|college|university|student|placement|campus|resume)\b/i,
};

const FOCUS_SIGNALS = {
  backend:   /\b(backend|server|api|flask|fastapi|python|rest|auth|database|sql|postgresql|mongodb|docker|microservice)\b/i,
  ai:        /\b(ai|ml|llm|gpt|gemini|claude|ollama|llama|rag|vector|embed|prompt|model|inference|fine.?tun)\b/i,
  database:  /\b(database|sql|postgres|mongo|query|schema|index|orm|execution plan|optimization|nosql|db)\b/i,
  frontend:  /\b(frontend|react|typescript|tailwind|ui|ux|design|css|component|interface|animation)\b/i,
  fullstack: /\b(full.?stack|end.?to.?end|product|feature|ship|deploy|full.?product)\b/i,
};

/* ============================================================
   VISITOR PROFILE CLASS
   ============================================================ */
class VisitorProfile {
  constructor() {
    this.type = 'unknown';            // 'unknown' | 'recruiter' | 'engineer' | 'founder' | 'student'
    this.focusArea = null;            // 'backend' | 'ai' | 'database' | 'frontend' | 'fullstack'
    this.projectsViewed = new Set();  // project ids discussed
    this.questionsAsked = 0;
    this.interests = new Set();       // tech keywords mentioned
    this.inferredRole = '';           // e.g. "backend recruiter", "AI engineer"
    this._typeScores = { recruiter: 0, engineer: 0, founder: 0, student: 0 };
    this._focusScores = { backend: 0, ai: 0, database: 0, frontend: 0, fullstack: 0 };
  }

  /** Update profile from a new user message. */
  ingest(text, entities = {}) {
    this.questionsAsked++;

    // Score visitor type
    for (const [type, rx] of Object.entries(PROFILE_SIGNALS)) {
      const matches = text.match(rx);
      if (matches) this._typeScores[type] += matches.length;
    }

    // Score focus area
    for (const [area, rx] of Object.entries(FOCUS_SIGNALS)) {
      const matches = text.match(rx);
      if (matches) {
        this._focusScores[area] += matches.length;
        // Extract individual keywords as interests
        text.match(rx)?.forEach((m) => this.interests.add(m.toLowerCase().trim()));
      }
    }

    // Track project engagement
    if (entities.project) this.projectsViewed.add(entities.project);

    // Resolve dominant type
    const topType = Object.entries(this._typeScores).sort((a, b) => b[1] - a[1])[0];
    if (topType[1] > 0) this.type = topType[0];

    // Resolve dominant focus
    const topFocus = Object.entries(this._focusScores).sort((a, b) => b[1] - a[1])[0];
    if (topFocus[1] > 0) this.focusArea = topFocus[0];

    // Build human-readable inferred role
    this._buildInferredRole();
  }

  _buildInferredRole() {
    if (this.type === 'unknown' && !this.focusArea) {
      this.inferredRole = '';
      return;
    }
    const parts = [];
    if (this.focusArea) parts.push(this.focusArea);
    if (this.type !== 'unknown') parts.push(this.type);
    this.inferredRole = parts.join(' ');
  }

  /** Returns true if enough signal to show profile badge. */
  get isInferred() {
    return this.questionsAsked >= 2 && (this.type !== 'unknown' || this.focusArea !== null);
  }

  /** Serializable snapshot. */
  toJSON() {
    return {
      type: this.type,
      focusArea: this.focusArea,
      projectsViewed: [...this.projectsViewed],
      questionsAsked: this.questionsAsked,
      interests: [...this.interests],
      inferredRole: this.inferredRole,
      _typeScores: this._typeScores,
      _focusScores: this._focusScores,
    };
  }

  fromJSON(data) {
    if (!data) return;
    this.type = data.type || 'unknown';
    this.focusArea = data.focusArea || null;
    this.projectsViewed = new Set(data.projectsViewed || []);
    this.questionsAsked = data.questionsAsked || 0;
    this.interests = new Set(data.interests || []);
    this.inferredRole = data.inferredRole || '';
    this._typeScores = data._typeScores || { recruiter: 0, engineer: 0, founder: 0, student: 0 };
    this._focusScores = data._focusScores || { backend: 0, ai: 0, database: 0, frontend: 0, fullstack: 0 };
  }
}

/* ============================================================
   MEMORY CLASS (v3 — extends v2 with VisitorProfile)
   ============================================================ */
class Memory {
  /**
   * @param {{ persist?: boolean, stored?: object|null }} [options]
   *   persist defaults to true for the portfolio singleton.
   *   Isolated sessions pass persist:false and never touch sessionStorage.
   */
  constructor(options = {}) {
    this.turns = [];
    this.summary = '';
    this.lastProject = null;
    this.profile = new VisitorProfile();
    // Sprint 3 — cheap "what are we talking about" signal for buildFollowups(),
    // and a small repetition-avoidance ledger for providers.js's phrase variants.
    this.activeTopic = null;
    this.usedPhraseKeys = new Set();
    // V4.5 Mod 2 — bound follow-up state (session only)
    this.activeMode = null;
    this.lastCommitment = null; // { projectId, name, task }
    this._persist = options.persist !== false;
    if (options.stored) this._applySnapshot(options.stored);
    else if (this._persist) this._load();
  }

  /* ---------- persistence ---------- */
  _applySnapshot(data) {
    if (!data || typeof data !== 'object') return;
    this.turns = Array.isArray(data.turns) ? data.turns.map((turn) => ({ ...turn })) : [];
    this.summary = data.summary || '';
    this.lastProject = data.lastProject || null;
    this.activeTopic = data.activeTopic || null;
    this.activeMode = data.activeMode || null;
    this.lastCommitment = data.lastCommitment
      ? JSON.parse(JSON.stringify(data.lastCommitment))
      : null;
    this.usedPhraseKeys = new Set(data.usedPhraseKeys || []);
    if (data.profile) this.profile.fromJSON(data.profile);
  }

  _load() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      this._applySnapshot(JSON.parse(raw));
    } catch (e) { logWarn('memory', 'Ignoring corrupt sessionStorage data.', e); }
  }

  _save() {
    if (!this._persist) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(serialize(this)));
    } catch (e) { logWarn('memory', 'sessionStorage unavailable — memory will not persist this session.', e); }
  }

  /* ---------- API ---------- */

  /**
   * Add a turn. `entities` can include:
   *   - { project }             focus tracking (existing, unchanged)
   *   - { skipProfileIngest }   Sprint 3 — set true for turns whose text
   *     isn't the visitor's own vocabulary (a pasted job description, an
   *     interview answer) so VisitorProfile isn't corrupted by scoring it.
   */
  add(role, text, entities = {}) {
    this.turns.push({ role, text, ts: Date.now(), entities });
    const compared = Array.isArray(this.lastCommitment?.projectIds)
      && this.lastCommitment.projectIds.length >= 2;
    if (entities.project && !compared) this.lastProject = entities.project;

    // Update visitor profile on user turns — skipped for turns whose text
    // isn't the visitor's own words (see entities.skipProfileIngest above).
    if (role === 'user' && !entities.skipProfileIngest) {
      this.profile.ingest(text, entities);
    }

    if (this.turns.length > MAX_TURNS) {
      const dropped = this.turns.splice(0, this.turns.length - MAX_TURNS);
      this._summarize(dropped);
    }
    this._save();
  }

  /** Record which topic the conversation is currently about (Sprint 3). */
  setActiveTopic(topic) {
    if (topic) this.activeTopic = topic;
  }

  /**
   * V4.5 Mod 2 — bind follow-ups to the last commitment (project + mode).
   * Session-only; does not invent facts.
   */
  bindConversationState({ projectId, mode, commitment, clearProject } = {}) {
    if (clearProject || (Array.isArray(commitment?.projectIds) && commitment.projectIds.length >= 2)) {
      this.lastProject = null;
    } else if (projectId) {
      this.lastProject = projectId;
    }
    if (mode) this.activeMode = mode;
    if (commitment) this.lastCommitment = commitment;
    this._save();
  }

  /** Has this phrase-variant key already been shown this session? */
  hasUsedPhrase(key) { return this.usedPhraseKeys.has(key); }

  /** Record a phrase-variant key as shown this session. */
  markPhraseUsed(key) { this.usedPhraseKeys.add(key); this._save(); }

  /** Get the recent conversation window (oldest→newest). */
  recent(limit = MAX_TURNS) {
    return this.turns.slice(-limit);
  }

  /** Human-readable transcript for the reasoning layer. */
  transcript(limit = 6) {
    const recent = this.recent(limit);
    if (!recent.length && !this.summary) return '';
    const parts = [];
    if (this.summary) parts.push(`[Earlier summary: ${this.summary}]`);
    recent.forEach((t) => parts.push(`${t.role === 'user' ? 'Visitor' : 'SRIIVERSE AI'}: ${t.text}`));
    return parts.join('\n');
  }

  /** Resolve "it", "that", "the second one", etc. using focus. */
  resolveEntity(query) {
    const q = (query || '').toLowerCase();
    const needsAntecedent = /\b(it|that|this|its|the (second|third|first|last|other|next) one|the (project|app|one)|both|them)\b/.test(q);
    if (!needsAntecedent && !this.lastProject) return null;
    return this.lastProject || null;
  }

  get lastUserTurn() { return [...this.turns].reverse().find((t) => t.role === 'user'); }
  get turnCount() { return this.turns.length; }

  clear() {
    this.turns = [];
    this.summary = '';
    this.lastProject = null;
    this.activeTopic = null;
    this.activeMode = null;
    this.lastCommitment = null;
    this.usedPhraseKeys = new Set();
    this.profile = new VisitorProfile();
    this._save();
  }

  /* ---------- internal ---------- */
  _summarize(oldTurns) {
    const userIntents = oldTurns
      .filter((t) => t.role === 'user')
      .map((t) => t.text)
      .join(' | ');
    const projects = [...new Set(oldTurns.filter((t) => t.entities?.project).map((t) => t.entities.project))];
    const parts = [];
    if (userIntents) parts.push(`asked about: ${userIntents.slice(0, 200)}`);
    if (projects.length) parts.push(`discussed projects: ${projects.join(', ')}`);
    this.summary = parts.join('; ').slice(0, 280);
  }
}

/**
 * A conversation that does not share turns, commitments, or phrase keys
 * with the portfolio singleton or with any other session.
 * `stored` is a serialize() snapshot, or null for an empty session.
 */
export function createSession(stored) {
  return new Memory({ persist: false, stored: stored || null });
}

/** JSON-safe snapshot of the fields the live Memory class persists. */
export function serialize(session) {
  const profile = typeof session?.profile?.toJSON === 'function'
    ? session.profile.toJSON()
    : (session?.profile || {
      type: 'unknown',
      focusArea: null,
      projectsViewed: [],
      questionsAsked: 0,
      interests: [],
      inferredRole: '',
      _typeScores: { recruiter: 0, engineer: 0, founder: 0, student: 0 },
      _focusScores: { backend: 0, ai: 0, database: 0, frontend: 0, fullstack: 0 },
    });
  return {
    turns: (session?.turns || []).slice(-MAX_TURNS).map((turn) => ({ ...turn })),
    summary: session?.summary || '',
    lastProject: session?.lastProject || null,
    activeTopic: session?.activeTopic || null,
    activeMode: session?.activeMode || null,
    lastCommitment: session?.lastCommitment
      ? JSON.parse(JSON.stringify(session.lastCommitment))
      : null,
    usedPhraseKeys: [...(session?.usedPhraseKeys || [])],
    profile,
  };
}

export const memory = new Memory();
export default memory;
