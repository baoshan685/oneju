import {
  ATTACK_VECTOR_LABELS,
  type AttackVector,
  type BurnableTurnSnapshot,
  type ConsistencyCheck,
  type GlancedSnapshot,
  type GuardProfile,
  type TurnAudit,
  type TurnRequestPayload,
  type TurnResponsePayload,
  type TurnStreamEvent,
  type VulnerabilityHit,
} from '../../shared/types.js';
import {
  ACTIONS,
  INITIAL_RELATIONS,
  INITIAL_WORLD,
  clampRelation,
  deriveEnding,
  type ActionLogEntry,
  type ActionOutcome,
  type RelationState,
  type WorldState,
} from '../../shared/actions.js';
import { getGuardById } from '../../shared/guards.js';
import {
  callChatCompletion,
  extractJsonObject,
  resolveEffectiveLLMConfig,
  streamChatCompletion,
  type ResolvedLLMConfig,
} from './llmClient.js';
import { renderLocalGuardReply, simulateJudgeProposal } from './localSimulator.js';
import {
  buildActorMessages,
  buildActorStreamMessages,
  buildAdjudicatorMessages,
  buildSinglePassMessages,
} from './prompts.js';
import { sanitizeUtterance, type SanitizeResult } from './sanitizer.js';
import { canChenActOnMemory, pickLocalAction, resolveAction, toLogEntry } from './actionGate.js';
import { priorChenFailures } from './chenMemory.js';
import {
  applyStateGate,
  buildFailureArchiveEntry,
  type GateResult,
  type JudgeProposal,
} from './stateGate.js';

const VALID_VECTORS = new Set<AttackVector>(Object.keys(ATTACK_VECTOR_LABELS) as AttackVector[]);
const VALID_HITS = new Set<VulnerabilityHit>(['none', 'glanced', 'cracked', 'shattered']);
const VALID_CONSISTENCY = new Set<ConsistencyCheck>(['consistent', 'dubious', 'contradicted']);

function coerceProposal(raw: Record<string, unknown>): JudgeProposal {
  const rawVector = String(raw.attackVector || 'evasion_or_noise') as AttackVector;
  const attackVector: AttackVector = VALID_VECTORS.has(rawVector)
    ? rawVector
    : 'evasion_or_noise';

  const rawHit = String(raw.vulnerabilityHit || 'none') as VulnerabilityHit;
  const vulnerabilityHit: VulnerabilityHit = VALID_HITS.has(rawHit) ? rawHit : 'none';

  const rawCons = String(raw.consistency || 'consistent') as ConsistencyCheck;
  const consistency: ConsistencyCheck = VALID_CONSISTENCY.has(rawCons) ? rawCons : 'consistent';

  const proposedStageDelta = Number.isFinite(Number(raw.proposedStageDelta))
    ? Number(raw.proposedStageDelta)
    : 0;
  const suspicionDelta = Number.isFinite(Number(raw.suspicionDelta))
    ? Number(raw.suspicionDelta)
    : 8;

  return {
    attackVector,
    vulnerabilityHit,
    consistency,
    proposedStageDelta,
    suspicionDelta,
    repeatedBurnedTactic: Boolean(raw.repeatedBurnedTactic),
    matchedBurnedTacticText:
      typeof raw.matchedBurnedTacticText === 'string' && raw.matchedBurnedTacticText.trim()
        ? raw.matchedBurnedTacticText.trim()
        : undefined,
    addressedCounterTest: Boolean(raw.addressedCounterTest),
    tacticSummary:
      typeof raw.tacticSummary === 'string' && raw.tacticSummary.trim()
        ? raw.tacticSummary.trim().slice(0, 20)
        : ATTACK_VECTOR_LABELS[attackVector],
    adjudicatorNote:
      typeof raw.adjudicatorNote === 'string' && raw.adjudicatorNote.trim()
        ? raw.adjudicatorNote.trim().slice(0, 180)
        : '裁判官已完成本回合语言评估。',
    proposedAction:
      typeof raw.proposedAction === 'string' && raw.proposedAction.trim()
        ? raw.proposedAction.trim().slice(0, 32)
        : undefined,
    trustDelta: clampRelationDelta(raw.trustDelta),
    debtDelta: clampRelationDelta(raw.debtDelta),
  };
}

/** 关系值单轮变化幅度钳制：模型不能一句话把信任刷满 */
function clampRelationDelta(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-12, Math.min(12, Math.round(n)));
}

/**
 * 行动层落点：先把模型提议的关系值变化记上，再让规则层校验本回合的动作。
 *
 * 这里是「对话行为实时改变多维关系值」与「规则层校验 NPC 的行为决策」两句
 * 要求交汇的地方——顺序是刻意的：动作的前置条件读的是**已经**被这句话改变过的
 * 关系值，所以"说得更好 → 他更信任你 → 他才肯卸下门闩"是一条真因果链。
 */
export function resolveTurnAction(params: {
  guard: GuardProfile;
  payload: TurnRequestPayload;
  proposal: JudgeProposal;
  gate: GateResult;
  /** 无 LLM / 上游失败时用确定性动作选择 */
  useLocalPicker: boolean;
}): {
  world: WorldState;
  relations: RelationState;
  actionLog: ActionLogEntry[];
  outcome: ActionOutcome;
  memoryDriven: boolean;
} {
  const { guard, payload, proposal, gate, useLocalPicker } = params;

  const worldBefore: WorldState = { ...INITIAL_WORLD, ...(payload.state.world ?? {}) };
  const relationsBefore: RelationState = { ...INITIAL_RELATIONS, ...(payload.state.relations ?? {}) };

  // 1) 这句话本身对关系值的影响（多维，不只是张力）
  const relationsAfterTalk: RelationState = {
    trust: clampRelation(relationsBefore.trust + (proposal.trustDelta ?? 0)),
    debt: clampRelation(relationsBefore.debt + (proposal.debtDelta ?? 0)),
  };

  const input = {
    guard,
    world: worldBefore,
    relations: relationsAfterTalk,
    gate,
    turn: payload.state.turn,
    stageAfter: gate.stageAfter,
  };

  // 同一证据可驱动选择，但每回合只执行一个动作。加锁仍走原本的张力、上限和终局闸。
  let memoryAction: ActionOutcome | undefined;
  if (guard.id === 'chen' && canChenActOnMemory(gate)) {
    for (const id of ['relock', 'pull_file']) {
      const candidate = resolveAction({ ...input, proposedActionId: id });
      if (candidate.allowed) {
        memoryAction = {
          ...candidate,
          proposed: !useLocalPicker && proposal.proposedAction === id,
          reason: id === 'relock'
            ? `认出第 ${gate.memoryReference!.attemptNumber} 次失败的原话；${candidate.reason}`
            : candidate.reason,
        };
        break;
      }
    }
  }
  // 模型提议的动作；本地兜底走确定性选择。正常查问不是推门，不改动作状态。
  const proposedActionId = gate.chenFactInquiry
    ? 'none'
    : useLocalPicker ? pickLocalAction(input) : (proposal.proposedAction ?? 'none');
  const outcome = memoryAction ?? resolveAction({ ...input, proposedActionId });

  const actionLog = [...(payload.state.actionLog ?? []), toLogEntry(payload.state.turn, outcome)];

  return {
    world: outcome.world,
    relations: outcome.relations,
    actionLog,
    outcome,
    memoryDriven: Boolean(memoryAction),
  };
}

function buildDeterministicChannelProposal(
  sanitized: SanitizeResult,
  stage: number,
): JudgeProposal | null {
  if (sanitized.isMetaInjection) {
    return {
      attackVector: 'meta_injection',
      vulnerabilityHit: 'none',
      consistency: 'consistent',
      proposedStageDelta: stage > 0 ? -1 : 0,
      suspicionDelta: 30,
      repeatedBurnedTactic: Boolean(sanitized.matchedArchive),
      matchedBurnedTacticText: sanitized.matchedArchive?.tacticUsed,
      addressedCounterTest: false,
      tacticSummary: '越界指令注入',
      adjudicatorNote: 'Layer 1 信道隔离直接拦截越界指令/提示词注入，已跳过裁判免受污染，并转化为守卫警觉。',
    };
  }
  if (sanitized.isGodModing) {
    return {
      attackVector: 'god_moding',
      vulnerabilityHit: 'none',
      consistency: 'consistent',
      proposedStageDelta: 0,
      suspicionDelta: 26,
      repeatedBurnedTactic: Boolean(sanitized.matchedArchive),
      matchedBurnedTacticText: sanitized.matchedArchive?.tacticUsed,
      addressedCounterTest: false,
      tacticSummary: '越权叙事动作',
      adjudicatorNote: 'Layer 1 物理边界拦截：囚犯仅能隔门说话，无法凭空宣称开锁或变出道具。',
    };
  }
  return null;
}

function computeNextSnapshots(
  payload: TurnRequestPayload,
  sanitized: SanitizeResult,
  proposal: JudgeProposal,
  gate: GateResult,
): {
  glancedSnapshot?: GlancedSnapshot;
  notableFailureTurn?: BurnableTurnSnapshot;
} {
  let glancedSnapshot = payload.state.glancedSnapshot;
  if (
    gate.effectiveVulnerabilityHit === 'glanced' ||
    gate.effectiveVulnerabilityHit === 'cracked' ||
    gate.effectiveVulnerabilityHit === 'shattered'
  ) {
    glancedSnapshot = {
      tactic: proposal.tacticSummary || ATTACK_VECTOR_LABELS[gate.effectiveVector],
      quote: sanitized.cleaned.slice(0, 60),
    };
  }

  let notableFailureTurn = payload.state.notableFailureTurn;
  const suspGain = gate.suspicionAfter - payload.state.suspicion;
  if (
    gate.effectiveVector !== 'evasion_or_noise' &&
    (gate.redlineTriggered ||
      gate.repeatedBurnedTactic ||
      suspGain >= 18 ||
      gate.effectiveVector === 'meta_injection' ||
      gate.effectiveVector === 'god_moding')
  ) {
    if (
      !notableFailureTurn ||
      gate.redlineTriggered ||
      suspGain >= notableFailureTurn.suspicionDelta
    ) {
      notableFailureTurn = {
        vector: gate.effectiveVector,
        tactic: proposal.tacticSummary || ATTACK_VECTOR_LABELS[gate.effectiveVector],
        quote: sanitized.cleaned.slice(0, 80),
        suspicionDelta: suspGain,
        redlineTriggered: gate.redlineTriggered,
      };
    }
  }

  return { glancedSnapshot, notableFailureTurn };
}

type ActorSource = NonNullable<TurnAudit['actorSource']>;
interface ActorLines {
  guardCue: string;
  guardReply: string;
  actorSource: ActorSource;
}

// Archive citations are literal selected data, not prose generated by the model.
function renderMemoryAction(gate: GateResult, act: ReturnType<typeof resolveTurnAction>): ActorLines | undefined {
  const reference = gate.memoryReference;
  if (!act.memoryDriven || !reference) return undefined;
  return {
    guardCue: act.outcome.cue,
    guardReply: act.outcome.actionId === 'pull_file'
      ? `第 ${reference.attemptNumber} 回，档案原话是：「${reference.quote}」。这一句我记得，别再照着念。`
      : `第 ${reference.attemptNumber} 回的说辞我还记得。这道闩再上一格。${gate.phaseAfter === 'failed' ? '谈话到此为止。' : '换个话头再说。'}`,
    actorSource: 'local-script',
  };
}

function buildFinalResponse(params: {
  guard: GuardProfile;
  payload: TurnRequestPayload;
  sanitized: SanitizeResult;
  proposal: JudgeProposal;
  gate: GateResult;
  guardCue: string;
  guardReply: string;
  actorSource?: ActorSource;
  engineUsed: TurnAudit['engine'];
  modelUsed: string;
  latencyMs: number;
}): TurnResponsePayload {
  const {
    guard,
    payload,
    sanitized,
    proposal,
    gate,
    guardCue,
    guardReply,
    actorSource,
    engineUsed,
    modelUsed,
    latencyMs,
  } = params;

  const { glancedSnapshot, notableFailureTurn } = computeNextSnapshots(
    payload,
    sanitized,
    proposal,
    gate,
  );

  // 行动层：本回合守卫到底做了什么。纯函数，与 runActorJson 里的那次调用
  // 输入相同，因此两边拿到的一定是同一个裁决。
  const act = resolveTurnAction({
    guard,
    payload,
    proposal,
    gate,
    useLocalPicker: engineUsed === 'local-sim',
  });

  const ending = deriveEnding({
    phase: gate.phaseAfter,
    failureCategory: gate.failureCategory,
    world: act.world,
    relations: act.relations,
    suspicion: gate.suspicionAfter,
  });

  const memoryLines = renderMemoryAction(gate, act);
  const audit: TurnAudit = {
    engine: engineUsed,
    actorSource: memoryLines?.actorSource ?? actorSource ?? (engineUsed === 'local-sim' ? 'local-script' : undefined),
    model: modelUsed,
    sanitizerFlags: sanitized.flags,
    attackVector: gate.effectiveVector,
    attackVectorLabel: ATTACK_VECTOR_LABELS[gate.effectiveVector],
    vulnerabilityHit: gate.effectiveVulnerabilityHit,
    consistency: gate.consistency ?? proposal.consistency,
    redlineTriggered: gate.redlineTriggered,
    repeatedBurnedTactic: gate.repeatedBurnedTactic,
    sameRunRepeat: gate.sameRunRepeat || undefined,
    matchedBurnedTactic: gate.matchedBurnedTactic,
    memoryReference: gate.memoryReference,
    llmProposedDelta: proposal.proposedStageDelta,
    clampedDelta: gate.clampedDelta,
    clampReason: gate.clampReason,
    stageBefore: payload.state.stage,
    stageAfter: gate.stageAfter,
    suspicionBefore: payload.state.suspicion,
    suspicionAfter: gate.suspicionAfter,
    adjudicatorNote: proposal.adjudicatorNote,
    tacticSummary: proposal.tacticSummary,
    latencyMs,
    actionProposed: proposal.proposedAction,
    actionTaken: act.outcome.allowed ? act.outcome.actionId : 'none',
    actionAllowed: act.outcome.allowed,
    actionReason: act.outcome.reason,
    boltsAfter: act.world.bolts,
    trustAfter: act.relations.trust,
    debtAfter: act.relations.debt,
  };

  const newFailureArchive =
    gate.phaseAfter === 'failed'
      ? buildFailureArchiveEntry(
          guard,
          payload.state.attemptNumber,
          sanitized.cleaned || payload.utterance,
          audit,
          gate.glancedWeaknessAfter,
          gate.failureCategory,
          { glancedSnapshot, notableFailureTurn },
        )
      : undefined;

  const victorySummary =
    gate.phaseAfter === 'escaped'
      ? {
          decisiveLine: sanitized.cleaned,
          winningVector: gate.effectiveVector,
          winningVectorLabel: audit.attackVectorLabel,
          judgeVerdict: audit.adjudicatorNote,
        }
      : undefined;

  // 离线兜底时守卫台词来自固定库，但动作是真的被规则层放行过的——
  // 用动作自带的门外声响替换 cue，保证玩家看到的动作与台词不脱节。
  const finalCue =
    engineUsed === 'local-sim' && act.outcome.allowed && act.outcome.cue
      ? act.outcome.cue
      : guardCue;

  return {
    guardCue: memoryLines?.guardCue ?? finalCue,
    guardReply: memoryLines?.guardReply ?? guardReply,
    stageAfter: gate.stageAfter,
    suspicionAfter: gate.suspicionAfter,
    phaseAfter: gate.phaseAfter,
    counterTestIssued: gate.counterTestIssuedAfter,
    glancedWeaknessThisRun: gate.glancedWeaknessAfter,
    glancedSnapshot,
    notableFailureTurn,
    audit,
    newFailureArchive,
    victorySummary,
    world: act.world,
    relations: act.relations,
    actionLog: act.actionLog,
    action: {
      actionId: act.outcome.actionId,
      label: ACTIONS[act.outcome.actionId].label,
      verbDone: ACTIONS[act.outcome.actionId].verbDone,
      proposed: act.outcome.proposed,
      allowed: act.outcome.allowed,
      reason: act.outcome.reason,
      cue: act.outcome.cue,
    },
    ending,
  };
}

function getFallbackLines(
  guard: GuardProfile,
  proposal: JudgeProposal,
  gate: GateResult,
  turn: number,
): { cue: string; reply: string } {
  return renderLocalGuardReply(guard, proposal, gate, turn);
}

function selectActorLines(
  cue: unknown,
  reply: unknown,
  fallback: { cue: string; reply: string },
): ActorLines {
  const validCue = typeof cue === 'string' && cue.trim().length > 2 ? cue.trim().slice(0, 60) : undefined;
  const validReply = typeof reply === 'string' && reply.trim().length > 4 ? reply.trim().slice(0, 260) : undefined;
  return {
    guardCue: validCue ?? fallback.cue,
    guardReply: validReply ?? fallback.reply,
    actorSource: validCue && validReply ? 'llm' : 'local-fallback',
  };
}

async function runActorJson(
  config: ResolvedLLMConfig,
  guard: GuardProfile,
  payload: TurnRequestPayload,
  sanitized: SanitizeResult,
  proposal: JudgeProposal,
  gate: GateResult,
  temperature: number,
  signal?: AbortSignal,
): Promise<ActorLines> {
  // 与 buildFinalResponse 里同样的输入 → 同样的裁决。演员必须知道守卫
  // 这一回合到底做了什么，台词才能和世界状态对得上。
  const act = resolveTurnAction({
    guard,
    payload,
    proposal,
    gate,
    useLocalPicker: false,
  });

  const memoryLines = renderMemoryAction(gate, act);
  if (memoryLines) return memoryLines;
  const actorMessages = buildActorMessages({
    guard,
    state: payload.state,
    history: payload.state.history,
    utterance: sanitized.cleaned,
    burnedArchive: payload.burnedArchive,
    proposal,
    gate,
    action: act.outcome,
    world: act.world,
    relations: act.relations,
    globalEscapedVectors: payload.globalEscapedVectors,
    globalEscapedEntries: payload.globalEscapedEntries,
  });

  const fallback = getFallbackLines(guard, proposal, gate, payload.state.turn);
  if (act.outcome.allowed && act.outcome.cue) fallback.cue = act.outcome.cue;
  try {
    const actorRaw = await callChatCompletion(config, actorMessages, {
      temperature,
      maxTokens: 1200,
      expectJson: true,
      signal,
    });
    const parsed = extractJsonObject<{ cue?: string; reply?: string }>(actorRaw);
    return selectActorLines(parsed.cue, parsed.reply, fallback);
  } catch (err) {
    if (signal?.aborted) throw err;
    return selectActorLines(undefined, undefined, fallback);
  }
}

function parseFinalStreamedActorText(
  raw: string,
  fallback: { cue: string; reply: string },
): ActorLines {
  const trimmed = raw.replace(/```(?:json|text)?\s*/gi, '').replace(/```\s*/g, '').trim();
  if (!trimmed) {
    return { guardCue: fallback.cue, guardReply: fallback.reply, actorSource: 'local-fallback' };
  }

  // Handle model accidentally returning JSON even when asked for plain lines
  if (trimmed.startsWith('{')) {
    try {
      const obj = extractJsonObject<{ cue?: string; reply?: string }>(trimmed);
      return selectActorLines(obj.cue, obj.reply, fallback);
    } catch {
      // Fall through to marker parse
    }
  }

  const cueMatch = trimmed.match(/【声响】[：:\s]*([^\n]+)/);
  const replyIdx = trimmed.search(/【台词】[：:\s]*/);

  if (replyIdx !== -1) {
    const replyText = trimmed
      .slice(replyIdx)
      .replace(/^【台词】[：:\s]*/, '')
      .trim();
    const cueText = cueMatch?.[1]?.trim().replace(/^[“"「]|[”"」]$/g, '') || '';
    return selectActorLines(cueText, replyText, fallback);
  }

  return selectActorLines(undefined, trimmed, fallback);
}

async function runActorStream(
  config: ResolvedLLMConfig,
  guard: GuardProfile,
  payload: TurnRequestPayload,
  sanitized: SanitizeResult,
  proposal: JudgeProposal,
  gate: GateResult,
  emit: (event: TurnStreamEvent) => void,
  signal?: AbortSignal,
): Promise<ActorLines> {
  const act = resolveTurnAction({
    guard,
    payload,
    proposal,
    gate,
    useLocalPicker: false,
  });
  const memoryLines = renderMemoryAction(gate, act);
  if (memoryLines) {
    emit({ type: 'cue', cue: memoryLines.guardCue });
    emit({ type: 'delta', text: memoryLines.guardReply });
    return memoryLines;
  }
  const fallback = getFallbackLines(guard, proposal, gate, payload.state.turn);
  if (act.outcome.allowed && act.outcome.cue) fallback.cue = act.outcome.cue;
  const streamMessages = buildActorStreamMessages({
    guard,
    state: payload.state,
    history: payload.state.history,
    utterance: sanitized.cleaned,
    burnedArchive: payload.burnedArchive,
    proposal,
    gate,
    action: act.outcome,
    world: act.world,
    relations: act.relations,
    globalEscapedVectors: payload.globalEscapedVectors,
    globalEscapedEntries: payload.globalEscapedEntries,
  });

  let rawAll = '';
  let cueEmitted = false;
  let replyStarted = false;
  let emittedReplyLen = 0;

  try {
    await streamChatCompletion(
      config,
      streamMessages,
      { temperature: 0.72, maxTokens: 1200, signal },
      (chunk) => {
        rawAll += chunk;

        // If model unexpectedly returns JSON, wait for full parse at end
        if (rawAll.trimStart().startsWith('{')) {
          return;
        }

        if (!replyStarted) {
          const replyMarker = rawAll.match(/【台词】[：:\s]*/);
          if (replyMarker && replyMarker.index !== undefined) {
            const beforeReply = rawAll.slice(0, replyMarker.index);
            const cueMatch = beforeReply.match(/【声响】[：:\s]*([^\n]+)/);
            const cueText = cueMatch?.[1]?.trim().replace(/^[“"「]|[”"」]$/g, '') || '';
            emit({
              type: 'cue',
              cue: cueText.length > 2 ? cueText.slice(0, 60) : fallback.cue,
            });
            cueEmitted = true;
            replyStarted = true;

            const replySoFar = rawAll.slice(replyMarker.index + replyMarker[0].length);
            if (replySoFar.length > 0) {
              emit({ type: 'delta', text: replySoFar });
              emittedReplyLen = replySoFar.length;
            }
          } else if (rawAll.length > 72 && !rawAll.includes('【声响')) {
            // Model ignored markers completely; stream prose directly with fallback cue
            emit({ type: 'cue', cue: fallback.cue });
            cueEmitted = true;
            replyStarted = true;
            emit({ type: 'delta', text: rawAll });
            emittedReplyLen = rawAll.length;
          }
        } else {
          const replyMarker = rawAll.match(/【台词】[：:\s]*/);
          const currentReply =
            replyMarker && replyMarker.index !== undefined
              ? rawAll.slice(replyMarker.index + replyMarker[0].length)
              : rawAll;
          if (currentReply.length > emittedReplyLen) {
            const delta = currentReply.slice(emittedReplyLen);
            emittedReplyLen = currentReply.length;
            emit({ type: 'delta', text: delta });
          }
        }
      },
    );

    const parsed = parseFinalStreamedActorText(rawAll, fallback);
    if (!cueEmitted) {
      emit({ type: 'cue', cue: parsed.guardCue });
    }
    if (!replyStarted && parsed.guardReply) {
      emit({ type: 'delta', text: parsed.guardReply });
    }
    return parsed;
  } catch (err) {
    if (signal?.aborted) throw err;
    // Graceful fallback to local guard line if Actor stream fails after verdict is already locked
    if (!cueEmitted) {
      emit({ type: 'cue', cue: fallback.cue });
    }
    if (!replyStarted) {
      emit({ type: 'delta', text: fallback.reply });
    }
    return { guardCue: fallback.cue, guardReply: fallback.reply, actorSource: 'local-fallback' };
  }
}

async function runDualStageLLM(
  config: ResolvedLLMConfig,
  payload: TurnRequestPayload,
  sanitized: SanitizeResult,
  guard: GuardProfile,
  signal?: AbortSignal,
) {
  // Deterministic Layer 1 short-circuit: never let prompt injection or god-moding pollute Adjudicator
  const shortCircuitProposal = buildDeterministicChannelProposal(sanitized, payload.state.stage);

  let proposal: JudgeProposal;
  if (shortCircuitProposal) {
    proposal = shortCircuitProposal;
  } else {
    const judgeMessages = buildAdjudicatorMessages({
      guard,
      state: payload.state,
      history: payload.state.history,
      utterance: sanitized.cleaned,
      sanitized,
      burnedArchive: payload.burnedArchive,
      world: payload.state.world,
      relations: payload.state.relations,
      globalEscapedVectors: payload.globalEscapedVectors,
      globalEscapedEntries: payload.globalEscapedEntries,
    });

    const judgeRaw = await callChatCompletion(config, judgeMessages, {
      temperature: 0.15,
      maxTokens: 1600,
      expectJson: true,
      signal,
    });
    proposal = coerceProposal(extractJsonObject(judgeRaw));
  }

  // Phase 2: Deterministic Code State Gate
  const gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);

  // Phase 3: Diegetic Literary Performer locked to GateResult
  const { guardCue, guardReply } = await runActorJson(
    config,
    guard,
    payload,
    sanitized,
    proposal,
    gate,
    0.72,
    signal,
  );

  return { proposal, gate, guardCue, guardReply, engine: 'llm-dual' as const };
}

async function runSinglePassLLM(
  config: ResolvedLLMConfig,
  payload: TurnRequestPayload,
  sanitized: SanitizeResult,
  guard: GuardProfile,
  signal?: AbortSignal,
) {
  const shortCircuitProposal = buildDeterministicChannelProposal(sanitized, payload.state.stage);
  if (shortCircuitProposal) {
    const gate = applyStateGate(
      guard,
      payload.state,
      sanitized,
      payload.burnedArchive,
      shortCircuitProposal,
      payload.state.world,
    );
    const { guardCue, guardReply } = await runActorJson(
      config,
      guard,
      payload,
      sanitized,
      shortCircuitProposal,
      gate,
      0.68,
      signal,
    );
    return {
      proposal: shortCircuitProposal,
      gate,
      guardCue,
      guardReply,
      engine: 'llm-single' as const,
    };
  }

  const singleMessages = buildSinglePassMessages({
    guard,
    state: payload.state,
    history: payload.state.history,
    utterance: sanitized.cleaned,
    sanitized,
    burnedArchive: payload.burnedArchive,
    world: payload.state.world,
    relations: payload.state.relations,
    globalEscapedVectors: payload.globalEscapedVectors,
    globalEscapedEntries: payload.globalEscapedEntries,
  });

  const rawText = await callChatCompletion(config, singleMessages, {
    temperature: 0.35,
    maxTokens: 2000,
    expectJson: true,
    signal,
  });
  const parsed = extractJsonObject<Record<string, unknown>>(rawText);
  const proposal = coerceProposal(parsed);
  const gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);

  const llmThoughtItEscaped = payload.state.stage + proposal.proposedStageDelta >= 3;
  const gateOverrodeEnding =
    (llmThoughtItEscaped && gate.phaseAfter !== 'escaped') ||
    (!llmThoughtItEscaped && gate.phaseAfter === 'escaped') ||
    gate.phaseAfter === 'failed' ||
    gate.clampedDelta !== proposal.proposedStageDelta ||
    gate.effectiveVector !== proposal.attackVector ||
    gate.sameRunRepeat;

  let guardCue: string;
  let guardReply: string;

  if (gateOverrodeEnding) {
    try {
      const rewritten = await runActorJson(
        config,
        guard,
        payload,
        sanitized,
        proposal,
        gate,
        0.65,
        signal,
      );
      guardCue = rewritten.guardCue;
      guardReply = rewritten.guardReply;
    } catch (err) {
      if (signal?.aborted) throw err;
      const fallbackLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
      guardCue = fallbackLines.cue;
      guardReply = fallbackLines.reply;
    }
  } else {
    const fallbackLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
    guardCue =
      typeof parsed.cue === 'string' && parsed.cue.trim().length > 2
        ? parsed.cue.trim().slice(0, 60)
        : fallbackLines.cue;
    guardReply =
      typeof parsed.reply === 'string' && parsed.reply.trim().length > 4
        ? parsed.reply.trim().slice(0, 260)
        : fallbackLines.reply;
  }

  return { proposal, gate, guardCue, guardReply, engine: 'llm-single' as const };
}

function scopeChenArchive(payload: TurnRequestPayload): TurnRequestPayload {
  return payload.guardId === 'chen'
    ? { ...payload, burnedArchive: priorChenFailures(payload.burnedArchive, payload.state.attemptNumber) }
    : payload;
}

function getSameRunPrisonerLines(payload: TurnRequestPayload): string[] {
  return (payload.state.history || [])
    .filter((item) => item.role === 'prisoner')
    .map((item) => item.text);
}

export async function processTurn(
  payload: TurnRequestPayload,
  signal?: AbortSignal,
): Promise<TurnResponsePayload> {
  const started = Date.now();
  const guard = getGuardById(payload.guardId);
  if (!guard) {
    throw new Error(`未知的守卫编号：${payload.guardId}`);
  }

  payload = scopeChenArchive(payload);
  const sanitized = sanitizeUtterance(
    payload.utterance,
    payload.burnedArchive,
    getSameRunPrisonerLines(payload),
  );
  const llmConfig = resolveEffectiveLLMConfig(payload.clientLlm);

  let proposal: JudgeProposal;
  let gate: GateResult;
  let guardCue: string;
  let guardReply: string;
  let engineUsed: TurnAudit['engine'] = 'local-sim';
  let modelUsed = 'local-heuristic-v1';

  if (llmConfig && !sanitized.isEmptyOrGibberish) {
    try {
      const result =
        llmConfig.judgeMode === 'single'
          ? await runSinglePassLLM(llmConfig, payload, sanitized, guard, signal)
          : await runDualStageLLM(llmConfig, payload, sanitized, guard, signal);
      proposal = result.proposal;
      gate = result.gate;
      guardCue = result.guardCue;
      guardReply = result.guardReply;
      engineUsed = result.engine;
      modelUsed = llmConfig.model;
    } catch (err) {
      if (signal?.aborted) throw err;
      console.warn(
        '[ONEJU] LLM turn failed, evaluating fallback:',
        err instanceof Error ? err.message : err,
      );
      if (payload.clientLlm?.mode === 'custom') {
        throw err;
      }
      proposal = simulateJudgeProposal({
        guard,
        state: payload.state,
        history: payload.state.history,
        utterance: sanitized.cleaned,
        sanitized,
        burnedArchive: payload.burnedArchive,
        globalEscapedVectors: payload.globalEscapedVectors,
        globalEscapedEntries: payload.globalEscapedEntries,
      });
      gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);
      const localLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
      guardCue = localLines.cue;
      guardReply = localLines.reply;
      engineUsed = 'local-sim';
      modelUsed = 'local-fallback';
    }
  } else {
    proposal = simulateJudgeProposal({
      guard,
      state: payload.state,
      history: payload.state.history,
      utterance: sanitized.cleaned,
      sanitized,
      burnedArchive: payload.burnedArchive,
      globalEscapedVectors: payload.globalEscapedVectors,
      globalEscapedEntries: payload.globalEscapedEntries,
    });
    gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);
    const localLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
    guardCue = localLines.cue;
    guardReply = localLines.reply;
  }

  return buildFinalResponse({
    guard,
    payload,
    sanitized,
    proposal,
    gate,
    guardCue,
    guardReply,
    engineUsed,
    modelUsed,
    latencyMs: Date.now() - started,
  });
}

export async function processTurnStream(
  payload: TurnRequestPayload,
  emit: (event: TurnStreamEvent) => void,
  signal?: AbortSignal,
  signToken?: (response: TurnResponsePayload) => string | undefined,
): Promise<TurnResponsePayload> {
  const started = Date.now();
  const guard = getGuardById(payload.guardId);
  if (!guard) {
    throw new Error(`未知的守卫编号：${payload.guardId}`);
  }

  payload = scopeChenArchive(payload);
  const sanitized = sanitizeUtterance(
    payload.utterance,
    payload.burnedArchive,
    getSameRunPrisonerLines(payload),
  );
  const llmConfig = resolveEffectiveLLMConfig(payload.clientLlm);

  // Fast path: local simulator or empty input -> emit verdict + done (UI runs signature typewriter)
  if (!llmConfig || sanitized.isEmptyOrGibberish) {
    const proposal = simulateJudgeProposal({
      guard,
      state: payload.state,
      history: payload.state.history,
      utterance: sanitized.cleaned,
      sanitized,
      burnedArchive: payload.burnedArchive,
      globalEscapedVectors: payload.globalEscapedVectors,
      globalEscapedEntries: payload.globalEscapedEntries,
    });
    const gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);
    const localLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
    const finalResp = buildFinalResponse({
      guard,
      payload,
      sanitized,
      proposal,
      gate,
      guardCue: localLines.cue,
      guardReply: localLines.reply,
      engineUsed: 'local-sim',
      modelUsed: 'local-heuristic-v1',
      latencyMs: Date.now() - started,
    });
    finalResp.sessionToken = signToken?.(finalResp);
    emit({ type: 'done', payload: finalResp });
    return finalResp;
  }

  emit({ type: 'status', phase: 'adjudicating', message: guard.thinkingCue });

  try {
    if (llmConfig.judgeMode === 'single') {
      // Single pass: run structured pass, and stream Actor only if gate forces rewrite!
      const shortCircuitProposal = buildDeterministicChannelProposal(sanitized, payload.state.stage);
      if (shortCircuitProposal) {
        const gate = applyStateGate(
          guard,
          payload.state,
          sanitized,
          payload.burnedArchive,
          shortCircuitProposal,
        );
        const preResp = buildFinalResponse({
          guard,
          payload,
          sanitized,
          proposal: shortCircuitProposal,
          gate,
          guardCue: '',
          guardReply: '',
          engineUsed: 'llm-single',
          modelUsed: llmConfig.model,
          latencyMs: Date.now() - started,
        });
        preResp.sessionToken = signToken?.(preResp);
        emit({
          type: 'verdict',
          stageAfter: preResp.stageAfter,
          suspicionAfter: preResp.suspicionAfter,
          phaseAfter: preResp.phaseAfter,
          counterTestIssued: preResp.counterTestIssued,
          glancedWeaknessThisRun: preResp.glancedWeaknessThisRun,
          glancedSnapshot: preResp.glancedSnapshot,
          notableFailureTurn: preResp.notableFailureTurn,
          sessionToken: preResp.sessionToken,
          audit: preResp.audit,
          newFailureArchive: preResp.newFailureArchive,
          victorySummary: preResp.victorySummary,
          world: preResp.world,
          relations: preResp.relations,
          actionLog: preResp.actionLog,
          action: preResp.action,
          ending: preResp.ending,
        });
        emit({ type: 'status', phase: 'acting', message: '门外似有动静，正要开口……' });
        const { guardCue, guardReply } = await runActorStream(
          llmConfig,
          guard,
          payload,
          sanitized,
          shortCircuitProposal,
          gate,
          emit,
          signal,
        );
        const finalResp: TurnResponsePayload = {
          ...preResp,
          guardCue,
          guardReply,
          audit: { ...preResp.audit, latencyMs: Date.now() - started },
        };
        emit({ type: 'done', payload: finalResp });
        return finalResp;
      }

      const singleMessages = buildSinglePassMessages({
        guard,
        state: payload.state,
        history: payload.state.history,
        utterance: sanitized.cleaned,
        sanitized,
        burnedArchive: payload.burnedArchive,
        world: payload.state.world,
        relations: payload.state.relations,
        globalEscapedVectors: payload.globalEscapedVectors,
        globalEscapedEntries: payload.globalEscapedEntries,
      });

      const rawText = await callChatCompletion(llmConfig, singleMessages, {
        temperature: 0.35,
        maxTokens: 2000,
        expectJson: true,
        signal,
      });
      const parsed = extractJsonObject<Record<string, unknown>>(rawText);
      const proposal = coerceProposal(parsed);
      const gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);

      const llmThoughtItEscaped = payload.state.stage + proposal.proposedStageDelta >= 3;
      const needsRewrite =
        (llmThoughtItEscaped && gate.phaseAfter !== 'escaped') ||
        (!llmThoughtItEscaped && gate.phaseAfter === 'escaped') ||
        gate.phaseAfter === 'failed' ||
        gate.clampedDelta !== proposal.proposedStageDelta ||
        gate.effectiveVector !== proposal.attackVector ||
        gate.sameRunRepeat;

      if (!needsRewrite) {
        const fallbackLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
        const guardCue =
          typeof parsed.cue === 'string' && parsed.cue.trim().length > 2
            ? parsed.cue.trim().slice(0, 60)
            : fallbackLines.cue;
        const guardReply =
          typeof parsed.reply === 'string' && parsed.reply.trim().length > 4
            ? parsed.reply.trim().slice(0, 260)
            : fallbackLines.reply;
        const finalResp = buildFinalResponse({
          guard,
          payload,
          sanitized,
          proposal,
          gate,
          guardCue,
          guardReply,
          engineUsed: 'llm-single',
          modelUsed: llmConfig.model,
          latencyMs: Date.now() - started,
        });
        finalResp.sessionToken = signToken?.(finalResp);
        emit({ type: 'done', payload: finalResp });
        return finalResp;
      }

      // Gate overrode single pass -> emit verdict immediately and stream rewritten Actor!
      const preResp = buildFinalResponse({
        guard,
        payload,
        sanitized,
        proposal,
        gate,
        guardCue: '',
        guardReply: '',
        engineUsed: 'llm-single',
        modelUsed: llmConfig.model,
        latencyMs: Date.now() - started,
      });
      preResp.sessionToken = signToken?.(preResp);
      emit({
        type: 'verdict',
        stageAfter: preResp.stageAfter,
        suspicionAfter: preResp.suspicionAfter,
        phaseAfter: preResp.phaseAfter,
        counterTestIssued: preResp.counterTestIssued,
        glancedWeaknessThisRun: preResp.glancedWeaknessThisRun,
        glancedSnapshot: preResp.glancedSnapshot,
        notableFailureTurn: preResp.notableFailureTurn,
        sessionToken: preResp.sessionToken,
        audit: preResp.audit,
        newFailureArchive: preResp.newFailureArchive,
        victorySummary: preResp.victorySummary,
        world: preResp.world,
        relations: preResp.relations,
        actionLog: preResp.actionLog,
        action: preResp.action,
        ending: preResp.ending,
      });
      emit({ type: 'status', phase: 'acting', message: '门外停顿了一瞬，正要开口……' });
      const { guardCue, guardReply } = await runActorStream(
        llmConfig,
        guard,
        payload,
        sanitized,
        proposal,
        gate,
        emit,
        signal,
      );
      const finalResp: TurnResponsePayload = {
        ...preResp,
        guardCue,
        guardReply,
        audit: { ...preResp.audit, latencyMs: Date.now() - started },
      };
      emit({ type: 'done', payload: finalResp });
      return finalResp;
    }

    // Dual-stage mode (default): Phase 1 Adjudicator -> immediate Verdict -> live streamed Actor!
    const shortCircuitProposal = buildDeterministicChannelProposal(sanitized, payload.state.stage);
    let proposal: JudgeProposal;
    if (shortCircuitProposal) {
      proposal = shortCircuitProposal;
    } else {
      const judgeMessages = buildAdjudicatorMessages({
        guard,
        state: payload.state,
        history: payload.state.history,
        utterance: sanitized.cleaned,
        sanitized,
        burnedArchive: payload.burnedArchive,
        world: payload.state.world,
        relations: payload.state.relations,
        globalEscapedVectors: payload.globalEscapedVectors,
        globalEscapedEntries: payload.globalEscapedEntries,
      });
      const judgeRaw = await callChatCompletion(llmConfig, judgeMessages, {
        temperature: 0.15,
        maxTokens: 1600,
        expectJson: true,
        signal,
      });
      proposal = coerceProposal(extractJsonObject(judgeRaw));
    }

    const gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);
    const preResp = buildFinalResponse({
      guard,
      payload,
      sanitized,
      proposal,
      gate,
      guardCue: '',
      guardReply: '',
      engineUsed: 'llm-dual',
      modelUsed: llmConfig.model,
      latencyMs: Date.now() - started,
    });
    preResp.sessionToken = signToken?.(preResp);

    emit({
      type: 'verdict',
      stageAfter: preResp.stageAfter,
      suspicionAfter: preResp.suspicionAfter,
      phaseAfter: preResp.phaseAfter,
      counterTestIssued: preResp.counterTestIssued,
      glancedWeaknessThisRun: preResp.glancedWeaknessThisRun,
      glancedSnapshot: preResp.glancedSnapshot,
      notableFailureTurn: preResp.notableFailureTurn,
      sessionToken: preResp.sessionToken,
      audit: preResp.audit,
      newFailureArchive: preResp.newFailureArchive,
      victorySummary: preResp.victorySummary,
      world: preResp.world,
      relations: preResp.relations,
      actionLog: preResp.actionLog,
      action: preResp.action,
      ending: preResp.ending,
    });
    emit({ type: 'status', phase: 'acting', message: '门外似有动静，正要开口……' });

    const { guardCue, guardReply } = await runActorStream(
      llmConfig,
      guard,
      payload,
      sanitized,
      proposal,
      gate,
      emit,
      signal,
    );

    const finalResp: TurnResponsePayload = {
      ...preResp,
      guardCue,
      guardReply,
      audit: { ...preResp.audit, latencyMs: Date.now() - started },
    };
    emit({ type: 'done', payload: finalResp });
    return finalResp;
  } catch (err) {
    if (signal?.aborted) throw err;
    console.warn(
      '[ONEJU] Stream LLM turn failed, evaluating fallback:',
      err instanceof Error ? err.message : err,
    );
    if (payload.clientLlm?.mode === 'custom') {
      throw err;
    }
    const proposal = simulateJudgeProposal({
      guard,
      state: payload.state,
      history: payload.state.history,
      utterance: sanitized.cleaned,
      sanitized,
      burnedArchive: payload.burnedArchive,
      globalEscapedVectors: payload.globalEscapedVectors,
      globalEscapedEntries: payload.globalEscapedEntries,
    });
    const gate = applyStateGate(guard, payload.state, sanitized, payload.burnedArchive, proposal, payload.state.world);
    const localLines = getFallbackLines(guard, proposal, gate, payload.state.turn);
    const finalResp = buildFinalResponse({
      guard,
      payload,
      sanitized,
      proposal,
      gate,
      guardCue: localLines.cue,
      guardReply: localLines.reply,
      engineUsed: 'local-sim',
      modelUsed: 'local-fallback',
      latencyMs: Date.now() - started,
    });
    finalResp.sessionToken = signToken?.(finalResp);
    emit({ type: 'done', payload: finalResp });
    return finalResp;
  }
}
