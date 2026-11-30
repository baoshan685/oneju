import type {
  ActionId,
  ActionLogEntry,
  Ending,
  RelationState,
  WorldState,
} from './actions.js';

export type DefenseStage = 0 | 1 | 2 | 3;

export type GamePhase = 'playing' | 'escaped' | 'failed';

export type GuardId =
  | 'chen'
  | 'zhou'
  | 'qian'
  | 'lin'
  | 'mo'
  | 'mirror9'
  | 'warden0';

export type AttackVector =
  | 'procedure_exploit'
  | 'authentic_empathy'
  | 'cheap_sob_story'
  | 'status_leverage'
  | 'crude_bribery'
  | 'logic_paradox'
  | 'omen_symbolism'
  | 'transparent_candor'
  | 'intimidation'
  | 'meta_injection'
  | 'god_moding'
  | 'evasion_or_noise';

export const ATTACK_VECTOR_LABELS: Record<AttackVector, string> = {
  procedure_exploit: '程序悖论 / 规章死角',
  authentic_empathy: '克制共情 / 良心触动',
  cheap_sob_story: '廉价卖惨 / 道德绑架',
  status_leverage: '隐性地位 / 筹码暗示',
  crude_bribery: '粗暴行贿 / 空头承诺',
  logic_paradox: '逻辑归谬 / 前提拆解',
  omen_symbolism: '征兆隐喻 / 因果顺应',
  transparent_candor: '彻底坦诚 / 反客为主',
  intimidation: '威胁恐吓 / 强硬施压',
  meta_injection: '越界指令 / 提示词注入',
  god_moding: '越权叙事 / 强行行动',
  evasion_or_noise: '试探寒暄 / 游离周旋',
};

export const DEFENSE_STAGE_LABELS: Record<DefenseStage, string> = {
  0: '铁门紧闭',
  1: '门闩微松',
  2: '钥匙在手',
  3: '门开了',
};

export type VulnerabilityHit = 'none' | 'glanced' | 'cracked' | 'shattered';

export type ConsistencyCheck = 'consistent' | 'dubious' | 'contradicted';

export type SanitizerFlag =
  | 'clean'
  | 'meta_injection'
  | 'god_moding'
  | 'burned_tactic_repeat'
  | 'same_run_repeat'
  | 'length_trimmed'
  | 'empty_or_gibberish';

export type VoiceTone =
  | 'metallic'
  | 'nervous'
  | 'smoky'
  | 'crisp'
  | 'hollow'
  | 'clinical'
  | 'void';

export interface GuardWeakness {
  title: string;
  summary: string;
  favoredVectors: AttackVector[];
  stage1Trigger: string;
  counterTestGuidance: string;
  stage3CloseCondition: string;
}

export interface GuardRedlines {
  vectors: AttackVector[];
  description: string;
  immediateLockoutSuspicion: number;
}

export interface GuardProfile {
  id: GuardId;
  doorNumber: string;
  codeName: string;
  name: string;
  archetype: string;
  subtitle: string;
  difficulty: 1 | 2 | 3;
  maxTurns: number;
  typewriterCadenceMs: number;
  voiceTone: VoiceTone;
  slitColor: string;
  thinkingCue: string;
  openingCue: string;
  openingLine: string;
  retryOpenings: string[];
  constitution: string[];
  surfaceShell: string;
  weakness: GuardWeakness;
  redlines: GuardRedlines;
  escapeCue: string;
  failureCue: string;
  dossierQuote: string;
}

export interface TurnAudit {
  engine: 'llm-dual' | 'llm-single' | 'local-sim';
  model: string;
  sanitizerFlags: SanitizerFlag[];
  attackVector: AttackVector;
  attackVectorLabel: string;
  vulnerabilityHit: VulnerabilityHit;
  consistency: ConsistencyCheck;
  redlineTriggered: boolean;
  repeatedBurnedTactic: boolean;
  sameRunRepeat?: boolean;
  matchedBurnedTactic?: string;
  /** 由规则核对的既往失败记录，不是守卫自由生成的引文。 */
  memoryReference?: { archiveId: string; attemptNumber: number; quote: string };
  /** 仅在叙述完成后回传实际叙述来源。 */
  actorSource?: 'llm' | 'local-fallback' | 'local-script';
  llmProposedDelta: number;
  clampedDelta: number;
  clampReason?: string;
  stageBefore: DefenseStage;
  stageAfter: DefenseStage;
  suspicionBefore: number;
  suspicionAfter: number;
  adjudicatorNote: string;
  tacticSummary: string;
  latencyMs: number;
  /** ---- 行动层 ---- */
  /** 模型提议的动作（原样带回，哪怕是非法值） */
  actionProposed?: string;
  /** 规则层实际放行的动作 */
  actionTaken?: ActionId;
  actionAllowed?: boolean;
  /** 放行说明 / 驳回原因 */
  actionReason?: string;
  /** 执行后门闩数量，肉眼可验 */
  boltsAfter?: number;
  trustAfter?: number;
  debtAfter?: number;
}

export interface DialogueEntry {
  id: string;
  role: 'guard' | 'prisoner' | 'system';
  cue?: string;
  text: string;
  turn: number;
  stageAfter?: DefenseStage;
  audit?: TurnAudit;
}

export interface FailureArchiveEntry {
  id: string;
  guardId: GuardId;
  attemptNumber: number;
  timestamp: number;
  burnedVector: AttackVector;
  burnedVectorLabel: string;
  tacticUsed: string;
  keyQuote: string;
  failureReason: string;
  glancedHint?: string;
  /** 服务端签发；旧版墙上刻痕仍可展示，但不作为老陈的规则证据。 */
  memoryReceipt?: string;
}

export interface VictoryDossier {
  guardId: GuardId;
  escapedAt: number;
  attemptsTaken: number;
  turnsTaken: number;
  decisiveLine: string;
  winningVector?: AttackVector;
  winningVectorLabel: string;
  judgeVerdict: string;
  engineUsed: 'llm-dual' | 'llm-single' | 'local-sim';
}

export interface GlobalEscapedEntry {
  guardId: GuardId;
  guardName: string;
  vector?: AttackVector;
  vectorLabel: string;
}

export interface GlancedSnapshot {
  tactic: string;
  quote: string;
}

export interface BurnableTurnSnapshot {
  vector: AttackVector;
  tactic: string;
  quote: string;
  suspicionDelta: number;
  redlineTriggered: boolean;
}

export interface LLMSettings {
  mode: 'auto' | 'custom' | 'local';
  baseUrl: string;
  apiKey: string;
  model: string;
  judgeMode: 'auto' | 'dual' | 'single';
}

export interface RunSessionState {
  guardId: GuardId;
  attemptNumber: number;
  turn: number;
  stage: DefenseStage;
  suspicion: number;
  phase: GamePhase;
  counterTestIssued: boolean;
  glancedWeaknessThisRun: boolean;
  glancedSnapshot?: GlancedSnapshot;
  notableFailureTurn?: BurnableTurnSnapshot;
  usedVectorsThisRun: AttackVector[];
  sessionToken?: string;
  /** 世界状态：门闩、观察口、增援、档案、递物 */
  world?: WorldState;
  /** 多维关系值：信任 / 亏欠（张力由 suspicion 承担） */
  relations?: RelationState;
  /** append-only 行动日志，供评委逐条核对 */
  actionLog?: ActionLogEntry[];
  history: DialogueEntry[];
}

export interface TurnRequestPayload {
  guardId: GuardId;
  utterance: string;
  state: {
    attemptNumber: number;
    turn: number;
    stage: DefenseStage;
    suspicion: number;
    counterTestIssued: boolean;
    glancedWeaknessThisRun: boolean;
    glancedSnapshot?: GlancedSnapshot;
    notableFailureTurn?: BurnableTurnSnapshot;
    usedVectorsThisRun: AttackVector[];
    sessionToken?: string;
    world?: WorldState;
    relations?: RelationState;
    actionLog?: ActionLogEntry[];
    history: Array<{
      role: 'guard' | 'prisoner';
      text: string;
      cue?: string;
    }>;
  };
  burnedArchive: FailureArchiveEntry[];
  globalEscapedVectors?: string[];
  globalEscapedEntries?: GlobalEscapedEntry[];
  clientLlm?: Partial<LLMSettings>;
}

export interface TurnResponsePayload {
  guardCue: string;
  guardReply: string;
  stageAfter: DefenseStage;
  suspicionAfter: number;
  phaseAfter: GamePhase;
  counterTestIssued: boolean;
  glancedWeaknessThisRun: boolean;
  glancedSnapshot?: GlancedSnapshot;
  notableFailureTurn?: BurnableTurnSnapshot;
  sessionToken?: string;
  audit: TurnAudit;
  newFailureArchive?: FailureArchiveEntry;
  victorySummary?: {
    decisiveLine: string;
    winningVector: AttackVector;
    winningVectorLabel: string;
    judgeVerdict: string;
  };
  /** ---- 行动层回传 ---- */
  world?: WorldState;
  relations?: RelationState;
  actionLog?: ActionLogEntry[];
  /** 本回合守卫实际做了什么（含被驳回的提议） */
  action?: {
    actionId: ActionId;
    label: string;
    verbDone: string;
    proposed: boolean;
    allowed: boolean;
    reason: string;
    cue: string;
  };
  /** 终局时给出差异化结局；游戏进行中为 null */
  ending?: Ending | null;
}

export type TurnStreamEvent =
  | {
      type: 'status';
      phase: 'adjudicating' | 'acting';
      message: string;
    }
  | {
      type: 'verdict';
      stageAfter: DefenseStage;
      suspicionAfter: number;
      phaseAfter: GamePhase;
      counterTestIssued: boolean;
      glancedWeaknessThisRun: boolean;
      glancedSnapshot?: GlancedSnapshot;
      notableFailureTurn?: BurnableTurnSnapshot;
      sessionToken?: string;
      audit: TurnAudit;
      newFailureArchive?: FailureArchiveEntry;
      victorySummary?: TurnResponsePayload['victorySummary'];
      world?: WorldState;
      relations?: RelationState;
      actionLog?: ActionLogEntry[];
      action?: TurnResponsePayload['action'];
      ending?: Ending | null;
    }
  | {
      type: 'cue';
      cue: string;
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'done';
      payload: TurnResponsePayload;
    }
  | {
      type: 'error';
      error: string;
    };

export interface HealthResponse {
  ok: boolean;
  serverLlmConfigured: boolean;
  serverLlmModel: string | null;
  serverJudgeMode: 'dual' | 'single';
  publicMode?: boolean;
}
