/**
 * Digital Brain core extraction.
 * Run: node tests/digital_brain_engine.test.mjs
 *
 * The reference pipeline below is the pre-extraction live sequence, inlined
 * so it does not call orchestrate(). generateResponse() must match it.
 */
import { buildQuestionFrame, enrichBoundContext } from '../src/assistant/conversation.js';
import { resolveEntities, assessConfidence } from '../src/assistant/entities.js';
import { buildEvidenceSet } from '../src/assistant/knowledge.js';
import { buildResponsePlan } from '../src/assistant/planning.js';
import { LocalProvider } from '../src/assistant/providers.js';
import { looksLikeJobDescription } from '../src/assistant/jdmatch.js';
import { isIncidentalProjectMention, taskAvoidsProjectSelection } from '../src/assistant/reasoning.js';
import defaultMemory from '../src/assistant/memory.js';
import {
  createSession,
  generateResponse,
  serialize,
} from '../src/assistant/engine.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err.message || err) });
    console.log(`FAIL  ${name}`);
    console.log(`      ${err.message || err}`);
  }
}

const JD = [
  'Job description. Requirements. Qualifications. We are looking for an engineer.',
  'Responsibilities include containers, SQL, and version control.',
  'Nice to have: Docker, PostgreSQL, and Git.',
  'About the role. Years of experience. Preferred qualifications include Kubernetes and message queue.',
].join(' ');

function commitmentOf(session) {
  return JSON.stringify(session?.lastCommitment || null);
}

function turnsOf(session) {
  return (session?.turns || []).map((turn) => `${turn.role}:${turn.text}`);
}

/**
 * Original live pipeline: the same stage calls assistant.js made before
 * they moved into engine.js, plus the same memory bookends generateResponse uses.
 */
async function originalPipeline(message, memory, context = {}) {
  const text = String(message || '').trim();
  const intent = Object.prototype.hasOwnProperty.call(context, 'intent')
    ? context.intent
    : (looksLikeJobDescription(text) ? 'jd-match' : null);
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

  const questionFrame = buildQuestionFrame(query, {
    intent,
    focusProject,
    memory,
    awareness: context.awareness || null,
  });
  const entities = resolveEntities(query);
  const evidence = buildEvidenceSet(query, questionFrame, entities.entities);
  const confidence = assessConfidence(evidence, entities.entities);
  const plan = buildResponsePlan(questionFrame, entities, evidence, confidence);
  const response = await LocalProvider.generate(query, {
    memory,
    intent,
    questionFrame,
    entities,
    evidence,
    confidence,
    plan,
    focusProject,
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
  return response;
}

async function withStablePhrases(fn) {
  const random = Math.random;
  Math.random = () => 0;
  try {
    return await fn();
  } finally {
    Math.random = random;
  }
}

async function compareTurn(message, context) {
  return withStablePhrases(async () => {
    const engine = await generateResponse({
      message,
      context,
      session: createSession(),
    });
    const referenceSession = createSession();
    const original = await originalPipeline(message, referenceSession, context);
    const reference = serialize(referenceSession);
    assert(engine.text === original.text, `text diverged for: ${message.slice(0, 80)}\nENGINE:\n${engine.text}\nORIGINAL:\n${original.text}`);
    assert(engine.session.lastProject === reference.lastProject, `lastProject ${engine.session.lastProject} vs ${reference.lastProject}`);
    assert(engine.session.activeMode === reference.activeMode, `activeMode ${engine.session.activeMode} vs ${reference.activeMode}`);
    assert(commitmentOf(engine.session) === commitmentOf(reference), `commitment diverged for: ${message.slice(0, 80)}`);
    assert(JSON.stringify(engine.session.usedPhraseKeys) === JSON.stringify(reference.usedPhraseKeys), 'phrase keys diverged');
    assert(JSON.stringify(turnsOf(engine.session)) === JSON.stringify(turnsOf(reference)), 'turns diverged');
    return engine;
  });
}

await test('normal project question answers from QueryForge records', async () => {
  const engine = await compareTurn('What does a user provide to QueryForgeAI before generating SQL?');
  assert(/schema_def|schema\/DDL|pasted schema|dialect/i.test(engine.text), engine.text);
  assert(engine.session.turns.length === 2, 'user and assistant turns');
  assert(engine.session.turns[0].role === 'user');
  assert(engine.session.turns[1].role === 'assistant');
  assert(engine.session.lastProject === 'queryforge' || engine.session.lastCommitment?.projectId === 'queryforge', JSON.stringify(engine.session.lastCommitment));
});

await test('follow-up stays on the project bound in the session', async () => {
  await withStablePhrases(async () => {
    const first = await generateResponse({
      message: 'Tell me about QueryForgeAI',
      session: createSession(),
    });
    const follow = await generateResponse({
      message: 'Tell me more.',
      session: createSession(first.session),
    });
    const fresh = await generateResponse({
      message: 'Tell me more.',
      session: createSession(),
    });
    assert(/QueryForge/i.test(follow.text), follow.text);
    assert(follow.session.lastProject === 'queryforge' || follow.session.lastCommitment?.projectId === 'queryforge', JSON.stringify(follow.session.lastCommitment));
    assert(follow.text !== fresh.text, 'an empty session produced the same follow-up');
    assert(fresh.session.lastProject !== 'queryforge' || !/QueryForgeAI turns/i.test(fresh.text));
  });
});

await test('project memory does not leak across two conversations', async () => {
  await withStablePhrases(async () => {
    const queryforge = createSession();
    const reporadar = createSession();
    await generateResponse({ message: 'Tell me about QueryForgeAI', session: queryforge });
    await generateResponse({ message: 'Tell me about RepoRadarAI', session: reporadar });
    const left = await generateResponse({ message: 'Tell me more.', session: queryforge });
    const right = await generateResponse({ message: 'Tell me more.', session: reporadar });
    assert(/QueryForge/i.test(left.text), left.text);
    assert(/RepoRadar/i.test(right.text), right.text);
    assert(left.text !== right.text, 'sessions produced the same follow-up');
    assert(queryforge.usedPhraseKeys !== reporadar.usedPhraseKeys, 'phrase ledgers are the same Set');
    const leftProjects = queryforge.turns.map((turn) => turn.text).join('\n');
    const rightProjects = reporadar.turns.map((turn) => turn.text).join('\n');
    assert(!/Tell me about RepoRadarAI/.test(leftProjects), 'RepoRadar question landed in the QueryForge session');
    assert(!/Tell me about QueryForgeAI/.test(rightProjects), 'QueryForge question landed in the RepoRadar session');
  });
});

await test('serialize and createSession restore follow-up behavior', async () => {
  await withStablePhrases(async () => {
    const live = createSession();
    const first = await generateResponse({ message: 'Tell me about QueryForgeAI', session: live });
    const snapshot = first.session;
    const restored = createSession(snapshot);
    assert(restored.lastProject === live.lastProject, `${restored.lastProject} vs ${live.lastProject}`);
    assert(commitmentOf(serialize(restored)) === commitmentOf(snapshot), 'commitment did not round-trip');
    assert(JSON.stringify([...restored.usedPhraseKeys]) === JSON.stringify(snapshot.usedPhraseKeys), 'phrase keys did not round-trip');
    assert(restored.turns.length === snapshot.turns.length, 'turns did not round-trip');
    const fromLive = await generateResponse({ message: 'Tell me more.', session: live });
    const fromRestored = await generateResponse({ message: 'Tell me more.', session: restored });
    assert(fromLive.text === fromRestored.text, `restored follow-up diverged\nLIVE:\n${fromLive.text}\nRESTORED:\n${fromRestored.text}`);
    assert(commitmentOf(fromLive.session) === commitmentOf(fromRestored.session), 'restored commitment diverged');
  });
});

await test('missing awareness context still answers', async () => {
  const without = await generateResponse({
    message: 'How does it work?',
    context: {},
    session: createSession(),
  });
  assert(typeof without.text === 'string' && without.text.trim().length > 0, 'empty answer without awareness');
  assert(without.session && Array.isArray(without.session.turns), 'session missing');
  const withViewport = await generateResponse({
    message: 'How does it work?',
    context: { awareness: { currentProject: 'queryforge' } },
    session: createSession(),
  });
  assert(typeof withViewport.text === 'string' && withViewport.text.trim().length > 0, 'empty answer with awareness');
});

await test('explicit jd-match intent uses the job-description scorer', async () => {
  const engine = await compareTurn(JD, { intent: 'jd-match' });
  assert(/not a proficiency score/i.test(engine.text), engine.text.slice(0, 180));
  assert(/The posting names Docker/i.test(engine.text), 'Docker evidence missing');
  assert(/The posting names PostgreSQL/i.test(engine.text), 'PostgreSQL evidence missing');
  assert(/message queue/i.test(engine.text), 'Kafka alias evidence missing');
  assert(engine.session.turns[0].entities?.skipProfileIngest === true, 'JD turn ingested visitor vocabulary');
});

await test('representative queries match the original pipeline', async () => {
  const queries = [
    { message: 'Hi' },
    { message: 'Is QueryForgeAI built with Flask?' },
    { message: 'What is SRIIVERSEAI?' },
    { message: 'Tell me about QueryForgeAI' },
    { message: JD, context: { intent: 'jd-match' } },
  ];
  for (const item of queries) {
    await compareTurn(item.message, item.context);
  }
  await withStablePhrases(async () => {
    let engineSession = createSession();
    const referenceSession = createSession();
    const messages = ['Tell me about QueryForgeAI', 'Tell me more.'];
    for (const message of messages) {
      const engine = await generateResponse({ message, session: engineSession });
      const original = await originalPipeline(message, referenceSession);
      assert(engine.text === original.text, `multi-turn diverged on: ${message}\nENGINE:\n${engine.text}\nORIGINAL:\n${original.text}`);
      engineSession = createSession(engine.session);
    }
    const reference = serialize(referenceSession);
    assert(commitmentOf(engineSession) === commitmentOf(reference), 'multi-turn commitment diverged');
  });
});

await test('conversationHistory seeds an empty session and does not clobber a restored one', async () => {
  const seeded = await generateResponse({
    message: 'What is SRIIVERSEAI?',
    conversationHistory: [
      { role: 'user', text: 'Tell me about QueryForgeAI' },
      { role: 'assistant', text: 'QueryForgeAI is a SQL assistant.' },
    ],
  });
  assert(seeded.session.turns[0].text === 'Tell me about QueryForgeAI', 'history was not seeded');
  assert(seeded.session.turns[2].text === 'What is SRIIVERSEAI?', 'current message missing');
  assert(seeded.session.turns.length === 4, `turn count ${seeded.session.turns.length}`);
  assert(seeded.session.lastProject == null, 'history text alone selected a project');

  const again = await generateResponse({
    message: 'Hi',
    conversationHistory: [{ role: 'user', text: 'this should not be prepended' }],
    session: createSession(seeded.session),
  });
  assert(!again.session.turns.some((turn) => /should not be prepended/.test(turn.text)), 'history overwrote a restored session');
  assert(again.session.turns.some((turn) => turn.text === 'What is SRIIVERSEAI?'), 'restored turns were dropped');
});

await test('isolated sessions do not write the portfolio singleton', async () => {
  const before = defaultMemory.turns.length;
  await generateResponse({
    message: 'Tell me about QueryForgeAI',
    session: createSession(),
  });
  assert(defaultMemory.turns.length === before, 'default Memory singleton gained a turn');
  assert(!defaultMemory.turns.some((turn) => /Tell me about QueryForgeAI/.test(turn.text)), 'singleton absorbed an isolated turn');
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
