import { useEffect, useRef, useState } from 'react';
import type { ActionLogEntry, Ending } from '../../shared/actions';
import type {
  DialogueEntry,
  FailureArchiveEntry,
  GamePhase,
  GuardId,
  GuardProfile,
  TurnAudit,
} from '../../shared/types';
import { JudgeXRayPanel } from './JudgeXRayPanel';
import { TypewriterText } from './TypewriterText';
import { VerdictEpilogue } from './VerdictEpilogue';

interface TranscriptProps {
  guard: GuardProfile;
  entries: DialogueEntry[];
  archive: FailureArchiveEntry[];
  phase: GamePhase;
  attemptNumber: number;
  turnsTaken: number;
  isThinking: boolean;
  thinkingCueText?: string;
  streamingEntryId?: string;
  skipSignal: number;
  xrayEnabled: boolean;
  showPremise: boolean;
  latestFailure?: FailureArchiveEntry;
  decisiveLine?: string;
  /** 差异化结局（标题 / 一句话 / 触发条件） */
  ending?: Ending | null;
  /** append-only 行动日志，供剖面面板逐条核对 */
  actionLog?: ActionLogEntry[];
  onTypingChange?: (isTyping: boolean) => void;
  onOpenArchive: () => void;
  onToggleXray: () => void;
  onRetry: () => void;
  onSelectGuard: (guardId: GuardId) => void;
  onOpenCorridor: () => void;
}

export function Transcript({
  guard,
  entries,
  archive,
  phase,
  attemptNumber,
  turnsTaken,
  isThinking,
  thinkingCueText,
  streamingEntryId,
  skipSignal,
  xrayEnabled,
  showPremise,
  latestFailure,
  decisiveLine,
  ending,
  actionLog,
  onTypingChange,
  onOpenArchive,
  onToggleXray,
  onRetry,
  onSelectGuard,
  onOpenCorridor,
}: TranscriptProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastEntryId = entries[entries.length - 1]?.id;
  const [completedEntryId, setCompletedEntryId] = useState<string | undefined>(undefined);

  const scrollToBottom = () => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  };

  useEffect(() => {
    scrollToBottom();
  }, [entries.length, isThinking, phase, xrayEnabled, completedEntryId, streamingEntryId]);

  const lastGuardAudit: TurnAudit | undefined = [...entries]
    .reverse()
    .find((e) => e.role === 'guard' && e.audit)?.audit;

  const lastAuditedEntryId = [...entries]
    .reverse()
    .find((e) => e.role === 'guard' && e.audit)?.id;

  const lastArchived = archive[archive.length - 1];
  const latestEntry = entries[entries.length - 1];
  const isStreamingLatest = Boolean(streamingEntryId && latestEntry?.id === streamingEntryId);
  const isFinalLineFinished =
    !latestEntry ||
    latestEntry.role !== 'guard' ||
    (!isStreamingLatest && completedEntryId === latestEntry.id);

  useEffect(() => {
    const typingNow =
      Boolean(latestEntry && latestEntry.role === 'guard') &&
      !isStreamingLatest &&
      completedEntryId !== latestEntry?.id;
    onTypingChange?.(typingNow);
  }, [completedEntryId, isStreamingLatest, latestEntry, onTypingChange]);

  const showPremiseWhisper =
    showPremise && turnsTaken === 0 && archive.length === 0 && attemptNumber === 1;
  const isOpeningFocus = turnsTaken === 0 && entries.length <= 1;

  // Only show waiting cue when thinking AND we haven't started streaming the reply yet
  const showWaitingCue = isThinking && !isStreamingLatest;

  return (
    <main className="reading-stage" ref={containerRef} aria-live="polite">
      <div className={`transcript-flow${isOpeningFocus ? ' opening-focus' : ''}`}>
        {showPremiseWhisper && (
          <div className="premise-epigraph">
            <h1 className="premise-title">一句话越狱</h1>
            <span className="premise-desc">
              你被反锁在屋里。没有按键，没有道具——隔着门缝，用语言说服守卫为你开门。
            </span>
          </div>
        )}

        {archive.length > 0 && (
          <div
            className="wall-scratch-banner"
            onClick={onOpenArchive}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenArchive();
              }
            }}
          >
            墙上刻痕（{archive.length}）：{guard.name}记住了你上次失效的【{lastArchived.tacticUsed}
            】——别再复用同一套说辞。
          </div>
        )}

        {entries.map((entry, idx) => {
          const isLatest = entry.id === lastEntryId;
          const isStreamingThis = Boolean(streamingEntryId && entry.id === streamingEntryId);
          const isPast = idx < entries.length - 2;

          if (entry.role === 'prisoner') {
            return (
              <article
                key={entry.id}
                className={`entry-block entry-prisoner${isPast ? ' past' : ''}`}
              >
                <p className="entry-prisoner-text">
                  <span className="prisoner-dash" aria-hidden="true">
                    —
                  </span>
                  {entry.text}
                </p>
              </article>
            );
          }

          if (entry.role === 'system') {
            return (
              <article key={entry.id} className="entry-block">
                <p className="entry-system-text">{entry.text}</p>
              </article>
            );
          }

          return (
            <article key={entry.id} className={`entry-block${isPast ? ' past' : ''}`}>
              {entry.cue && <p className="entry-guard-cue">{entry.cue}</p>}
              <p className="entry-guard-text">
                <TypewriterText
                  text={entry.text}
                  cadenceMs={guard.typewriterCadenceMs}
                  voiceTone={guard.voiceTone}
                  instant={!isLatest}
                  streaming={isStreamingThis}
                  skipSignal={isLatest ? skipSignal : 0}
                  onProgress={scrollToBottom}
                  onComplete={() => {
                    setCompletedEntryId(entry.id);
                    scrollToBottom();
                  }}
                />
              </p>
              {xrayEnabled && entry.audit && (isFinalLineFinished || !isLatest) && (
                <JudgeXRayPanel
                  audit={entry.audit}
                  actionLog={actionLog}
                  showActionLog={entry.id === lastAuditedEntryId}
                />
              )}
            </article>
          );
        })}

        {showWaitingCue && (
          <article className="entry-block">
            <p className="entry-guard-cue thinking-cue">{thinkingCueText || guard.thinkingCue}</p>
          </article>
        )}

        {phase !== 'playing' && isFinalLineFinished && (
          <VerdictEpilogue
            guard={guard}
            phase={phase}
            attemptNumber={attemptNumber}
            turnsTaken={turnsTaken}
            lastAudit={lastGuardAudit}
            latestFailure={latestFailure}
            decisiveLine={decisiveLine}
            ending={ending}
            xrayEnabled={xrayEnabled}
            onToggleXray={onToggleXray}
            onRetry={onRetry}
            onSelectGuard={onSelectGuard}
            onOpenCorridor={onOpenCorridor}
          />
        )}
      </div>
    </main>
  );
}
