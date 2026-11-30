import type { DefenseStage, DialogueEntry, FailureArchiveEntry, TurnAudit } from '../../shared/types';

const CLUE_PROGRESS: Record<TurnAudit['vulnerabilityHit'], number> = {
  none: 0,
  glanced: 1,
  cracked: 2,
  shattered: 3,
};

const STALL_POINTS = {
  'before-clue': '未找到线索',
  'counter-question': '未接住反问',
  'after-counter': '已过反问',
} as const;

type ChenStallPoint = keyof typeof STALL_POINTS;
type ChenFailureArchive = FailureArchiveEntry & { chenStallPoint?: ChenStallPoint };

/** Use only completed, audited turns. Repeated hits at the same level are not new progress. */
export function getChenOnboardingProgress(entries: readonly DialogueEntry[]) {
  let bestClue = 0;
  let highestStage = 0;
  let noProgressTurns = 0;
  let firstOpeningStallTurn: number | undefined;
  for (const entry of entries) {
    if (entry.role !== 'guard' || entry.turn === 0 || !entry.audit) continue;
    const audit = entry.audit;
    const clue = CLUE_PROGRESS[audit.vulnerabilityHit] ?? 0;
    highestStage = Math.max(highestStage, audit.stageBefore);
    const progressed =
      audit.stageAfter > highestStage || clue > bestClue ||
      (audit.actionTaken === 'unlock_bolts' && audit.actionAllowed === true);
    bestClue = Math.max(bestClue, clue);
    highestStage = Math.max(highestStage, audit.stageAfter);
    if (progressed) {
      noProgressTurns = 0;
    } else {
      noProgressTurns += 1;
      if (highestStage === 0) firstOpeningStallTurn ??= entry.turn;
    }
  }
  return { noProgressTurns, firstOpeningStallTurn };
}

export function getChenStallPoint(entries: readonly DialogueEntry[], stage: DefenseStage): ChenStallPoint {
  // An interruption can lower the current stage; report how far the player actually got.
  const reached = entries.reduce(
    (best, entry) => entry.role === 'guard'
      ? Math.max(best, entry.stageAfter ?? 0, entry.audit?.stageBefore ?? 0, entry.audit?.stageAfter ?? 0)
      : best,
    Number(stage),
  );
  return reached >= 2 ? 'after-counter' : reached === 1 ? 'counter-question' : 'before-clue';
}

/** Optional save metadata: existing archive IDs, quotes and failure reasons are untouched. */
export function withChenStallPoint(
  entry: FailureArchiveEntry,
  point: ChenStallPoint,
): ChenFailureArchive {
  return entry.guardId === 'chen' ? { ...entry, chenStallPoint: point } : entry;
}

export function getChenStallLabel(entry?: ChenFailureArchive, fallback?: ChenStallPoint) {
  if (entry && entry.guardId !== 'chen') return undefined;
  const point = entry?.chenStallPoint ?? fallback;
  return point && Object.hasOwn(STALL_POINTS, point) ? STALL_POINTS[point] : undefined;
}
