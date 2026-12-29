/**
 * engine.js — framework-independent Digital Brain entry.
 *
 * Reproduces the live portfolio sequence without DOM, streaming, tools,
 * or remote providers:
 *
 *   buildQuestionFrame → resolveEntities → buildEvidenceSet
 *   → assessConfidence → buildResponsePlan → LocalProvider.generate
 *
 * The portfolio page still calls getProvider() after buildPipelineContext()
 * so a configured remote provider keeps working. This module always
 * generates with the exported LocalProvider.
 */
import { buildQuestionFrame, enrichBoundContext } from './conversation.js';
import { resolveEntities, assessConfidence } from './entities.js';
import { buildEvidenceSet } from './knowledge.js';
import { buildResponsePlan } from './planning.js';
import { LocalProvider } from './providers.js';
import { createSession, serialize } from './memory.js';
import { looksLikeJobDescription } from './jdmatch.js';
import { isIncidentalProjectMention, taskAvoidsProjectSelection } from './reasoning.js';

export { createSession, serialize };

function isLiveSession(value) {
  return Boolean(value)
    && typeof value.add === 'function'
    && typeof value.bindConversationState === 'function'
    && typeof value.hasUsedPhrase === 'function';
}

function seedHistory(memory, history) {
  if (!Array.isArray(history) || memory.turns.length) return;
  for (const turn of history) {
    if (!turn || (turn.role !== 'user' && turn.role !== 'assistant')) continue;
    const text = String(turn.text || '');
    if (!text) continue;
    memory.add(turn.role, text, turn.entities || {});
  }
}

/**
 * Stages shared with the portfolio orchestrator. Does not call a provider.
 * `awareness` is optional; a missing viewport does not change the stage order.
 */
export function buildPipelineContext(query, {
  memory = null,
  intent = null,
  focusProject = null,
  awareness = null,
  awarenessContext = '',
  visitorProfile = null,
} = {}) {
  const questionFrame = buildQuestionFrame(query, { intent, focusProject, memory, awareness });
  const entities = resolveEntities(query);
  const evidence = buildEvidenceSet(query, questionFrame, entities.entities);
  const confidence = assessConfidence(evidence, entities.entities);
  const plan = buildResponsePlan(questionFrame, entities, evidence, confidence);
  return {
    memory,
    intent,
    questionFrame,
    entities,
    evidence,
    confidence,
    plan,
    focusProject,
    awarenessContext,
    visitorProfile: visitorProfile || memory?.profile?.toJSON?.() || {},
  };
}

/** Live local sequence. Always uses LocalProvider, never getProvider(). */
export async function orchestrate(query, ctx = {}) {
  const pipeline = buildPipelineContext(query, ctx);
  return LocalProvider.generate(query, pipeline);
}

function resolveIntent(message, context) {
  if (Object.prototype.hasOwnProperty.call(context, 'intent')) return context.intent;
  return looksLikeJobDescription(message) ? 'jd-match' : null;
}

/**
 * One turn of the Digital Brain.
 *
 * `session` is a live createSession() object or a serialize() snapshot.
 * When it is omitted, `conversationHistory` seeds prior turns only.
 * A restored session is authoritative and is not merged with history.
 *
 * @returns {Promise<{ text: string, session: object }>}
 */
export async function generateResponse({
  message,
  conversationHistory,
  context = {},
  session,
} = {}) {
  const text = String(message || '').trim();
  const memory = isLiveSession(session) ? session : createSession(session || null);
  seedHistory(memory, conversationHistory);

  if (!text) return { text: '', session: serialize(memory) };

  const intent = resolveIntent(text, context);
  const isJD = intent === 'jd-match' || looksLikeJobDescription(text);
  memory.add('user', text, { skipProfileIngest: isJD });

  let query = text;
  let focusProject = null;
  if (intent === 'jd-match') {
    focusProject = memory.lastProject;
  } else {
    const projectIds = Array.isArray(memory.lastCommitment?.projectIds)
      ? memory.lastCommitment.projectIds.filter(Boolean)
      : [];
    const pendingClarification = memory.lastCommitment?.task === 'context_clarify'
      && memory.lastCommitment?.pendingProject === true;
    const resolved = enrichBoundContext(text, {
      lastProject: memory.lastProject,
      projectIds,
      awarenessProject: context.awareness?.currentProject || null,
      pendingClarification,
    });
    query = resolved.query;
    focusProject = resolved.focusProject;
  }

  const response = await orchestrate(query, {
    memory,
    intent,
    focusProject,
    awareness: context.awareness || null,
    awarenessContext: context.awarenessContext || '',
    visitorProfile: memory.profile?.toJSON?.() || {},
  });

  const spokenTask = response.payload?._portfolioIntelligence
    || response.payload?._reasoningStrategy?.task
    || null;
  const resolvedProject = (isIncidentalProjectMention(text) || taskAvoidsProjectSelection(spokenTask))
    ? null
    : (focusProject || response.payload?.project?.id || response.payload?.projectA?.id || null);
  memory.add('assistant', response.text, { project: resolvedProject });

  return {
    text: response.text || '',
    session: serialize(memory),
  };
}
