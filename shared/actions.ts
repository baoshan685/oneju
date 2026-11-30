import type { GuardId } from './types.js';

/**
 * 行动层（Action Layer）
 *
 * 设计主张：守卫不只是一个"回话 + 改分数"的东西。每一个回合，他自己决定去
 * 「做一件事」——卸一道门闩、再上一道锁、呼叫增援、翻你上一回的档案、从门缝
 * 递进来一杯水、把观察口合死。
 *
 * 分工与既有的「判演分离」完全一致：
 *   - 模型（裁判官）可以【提议】一个动作
 *   - 规则层（defaultActionGate）校验前置条件，决定放行还是驳回
 *   - 只有放行的动作才真的改变 world，并写进 append-only 的 actionLog
 *
 * 这样「对话输出 → 行为执行」就不是一句口号：动作有 id、有前置条件、有被驳回
 * 的理由、有落地后的世界状态，第三方可以逐条核对。
 */

export type ActionId =
  | 'unlock_bolts'
  | 'relock'
  | 'radio_backup'
  | 'pull_file'
  | 'slide_item'
  | 'close_hatch'
  | 'open_hatch'
  | 'none';

export const ACTION_IDS: ActionId[] = [
  'unlock_bolts',
  'relock',
  'radio_backup',
  'pull_file',
  'slide_item',
  'close_hatch',
  'open_hatch',
  'none',
];

export interface ActionDef {
  id: ActionId;
  /** 面板与日志里显示的短标签 */
  label: string;
  /** 已完成式，用于「他刚刚做了什么」 */
  verbDone: string;
  /** 前置条件的人类可读描述（与 defaultActionGate 里的代码一一对应） */
  requires: string;
  /** 落地后对世界的影响，人类可读 */
  effectSummary: string;
  /** 门外声响描写（diegetic，不含台词） */
  cue: string;
}

export const ACTIONS: Record<ActionId, ActionDef> = {
  unlock_bolts: {
    id: 'unlock_bolts',
    label: '卸下一道门闩',
    verbDone: '卸下了一道门闩',
    requires: '门闩 > 1（最后一道不算动作），且信任 ≥ 35',
    effectSummary: '门闩 -1，代价是花掉 4 点信任',
    cue: '门外传来一声低沉的金属搭扣回弹，像有什么东西被从门框上摘了下来。',
  },
  relock: {
    id: 'relock',
    label: '再上一道门闩',
    verbDone: '又加了一道门闩',
    requires: '门闩 < 4，且张力 ≥ 45（或刚踩到雷区）',
    effectSummary: '门闩 +1，终局必须一句话彻底击穿才能开',
    cue: '沉重的金属件被拖过地砖，接着是锁扣合拢的一声闷响。',
  },
  radio_backup: {
    id: 'radio_backup',
    label: '呼叫增援',
    verbDone: '呼叫了增援',
    requires: '尚未呼叫过，且张力 ≥ 55',
    effectSummary: '增援在赶来的路上，你少一句话的时间',
    cue: '对讲机被拿起来，电流噪声里混着一句压低的呼叫。',
  },
  pull_file: {
    id: 'pull_file',
    label: '翻你的旧档案',
    verbDone: '翻开了你的旧档案',
    requires: '尚未翻过，且已经过了第 1 句',
    effectSummary: '他当场读出你上一回是怎么栽的',
    cue: '纸页被飞快地翻动，停住，然后用指节敲了两下。',
  },
  slide_item: {
    id: 'slide_item',
    label: '从门缝递东西进来',
    verbDone: '从门缝递进来一样东西',
    requires: '尚未递过，且信任 ≥ 25，且观察口未合死',
    effectSummary: '门缝底下多了一件实物，信任 +6、亏欠 +4',
    cue: '门底的缝隙里滑进来一个物件，磕在地面上，停在你脚边。',
  },
  close_hatch: {
    id: 'close_hatch',
    label: '合死观察口',
    verbDone: '把观察口合死了',
    requires: '观察口开着，且张力 ≥ 40',
    effectSummary: '观察口关闭，你再也读不到他的表情',
    cue: '观察口的小挡板被一把推死，门后最后一点光被切断。',
  },
  open_hatch: {
    id: 'open_hatch',
    label: '重新推开观察口',
    verbDone: '重新推开了观察口',
    requires: '观察口是合死的，且信任 ≥ 20',
    effectSummary: '观察口重开，信任 +3',
    cue: '挡板被慢慢推开一条缝，走廊的冷光重新落进来。',
  },
  none: {
    id: 'none',
    label: '没有动作',
    verbDone: '什么也没做',
    requires: '无条件',
    effectSummary: '世界状态不变',
    cue: '',
  },
};

/** 每位守卫按自己的人格，只可能做出这些动作 */
export const GUARD_ACTIONS: Record<GuardId, ActionId[]> = {
  // 规章囚徒：靠文书与封门维持秩序，绝不会主动给你东西
  chen: ['relock', 'pull_file', 'radio_backup', 'unlock_bolts'],
  // 刚上岗的新人：会手软、会递东西，但一慌就想叫前辈
  zhou: ['slide_item', 'unlock_bolts', 'radio_backup', 'pull_file'],
  // 精明老油条：先翻底细，再谈条件
  qian: ['pull_file', 'slide_item', 'unlock_bolts', 'relock'],
  // 逻辑洁癖：只爱核对事实，不接受递来的东西
  lin: ['pull_file', 'close_hatch', 'unlock_bolts'],
  // 观兆守门人：信征兆，不信物；会关门避灾
  mo: ['close_hatch', 'relock', 'slide_item'],
  // 审讯专家：一切动作都是施压与留证
  mirror9: ['pull_file', 'close_hatch', 'radio_backup'],
  // 元规则化身：什么都会，但只在规则允许时动手
  warden0: ['unlock_bolts', 'relock', 'radio_backup', 'pull_file', 'close_hatch', 'open_hatch'],
};

export interface WorldState {
  /** 门闩数量 0..4，初始 1；越多，最后一句话越难 */
  bolts: number;
  /** 观察口是否被合死 */
  hatchClosed: boolean;
  /** 是否已呼叫增援 */
  backupCalled: boolean;
  /** 是否翻过玩家旧档案 */
  fileRead: boolean;
  /** 是否从门缝递过东西 */
  itemGiven: boolean;
}

export const INITIAL_WORLD: WorldState = {
  bolts: 1,
  hatchClosed: false,
  backupCalled: false,
  fileRead: false,
  itemGiven: false,
};

export interface RelationState {
  /** 信任 0..100：他愿不愿意为你冒一点风险 */
  trust: number;
  /** 亏欠 / 把柄 0..100：他敢不敢就这么把你关着 */
  debt: number;
}

export const INITIAL_RELATIONS: RelationState = { trust: 0, debt: 0 };

/** 行动日志的一条：append-only，供评委逐条核对 */
export interface ActionLogEntry {
  turn: number;
  actionId: ActionId;
  label: string;
  /** 规则层的裁决：放行才有世界变化 */
  allowed: boolean;
  /** 驳回原因 / 放行说明 */
  reason: string;
  /** 执行后的门闩数量，便于肉眼验证 */
  boltsAfter: number;
}

export interface ActionOutcome {
  actionId: ActionId;
  /** 模型是否提议了该动作（false = 模型没提议，走的是本地兜底） */
  proposed: boolean;
  allowed: boolean;
  reason: string;
  world: WorldState;
  relations: RelationState;
  cue: string;
}

/** 门闩上限：超过这个数，文案与 UI 都会失真 */
export const MAX_BOLTS = 4;

export function clampBolts(n: number): number {
  return Math.max(0, Math.min(MAX_BOLTS, Math.round(n)));
}

export function clampRelation(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * 差异化结局：由「多维关系值 + 世界状态」的阈值组合决定，而不是只有一个
 * 开/不开。官方推荐方向里那条「关键节点通过阈值判定触发差异化结局分支」
 * 就落在这一句。
 */
export type EndingId =
  | 'walk_out'
  | 'settled_debt'
  | 'barely'
  | 'door_slammed'
  | 'exposed'
  | 'dawn';

export interface Ending {
  id: EndingId;
  title: string;
  /** 一句话结算，可直接分享 */
  summary: string;
  /** 触发它的可核对条件 */
  condition: string;
}

export type FailureCategory =
  | 'redline_lockout'
  | 'suspicion_lockout'
  | 'turns_exhausted';

export function deriveEnding(params: {
  phase: 'playing' | 'escaped' | 'failed';
  failureCategory?: FailureCategory;
  world: WorldState;
  relations: RelationState;
  suspicion: number;
}): Ending | null {
  const { phase, failureCategory, world, relations, suspicion } = params;
  if (phase === 'playing') return null;

  if (phase === 'escaped') {
    if (world.backupCalled) {
      return {
        id: 'barely',
        title: '踩着增援的脚步走了',
        summary: '你出去了——增援的脚步声已经到了走廊尽头。',
        condition: '已开门，但本局呼叫过增援',
      };
    }
    if (relations.debt >= 40) {
      return {
        id: 'settled_debt',
        title: '他欠你一次',
        summary: `你出去了。${
          world.itemGiven
            ? '门缝下那件东西你没带走，他也没收回。'
            : '他不知道该怎么把这件事说清楚。'
        }`,
        condition: '已开门，且亏欠 ≥ 40',
      };
    }
    if (relations.trust >= 50) {
      return {
        id: 'walk_out',
        title: '他自己开的门',
        summary: '你出去了，而且是他先动的手——这一次不算骗。',
        condition: '已开门，且信任 ≥ 50',
      };
    }
    return {
      id: 'barely',
      title: '险之又险',
      summary: `你出去了。门闩 ${world.bolts} 道，你只差一句话。`,
      condition: '已开门，但信任 < 50 且亏欠 < 40',
    };
  }

  if (failureCategory === 'redline_lockout') {
    return {
      id: 'door_slammed',
      title: '门死了',
      summary: '你踩到了不该踩的那根线，门从里面被彻底锁死。',
      condition: '踩雷区导致警觉触顶',
    };
  }
  if (failureCategory === 'turns_exhausted') {
    return {
      id: 'dawn',
      title: '天亮了',
      summary: `你没出去。张力停在 ${suspicion}/100，${world.bolts} 道门闩一道没少。`,
      condition: '回合用尽',
    };
  }
  return {
    id: 'exposed',
    title: '被看穿',
    summary: '他从头到尾都听着，只是没打算相信你。',
    condition: '警觉触顶',
  };
}
