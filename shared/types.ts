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
