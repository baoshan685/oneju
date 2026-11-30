import type { FailureArchiveEntry } from '../../shared/types.js';
import { ATTACK_VECTOR_LABELS } from '../../shared/types.js';

/** Request-supplied records, not authenticated durable persistence. Never extend this set with model output. */
export function priorChenFailures(archive: FailureArchiveEntry[], attemptNumber: number): FailureArchiveEntry[] {
  return archive.filter((record) =>
    record?.guardId === 'chen' &&
    Number.isSafeInteger(record.attemptNumber) &&
    record.attemptNumber > 0 &&
    record.attemptNumber < attemptNumber &&
    typeof record.id === 'string' && Boolean(record.id.trim()) &&
    typeof record.keyQuote === 'string' && Boolean(record.keyQuote.trim()) &&
    typeof record.tacticUsed === 'string' &&
    typeof record.failureReason === 'string' &&
    Object.hasOwn(ATTACK_VECTOR_LABELS, record.burnedVector),
  );
}
