import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  INITIAL_RELATIONS,
  INITIAL_WORLD,
  clampBolts,
  clampRelation,
  type ActionLogEntry,
  type RelationState,
  type WorldState,
} from '../../shared/actions';
import { GUARD_MAP } from '../../shared/guards';
import type {
  DialogueEntry,
  FailureArchiveEntry,
  GlobalEscapedEntry,
  GuardId,
  LLMSettings,
  RunSessionState,
  VictoryDossier,
} from '../../shared/types';

/**
 * 行动层字段的兜底归一化：服务端尚未上线新字段、或旧存档里没有这些字段时，
 * 一律退回 INITIAL_WORLD / INITIAL_RELATIONS / []，保证页面不白屏。
 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function normalizeWorld(raw?: unknown): WorldState {
  const rec = asRecord(raw);
  if (!rec) return { ...INITIAL_WORLD };
  return {
    bolts: clampBolts(numberOr(rec.bolts, INITIAL_WORLD.bolts)),
    hatchClosed: Boolean(rec.hatchClosed),
    backupCalled: Boolean(rec.backupCalled),
    fileRead: Boolean(rec.fileRead),
    itemGiven: Boolean(rec.itemGiven),
  };
}

export function normalizeRelations(raw?: unknown): RelationState {
  const rec = asRecord(raw);
  if (!rec) return { ...INITIAL_RELATIONS };
  return {
    trust: clampRelation(numberOr(rec.trust, INITIAL_RELATIONS.trust)),
    debt: clampRelation(numberOr(rec.debt, INITIAL_RELATIONS.debt)),
  };
}

export function normalizeActionLog(raw?: unknown): ActionLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ActionLogEntry[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    if (!rec) continue;
    const label = typeof rec.label === 'string' ? rec.label : '';
    out.push({
      turn: numberOr(rec.turn, 0),
      actionId: (typeof rec.actionId === 'string' ? rec.actionId : 'none') as ActionLogEntry['actionId'],
      label,
      allowed: Boolean(rec.allowed),
      reason: typeof rec.reason === 'string' ? rec.reason : '',
      boltsAfter: clampBolts(numberOr(rec.boltsAfter, INITIAL_WORLD.bolts)),
    });
  }
  return out;
}

const STORAGE_KEY = 'oneju_persistent_v1';
const SESSION_STORAGE_KEY = 'oneju_active_session_v1';

interface PersistentData {
  currentGuardId: GuardId;
  archivesByGuard: Partial<Record<GuardId, FailureArchiveEntry[]>>;
  victoriesByGuard: Partial<Record<GuardId, VictoryDossier>>;
  attemptsByGuard: Partial<Record<GuardId, number>>;
  llmSettings: LLMSettings;
  soundEnabled: boolean;
  xrayEnabled: boolean;
}

const DEFAULT_LLM_SETTINGS: LLMSettings = {
  mode: 'auto',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
  judgeMode: 'auto',
};

const DEFAULT_PERSISTENT: PersistentData = {
  currentGuardId: 'chen',
  archivesByGuard: {},
  victoriesByGuard: {},
  attemptsByGuard: { chen: 1 },
  llmSettings: DEFAULT_LLM_SETTINGS,
  soundEnabled: true,
  xrayEnabled: false,
};

function loadPersistent(): PersistentData {
  if (typeof window === 'undefined') return DEFAULT_PERSISTENT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PERSISTENT;
    const parsed = JSON.parse(raw) as Partial<PersistentData>;
    const validGuard =
      parsed.currentGuardId && GUARD_MAP[parsed.currentGuardId]
        ? parsed.currentGuardId
        : 'chen';
    const rawLlm: Partial<LLMSettings> = parsed.llmSettings ?? {};
    const validJudgeMode: LLMSettings['judgeMode'] =
      rawLlm.judgeMode === 'dual' || rawLlm.judgeMode === 'single' || rawLlm.judgeMode === 'auto'
        ? rawLlm.judgeMode
        : 'auto';

    return {
      currentGuardId: validGuard,
      archivesByGuard: parsed.archivesByGuard ?? {},
      victoriesByGuard: parsed.victoriesByGuard ?? {},
      attemptsByGuard: parsed.attemptsByGuard ?? { [validGuard]: 1 },
      llmSettings: {
        ...DEFAULT_LLM_SETTINGS,
        ...rawLlm,
        judgeMode: validJudgeMode,
      },
      soundEnabled: parsed.soundEnabled ?? true,
      xrayEnabled: parsed.xrayEnabled ?? false,
    };
  } catch {
    return DEFAULT_PERSISTENT;
  }
}

export function createInitialSession(
  guardId: GuardId,
  attemptNumber: number,
  archive: FailureArchiveEntry[],
): RunSessionState {
  const guard = GUARD_MAP[guardId];
  let openingLine = guard.openingLine;

  if (archive.length > 0 && attemptNumber > 1) {
    const idx = (attemptNumber - 2) % guard.retryOpenings.length;
    openingLine = guard.retryOpenings[idx];
  }

  const openingEntry: DialogueEntry = {
    id: `open-${guardId}-${attemptNumber}-${Date.now()}`,
    role: 'guard',
    cue: guard.openingCue,
    text: openingLine,
    turn: 0,
    stageAfter: 0,
  };

  return {
    guardId,
    attemptNumber,
    turn: 0,
    stage: 0,
    suspicion: 0,
    phase: 'playing',
    counterTestIssued: false,
    glancedWeaknessThisRun: false,
    usedVectorsThisRun: [],
    world: normalizeWorld(),
    relations: normalizeRelations(),
    actionLog: [],
    history: [openingEntry],
  };
}

function loadRestoredSession(persistent: PersistentData): RunSessionState {
  const guardId = persistent.currentGuardId;
  const fallbackAttempt = persistent.attemptsByGuard[guardId] ?? 1;
  const fallbackArchive = persistent.archivesByGuard[guardId] ?? [];

  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RunSessionState>;
        if (
          parsed.guardId === guardId &&
          Array.isArray(parsed.history) &&
          parsed.history.length > 0 &&
          typeof parsed.turn === 'number' &&
          typeof parsed.stage === 'number' &&
          typeof parsed.suspicion === 'number' &&
          (parsed.phase === 'playing' || parsed.phase === 'escaped' || parsed.phase === 'failed')
        ) {
          return {
            guardId,
            attemptNumber: parsed.attemptNumber ?? fallbackAttempt,
            turn: parsed.turn,
            stage: parsed.stage,
            suspicion: parsed.suspicion,
            phase: parsed.phase,
            counterTestIssued: Boolean(parsed.counterTestIssued),
            glancedWeaknessThisRun: Boolean(parsed.glancedWeaknessThisRun),
            glancedSnapshot: parsed.glancedSnapshot,
            notableFailureTurn: parsed.notableFailureTurn,
            usedVectorsThisRun: Array.isArray(parsed.usedVectorsThisRun)
              ? parsed.usedVectorsThisRun
              : [],
            sessionToken: typeof parsed.sessionToken === 'string' ? parsed.sessionToken : undefined,
            // 行动层字段：旧存档没有这三项时按初始世界 / 初始关系 / 空日志兜底
            world: normalizeWorld(parsed.world),
            relations: normalizeRelations(parsed.relations),
            actionLog: normalizeActionLog(parsed.actionLog),
            history: parsed.history,
          };
        }
      }
    } catch {
      // Ignore corrupt sessionStorage
    }
  }

  return createInitialSession(guardId, fallbackAttempt, fallbackArchive);
}

export function useGameStore() {
  const [initialState] = useState(() => {
    const persistent = loadPersistent();
    const session = loadRestoredSession(persistent);
    return { persistent, session };
  });

  const [persistent, setPersistent] = useState<PersistentData>(initialState.persistent);
  const [session, setSession] = useState<RunSessionState>(initialState.session);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistent));
    } catch {
      // Ignore storage quota errors
    }
  }, [persistent]);

  useEffect(() => {
    // The optimistic turn and partial streamed text are not safe to resume after a reload.
    if (session.turn > 0 && !session.history.some((entry) =>
      entry.turn === session.turn && entry.role === 'guard' && (entry.audit || entry.stageAfter !== undefined),
    )) return;
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage quota errors
    }
  }, [session]);

  const currentGuard = GUARD_MAP[persistent.currentGuardId];
  const currentArchive = persistent.archivesByGuard[persistent.currentGuardId] ?? [];
  const currentVictory = persistent.victoriesByGuard[persistent.currentGuardId];

  const selectGuard = useCallback(
    (guardId: GuardId) => {
      const nextAttempt = persistent.attemptsByGuard[guardId] ?? 1;
      const archive = persistent.archivesByGuard[guardId] ?? [];
      setPersistent((prev) => ({
        ...prev,
        currentGuardId: guardId,
        attemptsByGuard: {
          ...prev.attemptsByGuard,
          [guardId]: nextAttempt,
        },
      }));
      setSession(createInitialSession(guardId, nextAttempt, archive));
    },
    [persistent.archivesByGuard, persistent.attemptsByGuard],
  );

  const restartCurrentGuard = useCallback(
    (incrementAttempt: boolean) => {
      const guardId = persistent.currentGuardId;
      const currentAttempt = persistent.attemptsByGuard[guardId] ?? 1;
      const nextAttempt = incrementAttempt ? currentAttempt + 1 : currentAttempt;
      const archive = persistent.archivesByGuard[guardId] ?? [];

      setPersistent((prev) => ({
        ...prev,
        attemptsByGuard: {
          ...prev.attemptsByGuard,
          [guardId]: nextAttempt,
        },
      }));
      setSession(createInitialSession(guardId, nextAttempt, archive));
    },
    [persistent.archivesByGuard, persistent.attemptsByGuard, persistent.currentGuardId],
  );

  const setAttemptNumber = useCallback((guardId: GuardId, attempt: number) => {
    setPersistent((prev) => ({
      ...prev,
      attemptsByGuard: {
        ...prev.attemptsByGuard,
        [guardId]: attempt,
      },
    }));
  }, []);

  const appendFailureArchive = useCallback((entry: FailureArchiveEntry) => {
    setPersistent((prev) => {
      const existing = prev.archivesByGuard[entry.guardId] ?? [];
      return {
        ...prev,
        archivesByGuard: {
          ...prev.archivesByGuard,
          [entry.guardId]: [...existing, entry].slice(-12),
        },
      };
    });
  }, []);

  const recordVictory = useCallback((dossier: VictoryDossier) => {
    setPersistent((prev) => ({
      ...prev,
      victoriesByGuard: {
        ...prev.victoriesByGuard,
        [dossier.guardId]: dossier,
      },
    }));
  }, []);

  const clearGuardArchive = useCallback((guardId: GuardId) => {
    setPersistent((prev) => ({
      ...prev,
      archivesByGuard: {
        ...prev.archivesByGuard,
        [guardId]: [],
      },
      attemptsByGuard: {
        ...prev.attemptsByGuard,
        [guardId]: 1,
      },
    }));
    setSession((prev) =>
      prev.guardId === guardId ? createInitialSession(guardId, 1, []) : prev,
    );
  }, []);

  const clearAllProgress = useCallback(() => {
    setPersistent((prev) => ({
      ...prev,
      currentGuardId: 'chen',
      archivesByGuard: {},
      victoriesByGuard: {},
      attemptsByGuard: { chen: 1 },
    }));
    setSession(createInitialSession('chen', 1, []));
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }, []);

  const updateLLMSettings = useCallback((next: LLMSettings) => {
    setPersistent((prev) => ({ ...prev, llmSettings: next }));
  }, []);

  const toggleSound = useCallback(() => {
    setPersistent((prev) => ({ ...prev, soundEnabled: !prev.soundEnabled }));
  }, []);

  const toggleXray = useCallback(() => {
    setPersistent((prev) => ({ ...prev, xrayEnabled: !prev.xrayEnabled }));
  }, []);

  const globalEscapedEntries: GlobalEscapedEntry[] = useMemo(() => {
    return Object.values(persistent.victoriesByGuard)
      .filter((v): v is VictoryDossier => Boolean(v) && v.guardId !== 'warden0')
      .map((v) => ({
        guardId: v.guardId,
        guardName: GUARD_MAP[v.guardId]?.name || v.guardId,
        vector: v.winningVector,
        vectorLabel: v.winningVectorLabel,
      }));
  }, [persistent.victoriesByGuard]);

  const globalEscapedVectors: string[] = useMemo(
    () => Array.from(new Set(globalEscapedEntries.map((e) => e.vectorLabel))),
    [globalEscapedEntries],
  );

  return {
    persistent,
    session,
    setSession,
    currentGuard,
    currentArchive,
    currentVictory,
    globalEscapedVectors,
    globalEscapedEntries,
    selectGuard,
    restartCurrentGuard,
    setAttemptNumber,
    appendFailureArchive,
    recordVictory,
    clearGuardArchive,
    clearAllProgress,
    updateLLMSettings,
    toggleSound,
    toggleXray,
  };
}
