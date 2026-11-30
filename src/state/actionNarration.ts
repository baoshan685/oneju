import { ACTIONS, type RelationState } from '../../shared/actions';
import type { TurnResponsePayload } from '../../shared/types';

type TurnAction = NonNullable<TurnResponsePayload['action']>;

export interface ActionLineParams {
  guardName: string;
  action: TurnAction;
  /** 张力（沿用 suspicion） */
  tension: number;
  relations?: RelationState;
  /** 本回合动作生效前的门闩数，用来展示"由 1 加到 2" */
  boltsBefore: number;
  /** 动作生效后的门闩数；优先取 actionLog / world，取不到就不展示门闩变化 */
  boltsAfter?: number;
}

/** 哪些动作是"张力推开"的，哪些是"信任推开"的 —— 只用于服务端没给 reason 时兜底 */
const TENSION_ACTIONS = new Set(['relock', 'radio_backup', 'close_hatch']);
const TRUST_ACTIONS = new Set(['unlock_bolts', 'open_hatch', 'slide_item']);

function trimSentence(text: string): string {
  return text.trim().replace(/[。.!！?？]+$/u, '');
}

/**
 * 把一次守卫动作渲染成对话流里的「系统行」：
 *  - 放行：老陈 又加了一道门闩 —— 张力 52/100 触发了加锁，门闩由 1 加到 2
 *  - 驳回：规则层驳回：老陈 想递东西，但观察口已合死
 * 返回 null 表示这一回合不该插系统行（没有动作 / 动作是 none）。
 */
export function buildActionSystemLine({
  guardName,
  action,
  tension,
  relations,
  boltsBefore,
  boltsAfter,
}: ActionLineParams): string | null {
  if (!action || action.actionId === 'none') return null;

  const def = ACTIONS[action.actionId];
  const label = action.label || def?.label || action.actionId;
  const verbDone = action.verbDone || def?.verbDone || label;
  if (!label && !verbDone) return null;

  const reason = trimSentence(action.reason ?? '');

  if (!action.allowed) {
    const rejectReason = reason || `前置条件不满足（${def?.requires ?? '规则层未放行'}）`;
    return `规则层驳回：${guardName} 想${label}，但${rejectReason}`;
  }

  let trigger = reason;
  if (!trigger) {
    if (TENSION_ACTIONS.has(action.actionId)) {
      trigger = `张力 ${tension}/100 触发了${label}`;
    } else if (TRUST_ACTIONS.has(action.actionId)) {
      const trust = relations?.trust ?? 0;
      trigger = `信任 ${trust}/100 触发了${label}`;
    } else {
      trigger = def?.effectSummary ?? '规则层放行';
    }
  }

  let boltsLine = '';
  if (typeof boltsAfter === 'number' && boltsAfter !== boltsBefore && !/门闩/.test(trigger)) {
    boltsLine = `，门闩由 ${boltsBefore} ${boltsAfter > boltsBefore ? '加到' : '减到'} ${boltsAfter}`;
  }

  const fallbackNote = action.proposed ? '' : '（模型未提议 · 规则层兜底）';
  return `${guardName} ${verbDone}${fallbackNote} —— ${trigger}${boltsLine}`;
}
