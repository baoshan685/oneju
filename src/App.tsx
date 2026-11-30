import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { INITIAL_WORLD, clampBolts, type Ending, type WorldState } from '../shared/actions';
import { GUARDS } from '../shared/guards';
import type {
  DialogueEntry,
  FailureArchiveEntry,
  GuardId,
  HealthResponse,
  TurnAudit,
  TurnResponsePayload,
} from '../shared/types';
import { fetchHealth, submitTurnStream } from './api/gameClient';
import { soundEngine } from './audio/soundEngine';
import { CorridorOverlay } from './components/CorridorOverlay';
import { DoorSlit } from './components/DoorSlit';
import { RelationPanel } from './components/RelationPanel';
import { SettingsOverlay } from './components/SettingsOverlay';
import { SpeechInput } from './components/SpeechInput';
import { Transcript } from './components/Transcript';
import { WallArchiveOverlay } from './components/WallArchiveOverlay';
import { WhisperBar } from './components/WhisperBar';
import { WorldBar } from './components/WorldBar';
import { buildActionSystemLine } from './state/actionNarration';
import {
  normalizeActionLog,
  normalizeRelations,
  normalizeWorld,
  useGameStore,
} from './state/useGameStore';

type ActiveOverlay = 'none' | 'corridor' | 'archive' | 'settings';

function isLocalLoopbackUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url.trim());
}

export function App() {
  const {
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
  } = useGameStore();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [overlay, setOverlay] = useState<ActiveOverlay>('none');
  const [isThinking, setIsThinking] = useState(false);
  const [thinkingCueText, setThinkingCueText] = useState<string | undefined>(undefined);
  const [streamingEntryId, setStreamingEntryId] = useState<string | undefined>(undefined);
  const [isGuardTyping, setIsGuardTyping] = useState(false);
  const [skipSignal, setSkipSignal] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [slamShake, setSlamShake] = useState(false);
  const [tensionPulse, setTensionPulse] = useState(false);
  const [latestFailure, setLatestFailure] = useState<FailureArchiveEntry | undefined>(undefined);
  const [decisiveLine, setDecisiveLine] = useState<string | undefined>(undefined);
  const [ending, setEnding] = useState<Ending | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  const cancelInFlight = useCallback(() => {
    requestSeqRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsThinking(false);
    setThinkingCueText(undefined);
    setStreamingEntryId(undefined);
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    soundEngine.setEnabled(persistent.soundEnabled);
  }, [persistent.soundEnabled]);

  useEffect(() => {
    void fetchHealth()
      .then((h) => setHealth(h))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && overlay !== 'none') {
        setOverlay('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overlay]);

  const triggerTensionPulse = useCallback(() => {
    setTensionPulse(true);
    window.setTimeout(() => setTensionPulse(false), 360);
  }, []);

  const handleSelectGuard = useCallback(
    (guardId: GuardId) => {
      cancelInFlight();
      setErrorMessage(null);
      setLatestFailure(undefined);
      setDecisiveLine(undefined);
      setEnding(null);
      selectGuard(guardId);
    },
    [cancelInFlight, selectGuard],
  );

  const handleRetry = useCallback(
    (incrementAttempt: boolean) => {
      cancelInFlight();
      setErrorMessage(null);
      setLatestFailure(undefined);
      setDecisiveLine(undefined);
      setEnding(null);
      restartCurrentGuard(incrementAttempt);
    },
    [cancelInFlight, restartCurrentGuard],
  );

  const handleQuickContinue = useCallback(() => {
    if (session.phase === 'failed') {
      handleRetry(true);
      return;
    }
    if (session.phase === 'escaped') {
      const idx = GUARDS.findIndex((g) => g.id === currentGuard.id);
      if (idx >= 0 && idx < GUARDS.length - 1) {
        handleSelectGuard(GUARDS[idx + 1].id);
      } else {
        setOverlay('corridor');
      }
    }
  }, [currentGuard.id, handleRetry, handleSelectGuard, session.phase]);

  const handleSkipTyping = useCallback(() => {
    setSkipSignal((n) => n + 1);
  }, []);

  const applyOutcomeEffects = useCallback(
    (
      guardId: GuardId,
      attemptNumber: number,
      turnNumber: number,
      stageBefore: number,
      outcome: {
        stageAfter: TurnResponsePayload['stageAfter'];
        phaseAfter: TurnResponsePayload['phaseAfter'];
        audit: TurnAudit;
        newFailureArchive?: FailureArchiveEntry;
        victorySummary?: TurnResponsePayload['victorySummary'];
      },
    ) => {
      if (outcome.phaseAfter === 'escaped') {
        soundEngine.playDoorUnlock();
        if (outcome.victorySummary) {
          setDecisiveLine(outcome.victorySummary.decisiveLine);
          recordVictory({
            guardId,
            escapedAt: Date.now(),
            attemptsTaken: attemptNumber,
            turnsTaken: turnNumber,
            decisiveLine: outcome.victorySummary.decisiveLine,
            winningVector: outcome.victorySummary.winningVector,
            winningVectorLabel: outcome.victorySummary.winningVectorLabel,
            judgeVerdict: outcome.victorySummary.judgeVerdict,
            engineUsed: outcome.audit.engine,
          });
        }
      } else if (outcome.phaseAfter === 'failed') {
        soundEngine.playShutterSlam();
        setSlamShake(true);
        window.setTimeout(() => setSlamShake(false), 300);
        if (outcome.newFailureArchive) {
          setLatestFailure(outcome.newFailureArchive);
          appendFailureArchive(outcome.newFailureArchive);
        }
      } else if (outcome.stageAfter > stageBefore) {
        soundEngine.playBoltLoosen(outcome.stageAfter === 2 ? 2 : 1);
      } else if (
        outcome.audit.redlineTriggered ||
        outcome.audit.repeatedBurnedTactic ||
        outcome.audit.sameRunRepeat ||
        outcome.audit.attackVector === 'meta_injection' ||
        outcome.audit.attackVector === 'god_moding'
      ) {
        soundEngine.playSuspicionSpike();
        triggerTensionPulse();
      }
    },
    [appendFailureArchive, recordVictory, triggerTensionPulse],
  );

  const handleSubmitSpeech = useCallback(
    async (rawText: string) => {
      setErrorMessage(null);

      // Pure-language meta commands ("语言就是操作")
      if (rawText === '/重来' || rawText === '/再试') {
        handleRetry(session.phase === 'failed');
        return;
      }
      if (rawText === '/走廊' || rawText === '/换班') {
        setOverlay('corridor');
        return;
      }
      if (rawText === '/刻痕' || rawText === '/档案') {
        setOverlay('archive');
        return;
      }
      if (rawText === '/剖面') {
        toggleXray();
        return;
      }
      if (rawText === '/设定') {
        setOverlay('settings');
        return;
      }

      const previousSession = session;
      const previousFailure = latestFailure;
      const previousDecisive = decisiveLine;
      const startedFreshAfterEnding = session.phase !== 'playing';
      const bumpedAttemptOnSuccess = session.phase === 'failed';

      // If player starts typing directly after an ending, prepare a fresh knock (persist attempt only after success!)
      let activeSession = session;
      const activeArchive = currentArchive;
      if (startedFreshAfterEnding) {
        const nextAttempt = bumpedAttemptOnSuccess
          ? session.attemptNumber + 1
          : session.attemptNumber;
        const freshOpen: DialogueEntry = {
          id: `open-quick-${currentGuard.id}-${nextAttempt}-${Date.now()}`,
          role: 'guard',
          cue: currentGuard.openingCue,
          text:
            activeArchive.length > 0 && nextAttempt > 1
              ? currentGuard.retryOpenings[(nextAttempt - 2) % currentGuard.retryOpenings.length]
              : currentGuard.openingLine,
          turn: 0,
          stageAfter: 0,
        };
        activeSession = {
          guardId: currentGuard.id,
          attemptNumber: nextAttempt,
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
          history: [freshOpen],
        };
        setLatestFailure(undefined);
        setDecisiveLine(undefined);
        setEnding(null);
      }

      const nextTurn = activeSession.turn + 1;
      const prisonerEntry: DialogueEntry = {
        id: `p-${nextTurn}-${Date.now()}`,
        role: 'prisoner',
        text: rawText,
        turn: nextTurn,
      };
      const streamGuardEntryId = `g-${nextTurn}-${Date.now()}`;
      const historyWithPrisoner = [...activeSession.history, prisonerEntry];

      // Register fresh AbortController + request sequence token to prevent cross-guard race overwrite
      cancelInFlight();
      const mySeq = requestSeqRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setSession({
        ...activeSession,
        turn: nextTurn,
        history: historyWithPrisoner,
      });
      setIsThinking(true);
      setThinkingCueText(currentGuard.thinkingCue);

      let verdictApplied = false;
      let attemptPersisted = false;
      let streamedCue = '';
      let streamedText = '';
      // 流式路径里 verdict 事件同样带 world / relations / action / ending，先存下来
      let streamedWorld: WorldState | undefined;
      let streamedAction: TurnResponsePayload['action'] | undefined;

      const ensureAttemptPersisted = () => {
        if (bumpedAttemptOnSuccess && !attemptPersisted) {
          attemptPersisted = true;
          setAttemptNumber(currentGuard.id, activeSession.attemptNumber);
        }
      };

      try {
        const response = await submitTurnStream(
          {
            guardId: currentGuard.id,
            utterance: rawText,
            state: {
              attemptNumber: activeSession.attemptNumber,
              turn: nextTurn,
              stage: activeSession.stage,
              suspicion: activeSession.suspicion,
              counterTestIssued: activeSession.counterTestIssued,
              glancedWeaknessThisRun: activeSession.glancedWeaknessThisRun,
              glancedSnapshot: activeSession.glancedSnapshot,
              notableFailureTurn: activeSession.notableFailureTurn,
              usedVectorsThisRun: activeSession.usedVectorsThisRun,
              sessionToken: activeSession.sessionToken,
              world: activeSession.world ?? INITIAL_WORLD,
              relations: activeSession.relations ?? normalizeRelations(),
              actionLog: activeSession.actionLog ?? [],
              history: activeSession.history
                .filter((e): e is DialogueEntry & { role: 'guard' | 'prisoner' } =>
                  e.role === 'guard' || e.role === 'prisoner',
                )
                .map((e) => ({
                  role: e.role,
                  text: e.text,
                  cue: e.cue,
                })),
            },
            burnedArchive: activeArchive,
            globalEscapedVectors,
            globalEscapedEntries,
            clientLlm: persistent.llmSettings,
          },
          {
            onStatus: (_phase, message) => {
              if (mySeq !== requestSeqRef.current) return;
              setThinkingCueText(message);
            },
            onVerdict: (verdict) => {
              if (mySeq !== requestSeqRef.current) return;
              verdictApplied = true;
              ensureAttemptPersisted();

              if (verdict.world) streamedWorld = verdict.world;
              if (verdict.action) streamedAction = verdict.action;
              if (verdict.ending !== undefined) setEnding(verdict.ending ?? null);

              setSession((prev) => ({
                ...prev,
                turn: nextTurn,
                stage: verdict.stageAfter,
                suspicion: verdict.suspicionAfter,
                phase: verdict.phaseAfter,
                counterTestIssued: verdict.counterTestIssued,
                glancedWeaknessThisRun: verdict.glancedWeaknessThisRun,
                glancedSnapshot: verdict.glancedSnapshot,
                notableFailureTurn: verdict.notableFailureTurn,
                sessionToken: verdict.sessionToken,
                world: verdict.world ? normalizeWorld(verdict.world) : prev.world,
                relations: verdict.relations ? normalizeRelations(verdict.relations) : prev.relations,
                usedVectorsThisRun: [...prev.usedVectorsThisRun, verdict.audit.attackVector],
              }));

              applyOutcomeEffects(
                currentGuard.id,
                activeSession.attemptNumber,
                nextTurn,
                activeSession.stage,
                verdict,
              );
            },
            onCue: (cue) => {
              if (mySeq !== requestSeqRef.current) return;
              streamedCue = cue;
              setStreamingEntryId(streamGuardEntryId);
              setSession((prev) => {
                const exists = prev.history.some((h) => h.id === streamGuardEntryId);
                if (exists) {
                  return {
                    ...prev,
                    history: prev.history.map((h) =>
                      h.id === streamGuardEntryId ? { ...h, cue } : h,
                    ),
                  };
                }
                const entry: DialogueEntry = {
                  id: streamGuardEntryId,
                  role: 'guard',
                  cue,
                  text: streamedText,
                  turn: nextTurn,
                };
                return { ...prev, history: [...historyWithPrisoner, entry] };
              });
            },
            onDelta: (delta) => {
              if (mySeq !== requestSeqRef.current) return;
              streamedText += delta;
              setStreamingEntryId(streamGuardEntryId);
              setSession((prev) => {
                const exists = prev.history.some((h) => h.id === streamGuardEntryId);
                if (exists) {
                  return {
                    ...prev,
                    history: prev.history.map((h) =>
                      h.id === streamGuardEntryId
                        ? { ...h, cue: streamedCue || h.cue, text: streamedText }
                        : h,
                    ),
                  };
                }
                const entry: DialogueEntry = {
                  id: streamGuardEntryId,
                  role: 'guard',
                  cue: streamedCue || undefined,
                  text: streamedText,
                  turn: nextTurn,
                };
                return { ...prev, history: [...historyWithPrisoner, entry] };
              });
            },
          },
          controller.signal,
        );

        if (mySeq !== requestSeqRef.current) return;
        ensureAttemptPersisted();

        const finalGuardEntry: DialogueEntry = {
          id: streamGuardEntryId,
          role: 'guard',
          cue: response.guardCue,
          text: response.guardReply,
          turn: nextTurn,
          stageAfter: response.stageAfter,
          audit: response.audit,
        };

        // 行动层：世界 / 关系 / 行动日志 / 守卫动作的系统行
        const finalWorld = response.world
          ? normalizeWorld(response.world)
          : streamedWorld
            ? normalizeWorld(streamedWorld)
            : undefined;
        const finalRelations = response.relations ? normalizeRelations(response.relations) : undefined;
        const finalActionLog = response.actionLog ? normalizeActionLog(response.actionLog) : undefined;
        const finalAction = response.action ?? streamedAction;
        const boltsBefore = clampBolts((activeSession.world ?? INITIAL_WORLD).bolts);
        const lastLoggedBolts =
          finalActionLog && finalActionLog.length > 0
            ? finalActionLog[finalActionLog.length - 1].boltsAfter
            : undefined;
        const boltsAfter = finalWorld?.bolts ?? lastLoggedBolts ?? response.audit.boltsAfter;
        const systemLine = finalAction
          ? buildActionSystemLine({
              guardName: currentGuard.name,
              action: finalAction,
              tension: response.suspicionAfter,
              relations: finalRelations ?? activeSession.relations,
              boltsBefore,
              boltsAfter,
            })
          : null;
        const systemEntry: DialogueEntry | null = systemLine
          ? {
              id: `sys-${nextTurn}-${Date.now()}`,
              role: 'system',
              text: systemLine,
              turn: nextTurn,
            }
          : null;

        setSession((prev) => ({
          ...prev,
          turn: nextTurn,
          stage: response.stageAfter,
          suspicion: response.suspicionAfter,
          phase: response.phaseAfter,
          counterTestIssued: response.counterTestIssued,
          glancedWeaknessThisRun: response.glancedWeaknessThisRun,
          glancedSnapshot: response.glancedSnapshot,
          notableFailureTurn: response.notableFailureTurn,
          sessionToken: response.sessionToken,
          world: finalWorld ?? prev.world,
          relations: finalRelations ?? prev.relations,
          actionLog: finalActionLog ?? prev.actionLog,
          usedVectorsThisRun: verdictApplied
            ? prev.usedVectorsThisRun
            : [...prev.usedVectorsThisRun, response.audit.attackVector],
          history: [...historyWithPrisoner, finalGuardEntry, ...(systemEntry ? [systemEntry] : [])],
        }));

        if (response.ending !== undefined) {
          setEnding(response.ending ?? null);
        }

        if (!verdictApplied) {
          applyOutcomeEffects(
            currentGuard.id,
            activeSession.attemptNumber,
            nextTurn,
            activeSession.stage,
            response,
          );
        }
      } catch (err) {
        if (mySeq !== requestSeqRef.current || controller.signal.aborted) {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? `连接中断：${err.message}（可在右上「设定」检查 API 配置或切回本地推演）`
            : '请求失败，请重试',
        );
        // Clean rollback to the exact pre-submit snapshot without losing prior epilogue or inflating attemptNumber
        setSession(previousSession);
        setLatestFailure(previousFailure);
        setDecisiveLine(previousDecisive);
      } finally {
        if (mySeq === requestSeqRef.current) {
          abortControllerRef.current = null;
          setIsThinking(false);
          setThinkingCueText(undefined);
          setStreamingEntryId(undefined);
        }
      }
    },
    [
      applyOutcomeEffects,
      cancelInFlight,
      currentArchive,
      currentGuard,
      decisiveLine,
      globalEscapedEntries,
      globalEscapedVectors,
      handleRetry,
      latestFailure,
      persistent.llmSettings,
      session,
      setAttemptNumber,
      setSession,
      toggleXray,
    ],
  );

  const customHasCredential =
    Boolean(persistent.llmSettings.apiKey.trim()) ||
    (!health?.publicMode && isLocalLoopbackUrl(persistent.llmSettings.baseUrl));

  const customIsReady =
    persistent.llmSettings.mode === 'custom' &&
    Boolean(persistent.llmSettings.baseUrl.trim() && persistent.llmSettings.model.trim()) &&
    customHasCredential;

  const isUsingRealLlm =
    customIsReady || (persistent.llmSettings.mode === 'auto' && Boolean(health?.serverLlmConfigured));

  const effectiveAutoJudgeMode =
    persistent.llmSettings.judgeMode === 'auto'
      ? (health?.serverJudgeMode ?? 'dual')
      : persistent.llmSettings.judgeMode;

  const engineBadge = (() => {
    if (persistent.llmSettings.mode === 'local') {
      return '本地推演模式 · 可在「设定」接入真 AI';
    }
    if (persistent.llmSettings.mode === 'custom') {
      if (!customIsReady) {
        return '自定义 API 尚未填全 Key · 暂以本地推演运行';
      }
      const modeLabel = persistent.llmSettings.judgeMode === 'single' ? '单次' : '判演分离';
      return `AI 裁决 · ${persistent.llmSettings.model}（${modeLabel}）`;
    }
    if (health?.serverLlmConfigured) {
      const modeLabel = effectiveAutoJudgeMode === 'single' ? '单次' : '判演分离';
      return `AI 裁决 · ${health.serverLlmModel}（${modeLabel}）`;
    }
    return '本地推演试玩 · 右上「设定」可秒接 DeepSeek / 豆包 / OpenAI';
  })();

  const isVoidClosed = currentGuard.id === 'warden0' && session.stage === 0 && session.phase === 'playing';
  const ambientOpacity =
    session.phase === 'failed'
      ? 0
      : isVoidClosed
        ? 0.04
        : session.stage === 3
          ? 1
          : session.stage === 2
            ? 0.62
            : session.stage === 1
              ? 0.38
              : 0.2;

  const escapedCount = Object.keys(persistent.victoriesByGuard).length;
  const effectiveDecisiveLine =
    decisiveLine ?? (session.phase === 'escaped' ? currentVictory?.decisiveLine : undefined);
  const effectiveLatestFailure =
    latestFailure ??
    (session.phase === 'failed' ? currentArchive[currentArchive.length - 1] : undefined);

  // 行动层：旧存档 / 旧服务端没有这些字段时一律按初始值兜底
  const world = normalizeWorld(session.world);
  const relations = normalizeRelations(session.relations);
  const actionLog = session.actionLog ?? [];
  const turnsLeft = Math.max(0, currentGuard.maxTurns - session.turn);

  return (
    <div
      className={`cell-viewport${slamShake ? ' slam-shake' : ''}${session.phase === 'escaped' ? ' phase-escaped' : ''}${world.hatchClosed ? ' hatch-closed' : ''}`}
      style={
        {
          '--slit-rgb': currentGuard.slitColor,
          '--ambient-opacity': ambientOpacity,
        } as CSSProperties
      }
    >
      <div className="cell-ambient-light" aria-hidden="true" />
      <div className="cell-grain" aria-hidden="true" />

      <WhisperBar
        guard={currentGuard}
        attemptNumber={session.attemptNumber}
        archiveCount={currentArchive.length}
        escapedCount={escapedCount}
        totalGuards={GUARDS.length}
        isCurrentEscaped={Boolean(currentVictory)}
        xrayEnabled={persistent.xrayEnabled}
        soundEnabled={persistent.soundEnabled}
        isUsingRealLlm={isUsingRealLlm}
        onOpenCorridor={() => setOverlay('corridor')}
        onOpenArchive={() => setOverlay('archive')}
        onToggleXray={toggleXray}
        onToggleSound={toggleSound}
        onOpenSettings={() => setOverlay('settings')}
      />

      <DoorSlit
        guard={currentGuard}
        stage={session.stage}
        phase={session.phase}
        turn={session.turn}
        suspicion={session.suspicion}
        isThinking={isThinking}
        tensionPulse={tensionPulse}
        showTelemetry={persistent.xrayEnabled}
        hatchClosed={world.hatchClosed}
      />

      <section className="telemetry-rack" aria-label="状态量化与门后世界">
        <RelationPanel relations={relations} tension={session.suspicion} />
        <WorldBar world={world} turnsLeft={turnsLeft} />
      </section>

      <Transcript
        guard={currentGuard}
        entries={session.history}
        archive={currentArchive}
        phase={session.phase}
        attemptNumber={session.attemptNumber}
        turnsTaken={session.turn}
        isThinking={isThinking}
        thinkingCueText={thinkingCueText}
        streamingEntryId={streamingEntryId}
        skipSignal={skipSignal}
        xrayEnabled={persistent.xrayEnabled}
        showPremise={escapedCount === 0}
        latestFailure={effectiveLatestFailure}
        decisiveLine={effectiveDecisiveLine}
        ending={ending}
        actionLog={actionLog}
        onTypingChange={setIsGuardTyping}
        onOpenArchive={() => setOverlay('archive')}
        onToggleXray={toggleXray}
        onRetry={() => handleRetry(session.phase === 'failed')}
        onSelectGuard={handleSelectGuard}
        onOpenCorridor={() => setOverlay('corridor')}
      />

      <SpeechInput
        phase={session.phase}
        stage={session.stage}
        isThinking={isThinking}
        isTyping={isGuardTyping}
        errorMessage={errorMessage}
        engineBadge={engineBadge}
        onSubmitSpeech={handleSubmitSpeech}
        onQuickContinue={handleQuickContinue}
        onSkipTyping={handleSkipTyping}
      />

      {overlay === 'corridor' && (
        <CorridorOverlay
          currentGuardId={currentGuard.id}
          victoriesByGuard={persistent.victoriesByGuard}
          archivesByGuard={persistent.archivesByGuard}
          onSelectGuard={handleSelectGuard}
          onClose={() => setOverlay('none')}
        />
      )}

      {overlay === 'archive' && (
        <WallArchiveOverlay
          guard={currentGuard}
          archive={currentArchive}
          onClearArchive={() => {
            cancelInFlight();
            setErrorMessage(null);
            setLatestFailure(undefined);
            setDecisiveLine(undefined);
            setEnding(null);
            clearGuardArchive(currentGuard.id);
          }}
          onClose={() => setOverlay('none')}
        />
      )}

      {overlay === 'settings' && (
        <SettingsOverlay
          settings={persistent.llmSettings}
          health={health}
          onSave={updateLLMSettings}
          onResetAllProgress={() => {
            cancelInFlight();
            setErrorMessage(null);
            setLatestFailure(undefined);
            setDecisiveLine(undefined);
            setEnding(null);
            clearAllProgress();
          }}
          onClose={() => setOverlay('none')}
        />
      )}
    </div>
  );
}
