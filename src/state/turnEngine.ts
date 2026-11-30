import type { DialogueEntry, TurnAudit } from '../../shared/types';

export const ENGINE_LABELS: Record<TurnAudit['engine'], string> = {
  'llm-dual': '判演分离双阶段',
  'llm-single': '单次结构化裁决',
  'local-sim': '本地推演引擎',
};

export function findLastTurnAudit(history: readonly DialogueEntry[], turn: number) {
  if (turn === 0) return undefined;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (entry.turn === turn && entry.role === 'guard' && entry.audit) return entry.audit;
  }
  return undefined;
}

export function describeTurnEngine(audit: TurnAudit): string {
  if (audit.engine === 'local-sim') return '本地推演（离线，非 AI）';
  if (audit.engine !== 'llm-dual' && audit.engine !== 'llm-single') return '引擎未记录';
  const judge = audit.engine === 'llm-single' ? '单次' : '判演分离';
  const actor = audit.actorSource === 'local-fallback' || audit.actorSource === 'local-script'
    ? ' · 本地叙述'
    : '';
  return `AI 裁决${actor} · ${judge}${audit.model ? ` · ${audit.model}` : ''}`;
}

export function describeEngineStatus(
  audit: TurnAudit | undefined,
  pending: boolean,
  config: string,
): string {
  if (pending) return '本轮裁决中…';
  return audit ? `本轮：${describeTurnEngine(audit)}` : `当前配置：${config}`;
}
