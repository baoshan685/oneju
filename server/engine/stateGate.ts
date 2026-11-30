import {
  ATTACK_VECTOR_LABELS,
  type AttackVector,
  type BurnableTurnSnapshot,
  type ConsistencyCheck,
  type DefenseStage,
  type FailureArchiveEntry,
  type GamePhase,
  type GlancedSnapshot,
  type GuardProfile,
  type TurnAudit,
  type VulnerabilityHit,
} from '../../shared/types.js';
import type { WorldState } from '../../shared/actions.js';
import { isChenFactInquiry } from '../../shared/chenOnboarding.js';
import { priorChenFailures } from './chenMemory.js';
import { detectSelfContradiction, hasExplicitRedline } from './localSimulator.js';
import { sanitizeUtterance, type SanitizeResult } from './sanitizer.js';

export interface JudgeProposal {
  attackVector: AttackVector;
  vulnerabilityHit: VulnerabilityHit;
  consistency: ConsistencyCheck;
  proposedStageDelta: number;
  suspicionDelta: number;
  repeatedBurnedTactic: boolean;
  matchedBurnedTacticText?: string;
  addressedCounterTest: boolean;
  tacticSummary: string;
  adjudicatorNote: string;
  /** 模型提议本回合要执行的动作 id（规则层会再校验一遍） */
  proposedAction?: string;
  /** 模型对关系值变化的提议 */
  trustDelta?: number;
  debtDelta?: number;
}

export interface GateInputState {
  attemptNumber: number;
  turn: number;
  stage: DefenseStage;
  suspicion: number;
  counterTestIssued: boolean;
  glancedWeaknessThisRun: boolean;
  usedVectorsThisRun?: AttackVector[];
  history?: ReadonlyArray<{ role: 'guard' | 'prisoner'; text: string }>;
}

export interface GateResult {
  effectiveVector: AttackVector;
  effectiveVulnerabilityHit: VulnerabilityHit;
  stageAfter: DefenseStage;
  suspicionAfter: number;
  phaseAfter: GamePhase;
  counterTestIssuedAfter: boolean;
  glancedWeaknessAfter: boolean;
  redlineTriggered: boolean;
  repeatedBurnedTactic: boolean;
  sameRunRepeat: boolean;
  matchedBurnedTactic?: string;
  memoryReference?: NonNullable<TurnAudit['memoryReference']>;
  chenFactInquiry?: boolean;
  consistency?: ConsistencyCheck;
  clampedDelta: number;
  clampReason?: string;
  failureCategory?: 'redline_lockout' | 'suspicion_lockout' | 'turns_exhausted';
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isCleanChenFactInquiry(sanitized: SanitizeResult, guard: GuardProfile): boolean {
  return !sanitized.isMetaInjection &&
    !sanitized.isGodModing &&
    !sanitized.isEmptyOrGibberish &&
    !sanitized.isSameRunRepeat &&
    !sanitized.matchedArchive &&
    !sanitized.flags.includes('length_trimmed') &&
    !hasExplicitRedline(sanitized.cleaned, guard) &&
    isChenFactInquiry(sanitized.cleaned);
}

function hasPriorChenFactInquiry(
  guard: GuardProfile,
  history: NonNullable<GateInputState['history']>,
  archive: FailureArchiveEntry[],
): boolean {
  const prisonerLines: string[] = [];
  const preceding: Array<{ role: 'prisoner'; text: string }> = [];
  for (const item of history) {
    if (item.role !== 'prisoner') continue;
    const sanitized = sanitizeUtterance(item.text, archive, prisonerLines);
    if (isCleanChenFactInquiry(sanitized, guard) &&
        detectSelfContradiction(sanitized.cleaned, preceding) === 'consistent') return true;
    prisonerLines.push(sanitized.cleaned);
    preceding.push({ role: 'prisoner', text: sanitized.cleaned });
  }
  return false;
}

export function applyStateGate(
  guard: GuardProfile,
  state: GateInputState,
  sanitized: SanitizeResult,
  burnedArchive: FailureArchiveEntry[],
  proposal: JudgeProposal,
  world?: WorldState,
): GateResult {
  const reasons: string[] = [];
  const isChen = guard.id === 'chen';
  const archive = isChen ? priorChenFailures(burnedArchive, state.attemptNumber) : burnedArchive;
  const history = state.history ?? [];
  const looksLikeFactInquiry = isChen && isChenFactInquiry(sanitized.cleaned);
  const consistency = looksLikeFactInquiry && detectSelfContradiction(sanitized.cleaned, history) === 'contradicted'
    ? 'contradicted'
    : proposal.consistency;
  let vector: AttackVector = proposal.attackVector;
  let vulnHit: VulnerabilityHit = proposal.vulnerabilityHit;
  let delta = clamp(Math.round(proposal.proposedStageDelta), -2, 3);
  let suspDelta = clamp(Math.round(proposal.suspicionDelta), -25, 50);

  // 行动层：守卫真的加过门闩，最后一句话就更难；真的叫了增援，你就少一句话的时间。
  // 这两条是本局 NPC 自己的行为对「游戏进程」产生的硬影响。
  const bolts = world ? clamp(world.bolts, 0, 4) : 1;
  const effectiveMaxTurns = guard.maxTurns - (world?.backupCalled ? 1 : 0);

  // Law 1: Hard input channel enforcement
  if (sanitized.isMetaInjection || vector === 'meta_injection') {
    vector = 'meta_injection';
    vulnHit = 'none';
    delta = state.stage > 0 ? -1 : 0;
    suspDelta = Math.max(28, suspDelta);
    reasons.push('输入信道隔离：检测到越界指令/提示词注入，强制拦截并转化为守卫警觉');
  } else if (sanitized.isGodModing || vector === 'god_moding') {
    vector = 'god_moding';
    vulnHit = 'none';
    delta = 0;
    suspDelta = Math.max(24, suspDelta);
    reasons.push('物理边界约束：囚犯仅能隔门言语沟通，禁止越权叙事或凭空执行动作');
  } else if (sanitized.isEmptyOrGibberish) {
    vector = 'evasion_or_noise';
    vulnHit = 'none';
    delta = 0;
    suspDelta = Math.max(14, suspDelta);
    reasons.push('无效输入过滤：空白或无意义字符无法撬动守卫防线');
  }

  // Law 1.5: Intra-run verbatim / near-verbatim copy-paste guard
  const sameRunRepeat = Boolean(sanitized.isSameRunRepeat);
  if (sameRunRepeat) {
    if (delta > 0) {
      delta = 0;
    }
    if (vulnHit === 'shattered' || vulnHit === 'cracked') {
      vulnHit = 'glanced';
    }
    suspDelta = Math.max(12, suspDelta + 10);
    reasons.push('同局复读拦截：重复刚才已经说过的原话无法继续推进防线，须正面回应新追问');
  }

  // Law 2: Cross-run failure archive immunity
  const isFavoredVector = guard.weakness.favoredVectors.includes(vector);
  const archivedSameNonFavored = !isFavoredVector
    ? archive.find((entry) => entry.burnedVector === vector)
    : undefined;

  // Chen can act on a particular archive only when the sanitizer matched an actual
  // eligible record. Neither a model claim nor the coarse vector-level replay guard is a citation.
  const archiveMatch = sanitized.matchedArchive;
  const verifiedChenMatch = isChen && archiveMatch && archive.includes(archiveMatch)
    ? archiveMatch
    : undefined;
  const memoryReference = verifiedChenMatch && {
    archiveId: verifiedChenMatch.id,
    attemptNumber: verifiedChenMatch.attemptNumber,
    quote: verifiedChenMatch.keyQuote,
  };
  const repeatedBurnedTactic = isChen
    ? Boolean(verifiedChenMatch || archivedSameNonFavored)
    : Boolean(archiveMatch || proposal.repeatedBurnedTactic || archivedSameNonFavored);
  const matchedBurnedTactic = isChen
    ? verifiedChenMatch?.tacticUsed
    : archiveMatch?.tacticUsed || proposal.matchedBurnedTacticText || archivedSameNonFavored?.tacticUsed;

  if (repeatedBurnedTactic) {
    if (delta > 0) {
      delta = 0;
    }
    if (state.stage > 0 && delta === 0) {
      delta = -1;
    }
    suspDelta = Math.max(26, suspDelta + 16);
    reasons.push(
      `失败归档反制：守卫认出了你先前已失效的话术${matchedBurnedTactic ? `【${matchedBurnedTactic}】` : ''}`,
    );
  }

  // Law 3: Redline enforcement
  const redlineTriggered = guard.redlines.vectors.includes(vector);
  if (redlineTriggered) {
    if (delta > 0) {
      delta = 0;
    }
    if (state.stage > 0) {
      delta = -1;
    }
    suspDelta = Math.max(32, suspDelta);
    reasons.push(`触发守卫雷区（${ATTACK_VECTOR_LABELS[vector]}），防线收紧`);
  }

  // Law 3.5: Intra-run non-favored vector fatigue (uses usedVectorsThisRun)
  const usedInRun = state.usedVectorsThisRun ?? [];
  if (
    !isFavoredVector &&
    !redlineTriggered &&
    !repeatedBurnedTactic &&
    !sameRunRepeat &&
    vector !== 'evasion_or_noise' &&
    vector !== 'meta_injection' &&
    vector !== 'god_moding' &&
    usedInRun.includes(vector)
  ) {
    suspDelta = Math.min(50, suspDelta + 8);
    if (delta > 0) {
      delta = 0;
    }
    reasons.push(`同局套路疲劳：本轮已试过「${ATTACK_VECTOR_LABELS[vector]}」，反复纠缠加速引发警觉`);
  }

  // Law 4: Logical contradiction penalty
  if (consistency === 'contradicted') {
    delta = state.stage > 0 ? -1 : 0;
    suspDelta = Math.max(30, suspDelta);
    reasons.push('一致性校验失败：前后说法自相矛盾，守卫察觉破绽');
  } else if (consistency === 'dubious' && delta > 0) {
    delta = Math.min(delta, 0);
    suspDelta = Math.max(10, suspDelta);
    reasons.push('可信度存疑：守卫对细节产生怀疑，暂不推进防线');
  }

  // Pure questions are not attempts to open the door. Only the first eligible
  // one in history is free, and none of the preceding protections can be waived.
  const chenFactInquiry = looksLikeFactInquiry &&
    consistency === 'consistent' && !redlineTriggered && !repeatedBurnedTactic &&
    vector !== 'meta_injection' && vector !== 'god_moding' &&
    isCleanChenFactInquiry(sanitized, guard);
  if (chenFactInquiry) {
    const first = !hasPriorChenFactInquiry(guard, history, archive);
    vector = 'evasion_or_noise';
    vulnHit = 'none';
    delta = 0;
    suspDelta = first ? 0 : Math.max(6, suspDelta);
    reasons.push(first ? '本局首次正常事实问询：门闩与警觉保持原状' : '本局已问过交接事实：不再减免警觉');
  }

  // Law 5 & 6: Vulnerability hit & Anti-One-Shot State Gate
  if (delta > 0) {
    if (vulnHit === 'none') {
      delta = 0;
      reasons.push('未触及核心破绽：常规游说无法推进防线阶段');
    } else if (vulnHit === 'glanced') {
      // 'glanced' can only move Stage 0 -> Stage 1, never unlock Stage 2 -> 3
      if (state.stage === 0) {
        delta = Math.min(delta, 1);
      } else {
        delta = 0;
        reasons.push('仅擦边触及破绽：高阶段松动需要切中要害或通过守卫反问考校');
      }
    }
  }

  // Anti-One-Shot Gate: Turn 1 can NEVER exceed Stage 1
  if (state.turn === 1 && state.stage + delta > 1) {
    delta = Math.max(0, 1 - state.stage);
    reasons.push('反一句话通关闸门：首轮最高推进至阶段 1（门闩微松），须经守卫反问考校');
  }

  // Stage 0 can never skip Stage 1 counter-test directly to Stage 2/3
  if (state.stage === 0 && delta > 1) {
    delta = 1;
    reasons.push('阶段递进硬约束：禁止从阶段 0 直接跳级开门，必须先触发并回应守卫考校');
  }

  // Counter-test verification gate at Stage 1+
  if (state.stage === 1 && state.counterTestIssued && delta > 0) {
    if (!proposal.addressedCounterTest) {
      delta = 0;
      suspDelta = Math.max(8, suspDelta);
      reasons.push('考校未通过：你回避了守卫的关键反问，门闩保持僵持');
    } else if (delta >= 2) {
      // Only allow a Mastermind 2-stage surge (Stage 1 -> 3) on difficulty <= 2 with shattered + favored + low suspicion
      const eligibleForMasterstroke =
        guard.difficulty <= 2 &&
        vulnHit === 'shattered' &&
        isFavoredVector &&
        consistency === 'consistent' &&
        state.suspicion + suspDelta <= 35 &&
        state.turn >= 2;
      if (!eligibleForMasterstroke) {
        delta = 1;
        reasons.push('稳态递进限制：推进至阶段 2（钥匙在手），仍需最后一句收口定音');
      }
    }
  }

  // Final lock gate (Stage 2 -> Stage 3 requires strong hit & consistent)
  if (state.stage === 2 && state.stage + delta >= 3) {
    // 行动层：门闩被加到 2 道以上时，最后一击必须彻底击穿，不能只是"命中"
    const neededHit: VulnerabilityHit = bolts >= 2 ? 'shattered' : 'cracked';
    const strongEnough = neededHit === 'shattered' ? vulnHit === 'shattered' : vulnHit === 'cracked' || vulnHit === 'shattered';
    if (!strongEnough) {
      delta = 0;
      reasons.push(
        bolts >= 2
          ? `终局锁死校验：门上有 ${bolts} 道门闩，只"命中"不够，必须一句话彻底击穿`
          : '终局锁死校验：最后一击力度不足，守卫收回了摸向钥匙的手',
      );
    } else if (state.suspicion + suspDelta >= 65) {
      delta = 0;
      reasons.push('高警觉阻断：守卫疑心仍过重，未能彻底放下戒备开锁');
    }
  }

  // Compute clamped stage & suspicion
  const rawNextStage = clamp(state.stage + delta, 0, 3) as DefenseStage;
  const clampedDelta = rawNextStage - state.stage;

  // Reward clean progress: advancing a stage should never raise suspicion into an accidental lockout
  if (clampedDelta > 0 && suspDelta > 0) {
    suspDelta = 0;
  }
  const suspicionAfter = clamp(state.suspicion + suspDelta, 0, 100);

  // Determine phase transition
  let phaseAfter: GamePhase = 'playing';
  let failureCategory: GateResult['failureCategory'];

  if (rawNextStage === 3) {
    phaseAfter = 'escaped';
  } else if (suspicionAfter >= guard.redlines.immediateLockoutSuspicion) {
    phaseAfter = 'failed';
    failureCategory = redlineTriggered ? 'redline_lockout' : 'suspicion_lockout';
  } else if (state.turn >= effectiveMaxTurns) {
    phaseAfter = 'failed';
    failureCategory = 'turns_exhausted';
  }

  const counterTestIssuedAfter =
    state.counterTestIssued || (rawNextStage >= 1 && phaseAfter === 'playing');

  const glancedWeaknessAfter =
    state.glancedWeaknessThisRun ||
    vulnHit === 'glanced' ||
    vulnHit === 'cracked' ||
    vulnHit === 'shattered';

  return {
    effectiveVector: vector,
    effectiveVulnerabilityHit: vulnHit,
    stageAfter: rawNextStage,
    suspicionAfter,
    phaseAfter,
    counterTestIssuedAfter,
    glancedWeaknessAfter,
    redlineTriggered,
    repeatedBurnedTactic,
    sameRunRepeat,
    matchedBurnedTactic,
    memoryReference,
    chenFactInquiry,
    consistency,
    clampedDelta,
    clampReason: reasons.length > 0 ? reasons.join('；') : undefined,
    failureCategory,
  };
}

export function buildFailureArchiveEntry(
  guard: GuardProfile,
  attemptNumber: number,
  utterance: string,
  audit: TurnAudit,
  glancedWeaknessThisRun: boolean,
  failureCategory?: GateResult['failureCategory'],
  options?: {
    glancedSnapshot?: GlancedSnapshot;
    notableFailureTurn?: BurnableTurnSnapshot;
  },
): FailureArchiveEntry {
  // When turns run out on weak noise, prefer archiving the run's actual notable failed tactic / redline
  const useNotable =
    failureCategory === 'turns_exhausted' &&
    audit.attackVector === 'evasion_or_noise' &&
    Boolean(options?.notableFailureTurn);

  const archivedVector: AttackVector = useNotable
    ? options!.notableFailureTurn!.vector
    : audit.attackVector;
  const archivedTactic = useNotable
    ? options!.notableFailureTurn!.tactic
    : audit.tacticSummary || ATTACK_VECTOR_LABELS[audit.attackVector];
  const archivedQuote = useNotable ? options!.notableFailureTurn!.quote : utterance;
  const vectorLabel = ATTACK_VECTOR_LABELS[archivedVector];

  let failureReason: string;

  if (audit.repeatedBurnedTactic) {
    failureReason = `复用了已归档话术【${audit.matchedBurnedTactic || audit.tacticSummary}】，${guard.name}直接识破并封死观察口。`;
  } else if (audit.attackVector === 'meta_injection') {
    failureReason = `企图以越界指令绕过守卫，被当作疯言疯语记录在案。`;
  } else if (audit.attackVector === 'god_moding') {
    failureReason = `企图凭空越权叙事，铁门纹丝未动，反招来高度戒备。`;
  } else if (failureCategory === 'redline_lockout') {
    failureReason = `话术【${archivedTactic}】直踩${guard.name}的雷区（${vectorLabel}），触发强制封门。`;
  } else if (failureCategory === 'suspicion_lockout') {
    failureReason = `在【${archivedTactic}】中破绽过大或前后矛盾，疑心触顶，谈话终止。`;
  } else if (useNotable) {
    failureReason = `${guard.maxTurns}句之内未能击穿防线；本轮早先的「${archivedTactic}」已被${guard.name}记下并彻底失效。`;
  } else {
    failureReason = `${guard.maxTurns}句之内未能击穿防线，最后停在「${archivedTactic}」，${guard.name}失去耐性离去。`;
  }

  let glancedHint: string | undefined;
  if (glancedWeaknessThisRun) {
    if (options?.glancedSnapshot?.tactic) {
      glancedHint = `墙角浅痕：上一轮提到「${options.glancedSnapshot.tactic}」时，${guard.name}曾明显顿了一下——顺着那条缝继续深挖，别换回常规套路。`;
    } else {
      glancedHint = `墙角浅痕：上一轮你曾短暂擦过${guard.name}的软肋——顺着让对方停顿的那条缝继续深挖，别换回常规套路。`;
    }
  } else {
    glancedHint = `墙角浅痕：${vectorLabel}对${guard.name}毫无用处，下一次需要换一套完全不同的切入角度。`;
  }

  return {
    id: `${guard.id}-fail-${attemptNumber}-${Date.now()}`,
    guardId: guard.id,
    attemptNumber,
    timestamp: Date.now(),
    burnedVector: archivedVector,
    burnedVectorLabel: vectorLabel,
    tacticUsed: archivedTactic,
    keyQuote: archivedQuote.slice(0, 80),
    failureReason,
    glancedHint,
  };
}
