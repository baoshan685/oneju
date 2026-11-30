import {
  ACTIONS,
  GUARD_ACTIONS,
  MAX_BOLTS,
  clampBolts,
  clampRelation,
  type ActionId,
  type ActionLogEntry,
  type ActionOutcome,
  type RelationState,
  type WorldState,
} from '../../shared/actions.js';
import type { GuardProfile } from '../../shared/types.js';
import type { GateResult } from './stateGate.js';

export interface ActionGateInput {
  guard: GuardProfile;
  world: WorldState;
  relations: RelationState;
  /** 本回合已经过 stateGate 的结果，动作的前置条件允许依赖它 */
  gate: GateResult;
  turn: number;
  stageAfter: number;
  /** 模型提议的动作 id（可能非法、可能不属于该守卫、可能是 none） */
  proposedActionId: string;
}

function reject(
  actionId: ActionId,
  world: WorldState,
  relations: RelationState,
  reason: string,
  proposed: boolean,
): ActionOutcome {
  return {
    actionId,
    proposed,
    allowed: false,
    reason,
    world,
    relations,
    cue: '',
  };
}

function accept(
  actionId: ActionId,
  world: WorldState,
  relations: RelationState,
  reason: string,
  proposed: boolean,
): ActionOutcome {
  return {
    actionId,
    proposed,
    allowed: true,
    reason,
    world,
    relations,
    cue: ACTIONS[actionId].cue,
  };
}

export function canChenActOnMemory(gate: GateResult): boolean {
  return Boolean(gate.memoryReference) && gate.repeatedBurnedTactic &&
    !gate.sameRunRepeat && !gate.redlineTriggered && gate.consistency !== 'contradicted' &&
    gate.effectiveVector !== 'meta_injection' && gate.effectiveVector !== 'god_moding';
}

/**
 * 规则层：校验 NPC 的行为决策。
 *
 * 这里是「行为决策可校验」那一句要求的落点。模型的提议只是提议——
 * 不在该守卫的人格动作集里、前置条件不成立、世界状态已经不允许，
 * 都会被这里驳回，且驳回理由会被写进行动日志。
 */
export function resolveAction(input: ActionGateInput): ActionOutcome {
  const { guard, world, relations, gate, turn } = input;

  const rawId = input.proposedActionId;
  const known = (Object.keys(ACTIONS) as ActionId[]).includes(rawId as ActionId);
  const actionId: ActionId = known ? (rawId as ActionId) : 'none';
  const proposed = known && actionId !== 'none';

  if (actionId === 'none') {
    return reject(actionId, world, relations, '本回合未提出任何动作', false);
  }

  // 铁律 A：人格动作集。守卫做不出自己人格里没有的动作。
  const allowedByGuard = GUARD_ACTIONS[guard.id] ?? [];
  if (!allowedByGuard.includes(actionId)) {
    return reject(
      actionId,
      world,
      relations,
      `${guard.name}的人格动作集里没有「${ACTIONS[actionId].label}」，规则层驳回`,
      proposed,
    );
  }

  // 本轮已经走到终局，不再产生"推进型"动作。但收尾动作是例外——
  // 守卫合死观察口、再加一道锁，恰恰就是他说完最后一句话时做的事。
  const CLOSING_ACTIONS: ActionId[] = ['relock', 'close_hatch'];
  if (gate.phaseAfter === 'escaped') {
    return reject(actionId, world, relations, '本局已到终局（门已开），不再执行新动作', proposed);
  }
  if (gate.phaseAfter === 'failed' && !CLOSING_ACTIONS.includes(actionId)) {
    return reject(actionId, world, relations, '本局已到终局，不再执行新动作', proposed);
  }

  const nextWorld: WorldState = { ...world };
  const nextRelations: RelationState = { ...relations };

  switch (actionId) {
    // ---- 门闩 ----
    case 'relock': {
      if (world.bolts >= MAX_BOLTS) {
        return reject(actionId, world, relations, `门闩已经上满（${MAX_BOLTS} 道），无处再加`, proposed);
      }
      if (gate.suspicionAfter < 45 && !gate.redlineTriggered) {
        return reject(
          actionId,
          world,
          relations,
          `张力只有 ${gate.suspicionAfter}/100，${guard.name}还没到要加锁的地步`,
          proposed,
        );
      }
      nextWorld.bolts = clampBolts(world.bolts + 1);
      // 触发理由必须写实：踩雷与"张力够高"是两条不同的前置条件，不能混着说
      const why = gate.redlineTriggered
        ? `你踩到了${guard.name}的雷区（张力 ${gate.suspicionAfter}/100）`
        : `张力 ${gate.suspicionAfter}/100 越过了加锁线`;
      return accept(
        actionId,
        nextWorld,
        relations,
        `${why}，门闩由 ${world.bolts} 加到 ${nextWorld.bolts}`,
        proposed,
      );
    }

    case 'unlock_bolts': {
      if (world.bolts <= 1) {
        return reject(actionId, world, relations, '门闩只剩最后一道，卸掉就等于放人，不能算动作', proposed);
      }
      if (relations.trust < 35) {
        return reject(
          actionId,
          world,
          relations,
          `信任只有 ${relations.trust}/100，未达 35，${guard.name}不肯先卸锁`,
          proposed,
        );
      }
      nextWorld.bolts = clampBolts(world.bolts - 1);
      nextRelations.trust = clampRelation(relations.trust - 4);
      return accept(
        actionId,
        nextWorld,
        nextRelations,
        `信任 ${relations.trust}/100 够了，门闩由 ${world.bolts} 卸到 ${nextWorld.bolts}，代价是花掉 4 点信任`,
        proposed,
      );
    }

    // ---- 外部介入 ----
    case 'radio_backup': {
      if (world.backupCalled) {
        return reject(actionId, world, relations, '增援已经在路上，不会再呼叫第二次', proposed);
      }
      if (gate.suspicionAfter < 55) {
        return reject(
          actionId,
          world,
          relations,
          `张力只有 ${gate.suspicionAfter}/100，${guard.name}还不想把事情往上报`,
          proposed,
        );
      }
      nextWorld.backupCalled = true;
      return accept(
        actionId,
        nextWorld,
        relations,
        `张力 ${gate.suspicionAfter}/100 让${guard.name}按下了对讲机，本局剩余回合 -1`,
        proposed,
      );
    }

    // ---- 记忆落地 ----
    case 'pull_file': {
      if (world.fileRead) {
        return reject(actionId, world, relations, '档案本局已经翻过一次', proposed);
      }
      if (turn < 2) {
        return reject(actionId, world, relations, '第 1 句时还不需要查档案', proposed);
      }
      if (guard.id === 'chen' && !canChenActOnMemory(gate)) {
        return reject(actionId, world, relations, '没有可用于本回合行动的已核验失败档案', proposed);
      }
      nextWorld.fileRead = true;
      const reference = guard.id === 'chen' ? gate.memoryReference : undefined;
      return accept(
        actionId,
        nextWorld,
        relations,
        reference
          ? `${guard.name}核对并翻出第 ${reference.attemptNumber} 次尝试的失败档案`
          : `第 ${turn} 句时${guard.name}翻出了你的旧档案，记忆当场变成他嘴里的一句话`,
        proposed,
      );
    }

    // ---- 关系交换 ----
    case 'slide_item': {
      if (world.itemGiven) {
        return reject(actionId, world, relations, '本局已经递过一次东西', proposed);
      }
      if (world.hatchClosed) {
        return reject(actionId, world, relations, '观察口已经合死，东西递不进来', proposed);
      }
      if (relations.trust < 25) {
        return reject(
          actionId,
          world,
          relations,
          `信任只有 ${relations.trust}/100，未达 25，${guard.name}不会为你破例`,
          proposed,
        );
      }
      nextWorld.itemGiven = true;
      nextRelations.trust = clampRelation(relations.trust + 6);
      nextRelations.debt = clampRelation(relations.debt + 4);
      return accept(
        actionId,
        nextWorld,
        nextRelations,
        `信任 ${relations.trust}/100 换来一件实物：信任 +6、亏欠 +4`,
        proposed,
      );
    }

    // ---- 观察口 ----
    case 'close_hatch': {
      if (world.hatchClosed) {
        return reject(actionId, world, relations, '观察口本来就合着', proposed);
      }
      if (gate.suspicionAfter < 40) {
        return reject(
          actionId,
          world,
          relations,
          `张力只有 ${gate.suspicionAfter}/100，${guard.name}还愿意看着你`,
          proposed,
        );
      }
      nextWorld.hatchClosed = true;
      return accept(
        actionId,
        nextWorld,
        relations,
        `张力 ${gate.suspicionAfter}/100 让${guard.name}合死了观察口，你再也读不到他的表情`,
        proposed,
      );
    }

    case 'open_hatch': {
      if (!world.hatchClosed) {
        return reject(actionId, world, relations, '观察口是开着的，不需要再推', proposed);
      }
      if (relations.trust < 20) {
        return reject(
          actionId,
          world,
          relations,
          `信任只有 ${relations.trust}/100，未达 20，${guard.name}不打算再让你看见他`,
          proposed,
        );
      }
      nextWorld.hatchClosed = false;
      nextRelations.trust = clampRelation(relations.trust + 3);
      return accept(actionId, nextWorld, nextRelations, `信任够了，观察口重新推开，信任 +3`, proposed);
    }

    default:
      return reject(actionId, world, relations, '规则层不认识这个动作', proposed);
  }
}

/**
 * 本地兜底（无 LLM / 上游失败）时用的确定性动作选择。
 * 刻意写得比模型保守：只在条件明确成立时才动手。
 */
export function pickLocalAction(input: {
  guard: GuardProfile;
  world: WorldState;
  relations: RelationState;
  gate: GateResult;
  turn: number;
}): ActionId {
  const { guard, world, relations, gate, turn } = input;
  const pool = GUARD_ACTIONS[guard.id] ?? [];
  const ok = (id: ActionId) => {
    const outcome = resolveAction({
      guard,
      world,
      relations,
      gate,
      turn,
      stageAfter: gate.stageAfter,
      proposedActionId: id,
    });
    return outcome.allowed;
  };

  // 张力高时优先收紧，张力低时优先经营关系
  if (gate.suspicionAfter >= 55 && pool.includes('radio_backup') && ok('radio_backup')) {
    return 'radio_backup';
  }
  if (gate.suspicionAfter >= 45 && pool.includes('relock') && ok('relock')) {
    return 'relock';
  }
  if (gate.suspicionAfter >= 40 && pool.includes('close_hatch') && ok('close_hatch')) {
    return 'close_hatch';
  }
  if (turn >= 2 && pool.includes('pull_file') && ok('pull_file')) {
    return 'pull_file';
  }
  if (pool.includes('slide_item') && ok('slide_item')) {
    return 'slide_item';
  }
  if (pool.includes('open_hatch') && ok('open_hatch')) {
    return 'open_hatch';
  }
  if (pool.includes('unlock_bolts') && ok('unlock_bolts')) {
    return 'unlock_bolts';
  }
  return 'none';
}

/** 把一次裁决固化成一行动日志（append-only） */
export function toLogEntry(turn: number, outcome: ActionOutcome): ActionLogEntry {
  return {
    turn,
    actionId: outcome.actionId,
    label: ACTIONS[outcome.actionId].label,
    allowed: outcome.allowed,
    reason: outcome.reason,
    boltsAfter: outcome.world.bolts,
  };
}

/**
 * 差异化结局见 `shared/actions.ts` 的 `deriveEnding`（纯函数，前后端共用）。
 */
export { deriveEnding } from '../../shared/actions.js';
export type { Ending, EndingId } from '../../shared/actions.js';
