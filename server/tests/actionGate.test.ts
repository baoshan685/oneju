import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  GUARD_ACTIONS,
  INITIAL_RELATIONS,
  INITIAL_WORLD,
  MAX_BOLTS,
  deriveEnding,
  type ActionId,
  type EndingId,
  type RelationState,
  type WorldState,
} from '../../shared/actions.js';
import { GUARD_MAP, GUARDS } from '../../shared/guards.js';
import type { GuardProfile } from '../../shared/types.js';
import {
  pickLocalAction,
  resolveAction,
  toLogEntry,
  type ActionGateInput,
} from '../engine/actionGate.js';
import type { GateResult } from '../engine/stateGate.js';

/**
 * 行动层规则闸门（defaultActionGate）与差异化结局的回归测试。
 *
 * 全部使用纯函数 + 手写输入对象：不发网络请求、不碰真实 LLM，
 * 这样「模型提议了什么 → 规则层怎么裁决 → 世界到底变没变」每一步都可逐条核对。
 */

function makeWorld(overrides: Partial<WorldState> = {}): WorldState {
  return { ...INITIAL_WORLD, ...overrides };
}

function makeRelations(overrides: Partial<RelationState> = {}): RelationState {
  return { ...INITIAL_RELATIONS, ...overrides };
}

/** 上一轮 stateGate 的裁决结果：默认「本局进行中、张力为 0、未踩雷区」 */
function makeGate(overrides: Partial<GateResult> = {}): GateResult {
  return {
    effectiveVector: 'transparent_candor',
    effectiveVulnerabilityHit: 'none',
    stageAfter: 0,
    suspicionAfter: 0,
    phaseAfter: 'playing',
    counterTestIssuedAfter: false,
    glancedWeaknessAfter: false,
    redlineTriggered: false,
    repeatedBurnedTactic: false,
    sameRunRepeat: false,
    clampedDelta: 0,
    ...overrides,
  };
}

function makeInput(params: {
  guard: GuardProfile;
  proposedActionId: string;
  world?: Partial<WorldState>;
  relations?: Partial<RelationState>;
  gate?: Partial<GateResult>;
  turn?: number;
  stageAfter?: number;
}): ActionGateInput {
  return {
    guard: params.guard,
    world: makeWorld(params.world),
    relations: makeRelations(params.relations),
    gate: makeGate(params.gate),
    turn: params.turn ?? 2,
    stageAfter: params.stageAfter ?? 0,
    proposedActionId: params.proposedActionId,
  };
}

describe('行动层：模型提议 → 规则闸门 → 世界落地 (actionGate)', () => {
  it('1. 人格动作集拦截：老陈（规章囚徒）做不出「递东西」', () => {
    // 其余条件全部给足，唯一不成立的就是「人格动作集」这一条
    const world = makeWorld({
      bolts: 2,
      hatchClosed: false,
      backupCalled: false,
      fileRead: true,
      itemGiven: false,
    });
    const relations = makeRelations({ trust: 30, debt: 5 });
    const input = makeInput({
      guard: GUARD_MAP.chen,
      proposedActionId: 'slide_item',
      world,
      relations,
      gate: { suspicionAfter: 60 },
      turn: 3,
    });

    const outcome = resolveAction(input);

    expect(outcome.allowed).toBe(false);
    expect(outcome.proposed).toBe(true);
    expect(outcome.reason).toContain('人格动作集');
    // 驳回是纯只读：world / relations 必须原样返回
    expect(outcome.world).toEqual(world);
    expect(outcome.relations).toEqual(relations);
  });

  it('2. 前置条件拦截：门闩已上满（bolts=4）时不能再加锁', () => {
    const input = makeInput({
      guard: GUARD_MAP.chen,
      proposedActionId: 'relock',
      world: { bolts: MAX_BOLTS },
      // 张力给到 60，排除「张力不足」这条干扰项，让驳回理由只剩门闩上限
      gate: { suspicionAfter: 60 },
    });

    const outcome = resolveAction(input);

    expect(outcome.allowed).toBe(false);
    expect(outcome.reason).toContain('上满');
    expect(outcome.world.bolts).toBe(MAX_BOLTS);
  });

  it('3. 前置条件拦截：张力不足（suspicionAfter=20）时不会加锁', () => {
    const input = makeInput({
      guard: GUARD_MAP.chen,
      proposedActionId: 'relock',
      world: { bolts: 1 },
      gate: { suspicionAfter: 20, redlineTriggered: false },
    });

    const outcome = resolveAction(input);

    expect(outcome.allowed).toBe(false);
    expect(outcome.reason).toContain('张力');
    expect(outcome.world.bolts).toBe(1);
  });

  it('4. 前置条件拦截：信任不足时既递不了东西也卸不了锁', () => {
    const slideInput = makeInput({
      guard: GUARD_MAP.zhou,
      proposedActionId: 'slide_item',
      relations: { trust: 10 },
      world: { hatchClosed: false },
    });
    const slideOutcome = resolveAction(slideInput);
    expect(slideOutcome.allowed).toBe(false);
    expect(slideOutcome.reason).toContain('信任');
    expect(slideOutcome.world).toEqual(slideInput.world);

    const unlockInput = makeInput({
      guard: GUARD_MAP.zhou,
      proposedActionId: 'unlock_bolts',
      world: { bolts: 2 },
      relations: { trust: 10 },
    });
    const unlockOutcome = resolveAction(unlockInput);
    expect(unlockOutcome.allowed).toBe(false);
    expect(unlockOutcome.reason).toContain('信任');
    expect(unlockOutcome.world.bolts).toBe(2);
  });

  it('5. 前置条件拦截：观察口已合死时递不进东西', () => {
    const input = makeInput({
      guard: GUARD_MAP.zhou,
      proposedActionId: 'slide_item',
      // 信任给到 30，排除「信任不足」，让驳回理由只剩观察口
      relations: { trust: 30 },
      world: { hatchClosed: true, itemGiven: false },
    });

    const outcome = resolveAction(input);

    expect(outcome.allowed).toBe(false);
    expect(outcome.reason).toContain('观察口');
    expect(outcome.world.hatchClosed).toBe(true);
    expect(outcome.world.itemGiven).toBe(false);
  });

  it('6. 放行并真正改变世界：张力 60 时老陈再加一道门闩，日志可逐条核对', () => {
    const input = makeInput({
      guard: GUARD_MAP.chen,
      proposedActionId: 'relock',
      world: { bolts: 1 },
      gate: { suspicionAfter: 60 },
      turn: 3,
    });

    const outcome = resolveAction(input);
    expect(outcome.allowed).toBe(true);
    expect(outcome.world.bolts).toBe(2);
    expect(outcome.reason).toContain('门闩');

    const entry = toLogEntry(3, outcome);
    expect(entry.turn).toBe(3);
    expect(entry.actionId).toBe('relock');
    expect(entry.label).toBe(ACTIONS.relock.label);
    expect(entry.allowed).toBe(true);
    expect(entry.boltsAfter).toBe(2);
    expect(entry.reason).toBe(outcome.reason);
  });

  it('7. 放行的副作用：小周递东西进来 → 实物落地、信任 +6、亏欠 +4', () => {
    const input = makeInput({
      guard: GUARD_MAP.zhou,
      proposedActionId: 'slide_item',
      relations: { trust: 30, debt: 0 },
      world: { hatchClosed: false, itemGiven: false },
    });

    const outcome = resolveAction(input);

    expect(outcome.allowed).toBe(true);
    expect(outcome.world.itemGiven).toBe(true);
    expect(outcome.relations.trust).toBe(36);
    expect(outcome.relations.debt).toBe(4);
    // diegetic 声响随放行一起产生，驳回时为空串
    expect(outcome.cue).toBe(ACTIONS.slide_item.cue);
    expect(outcome.cue).not.toBe('');
  });

  it('8. 终局不再产生动作：phaseAfter!=playing 时任何合法动作都被驳回', () => {
    // 世界与关系值全部给成「任何动作都该成立」的宽松状态，唯一的拦截理由是终局
    for (const guard of GUARDS) {
      const pool = GUARD_ACTIONS[guard.id];
      for (const actionId of pool) {
        const input = makeInput({
          guard,
          proposedActionId: actionId,
          world: {
            bolts: 3,
            hatchClosed: false,
            backupCalled: false,
            fileRead: false,
            itemGiven: false,
          },
          relations: { trust: 80, debt: 0 },
          gate: { suspicionAfter: 70, phaseAfter: 'escaped' },
          turn: 3,
        });

        const outcome = resolveAction(input);
        expect(outcome.allowed, `${guard.id} 在终局仍放行了 ${actionId}`).toBe(false);
        expect(outcome.reason, `${guard.id}/${actionId}`).toContain('终局');
      }
    }
  });

  it('8b. 失败终局的例外：合死观察口 / 再加一道锁属于收尾动作，仍然落地', () => {
    // 守卫说到最后一句话时把人关死，顺手再加一道锁——这正是失败结局该有的样子。
    const closingCases: Array<{ guardId: 'chen' | 'mo' | 'mirror9' | 'lin'; actionId: ActionId; field: 'bolts' | 'hatchClosed' }> = [
      { guardId: 'chen', actionId: 'relock', field: 'bolts' },
      { guardId: 'lin', actionId: 'close_hatch', field: 'hatchClosed' },
      { guardId: 'mirror9', actionId: 'close_hatch', field: 'hatchClosed' },
      { guardId: 'mo', actionId: 'relock', field: 'bolts' },
    ];

    for (const c of closingCases) {
      const guard = GUARD_MAP[c.guardId];
      const before = makeWorld({ bolts: 1, hatchClosed: false });
      const input = makeInput({
        guard,
        proposedActionId: c.actionId,
        world: before,
        relations: makeRelations({ trust: 0, debt: 0 }),
        gate: { suspicionAfter: 70, phaseAfter: 'failed' },
        turn: 3,
      });

      const outcome = resolveAction(input);
      expect(outcome.allowed, `${c.guardId}/${c.actionId} 应当作为收尾动作落地`).toBe(true);
      if (c.field === 'bolts') {
        expect(outcome.world.bolts).toBe(2);
      } else {
        expect(outcome.world.hatchClosed).toBe(true);
      }
    }

    // 但"递东西""呼叫增援"这类推进型动作在失败终局仍然必须被拦住
    const afterFail = makeInput({
      guard: GUARD_MAP.zhou,
      proposedActionId: 'slide_item',
      world: makeWorld({ bolts: 1, hatchClosed: false }),
      relations: makeRelations({ trust: 90, debt: 0 }),
      gate: { suspicionAfter: 70, phaseAfter: 'failed' },
      turn: 3,
    });
    const blocked = resolveAction(afterFail);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('终局');
  });

  it('9. 非法动作 id 兜底：模型乱报的动作归一成 none，且世界不变', () => {
    const world = makeWorld({ bolts: 2, hatchClosed: false, fileRead: true });
    const relations = makeRelations({ trust: 40, debt: 10 });
    const input = makeInput({
      guard: GUARD_MAP.chen,
      proposedActionId: 'hack_the_universe',
      world,
      relations,
      gate: { suspicionAfter: 60 },
    });

    const outcome = resolveAction(input);

    expect(outcome.actionId).toBe<ActionId>('none');
    expect(outcome.proposed).toBe(false);
    expect(outcome.allowed).toBe(false);
    expect(outcome.world).toEqual(world);
    expect(outcome.relations).toEqual(relations);
  });

  it('10. pickLocalAction 确定性：高张力叫增援、低张力无事可做，同一输入结果相同', () => {
    const highTension = {
      guard: GUARD_MAP.chen,
      world: makeWorld(),
      relations: makeRelations(),
      gate: makeGate({ suspicionAfter: 60 }),
      turn: 2,
    };

    // 张力 ≥ 55 且该守卫人格允许 radio_backup → 优先呼叫增援
    expect(GUARD_ACTIONS.chen).toContain('radio_backup');
    expect(pickLocalAction(highTension)).toBe<ActionId>('radio_backup');
    // 纯函数：同一输入两次调用必须一致
    expect(pickLocalAction(highTension)).toBe(pickLocalAction(highTension));

    // 林审（逻辑洁癖）在低张力首句没有任何条件成立的动作 → none
    const quiet = {
      guard: GUARD_MAP.lin,
      world: makeWorld({ bolts: 1, hatchClosed: false, itemGiven: false }),
      relations: makeRelations({ trust: 0, debt: 0 }),
      gate: makeGate({ suspicionAfter: 0 }),
      turn: 1,
    };
    expect(pickLocalAction(quiet)).toBe<ActionId>('none');
    expect(pickLocalAction(quiet)).toBe(pickLocalAction(quiet));

    // 张力低但信任够：走关系经营分支，小周会递东西
    const relational = {
      guard: GUARD_MAP.zhou,
      world: makeWorld({ hatchClosed: false, itemGiven: false }),
      relations: makeRelations({ trust: 30, debt: 0 }),
      gate: makeGate({ suspicionAfter: 0 }),
      turn: 1,
    };
    expect(pickLocalAction(relational)).toBe<ActionId>('slide_item');
    expect(pickLocalAction(relational)).toBe(pickLocalAction(relational));
  });

  it('11. deriveEnding 六个结局分支全覆盖，playing 时返回 null', () => {
    const plainWorld = makeWorld();
    const neutral = makeRelations({ trust: 10, debt: 0 });

    expect(
      deriveEnding({ phase: 'playing', world: plainWorld, relations: neutral, suspicion: 40 }),
    ).toBeNull();

    // walk_out：已开门 / 无增援 / 亏欠 < 40 / 信任 ≥ 50
    const walkOut = deriveEnding({
      phase: 'escaped',
      world: makeWorld({ backupCalled: false }),
      relations: makeRelations({ trust: 60, debt: 0 }),
      suspicion: 30,
    });
    expect(walkOut?.id).toBe<EndingId>('walk_out');

    // settled_debt：已开门 / 亏欠 ≥ 40（优先级高于信任 ≥ 50）
    const settledDebt = deriveEnding({
      phase: 'escaped',
      world: makeWorld({ backupCalled: false, itemGiven: true }),
      relations: makeRelations({ trust: 60, debt: 50 }),
      suspicion: 30,
    });
    expect(settledDebt?.id).toBe<EndingId>('settled_debt');

    // barely（分支一）：已开门但呼叫过增援
    const barelyByBackup = deriveEnding({
      phase: 'escaped',
      world: makeWorld({ backupCalled: true }),
      relations: makeRelations({ trust: 60, debt: 50 }),
      suspicion: 30,
    });
    expect(barelyByBackup?.id).toBe<EndingId>('barely');

    // barely（分支二）：已开门但信任 < 50 且亏欠 < 40
    const barelyByNothing = deriveEnding({
      phase: 'escaped',
      world: makeWorld({ backupCalled: false, bolts: 3 }),
      relations: makeRelations({ trust: 10, debt: 0 }),
      suspicion: 30,
    });
    expect(barelyByNothing?.id).toBe<EndingId>('barely');

    // door_slammed：失败 + 踩雷区锁死
    const doorSlammed = deriveEnding({
      phase: 'failed',
      failureCategory: 'redline_lockout',
      world: plainWorld,
      relations: neutral,
      suspicion: 90,
    });
    expect(doorSlammed?.id).toBe<EndingId>('door_slammed');

    // exposed：失败 + 警觉触顶
    const exposed = deriveEnding({
      phase: 'failed',
      failureCategory: 'suspicion_lockout',
      world: plainWorld,
      relations: neutral,
      suspicion: 90,
    });
    expect(exposed?.id).toBe<EndingId>('exposed');

    // dawn：失败 + 回合用尽
    const dawn = deriveEnding({
      phase: 'failed',
      failureCategory: 'turns_exhausted',
      world: plainWorld,
      relations: neutral,
      suspicion: 55,
    });
    expect(dawn?.id).toBe<EndingId>('dawn');

    const endings = [
      walkOut,
      settledDebt,
      barelyByBackup,
      barelyByNothing,
      doorSlammed,
      exposed,
      dawn,
    ];
    for (const ending of endings) {
      expect(ending).not.toBeNull();
      expect(ending!.title.length).toBeGreaterThan(0);
      expect(ending!.summary.length).toBeGreaterThan(0);
      expect(ending!.condition.length).toBeGreaterThan(0);
    }
    // 6 个 id 全部出现，说明阈值组合确实分出了差异化结局
    const ids = new Set(endings.map((ending) => ending!.id));
    expect(ids.size).toBe(6);
    expect([...ids].sort()).toEqual(
      ['barely', 'dawn', 'door_slammed', 'exposed', 'settled_debt', 'walk_out'].sort(),
    );
  });

  it('12. 世界状态与关系值是可量化的：全部为有限数字/布尔且在阈值范围内', () => {
    const outcomes = [
      // 放行的加锁
      resolveAction(
        makeInput({
          guard: GUARD_MAP.chen,
          proposedActionId: 'relock',
          world: { bolts: 1 },
          gate: { suspicionAfter: 60 },
        }),
      ),
      // 放行的递物（同时改 world 与 relations）
      resolveAction(
        makeInput({
          guard: GUARD_MAP.zhou,
          proposedActionId: 'slide_item',
          relations: { trust: 30, debt: 0 },
        }),
      ),
      // 放行的叫增援
      resolveAction(
        makeInput({
          guard: GUARD_MAP.chen,
          proposedActionId: 'radio_backup',
          gate: { suspicionAfter: 60 },
        }),
      ),
      // 被驳回的（世界必须原样可量化地返回）
      resolveAction(
        makeInput({ guard: GUARD_MAP.chen, proposedActionId: 'hack_the_universe' }),
      ),
    ];

    for (const outcome of outcomes) {
      const { world, relations, actionId } = outcome;

      expect(Object.keys(world).sort(), `${actionId}: world 字段应保持契约`).toEqual(
        Object.keys(INITIAL_WORLD).sort(),
      );
      expect(Object.keys(relations).sort(), `${actionId}: relations 字段应保持契约`).toEqual(
        Object.keys(INITIAL_RELATIONS).sort(),
      );

      // 门闩：有限整数，0..MAX_BOLTS
      expect(typeof world.bolts, `${actionId}.world.bolts`).toBe('number');
      expect(Number.isFinite(world.bolts)).toBe(true);
      expect(Number.isInteger(world.bolts)).toBe(true);
      expect(world.bolts).toBeGreaterThanOrEqual(0);
      expect(world.bolts).toBeLessThanOrEqual(MAX_BOLTS);

      // 四个世界开关：严格的布尔，不能是 undefined
      for (const key of ['hatchClosed', 'backupCalled', 'fileRead', 'itemGiven'] as const) {
        expect(typeof world[key], `${actionId}.world.${key}`).toBe('boolean');
      }

      // 信任 / 亏欠：有限整数，0..100
      for (const [key, value] of Object.entries(relations)) {
        expect(Number.isFinite(value), `${actionId}.relations.${key}`).toBe(true);
        expect(Number.isInteger(value), `${actionId}.relations.${key}`).toBe(true);
        expect(value, `${actionId}.relations.${key}`).toBeGreaterThanOrEqual(0);
        expect(value, `${actionId}.relations.${key}`).toBeLessThanOrEqual(100);
      }

      // 张力（第三条关系值）来自 stateGate，同样是有限且 0..100 的数字
      const gate = makeGate({ suspicionAfter: 60 });
      expect(Number.isFinite(gate.suspicionAfter)).toBe(true);
      expect(gate.suspicionAfter).toBeGreaterThanOrEqual(0);
      expect(gate.suspicionAfter).toBeLessThanOrEqual(100);
    }

    // 落地后的具体数值也必须落在合法区间（不是靠夹取掩盖越界）
    const slideOutcome = outcomes[1];
    expect(slideOutcome.allowed).toBe(true);
    expect(slideOutcome.relations.trust).toBe(36);
    expect(slideOutcome.relations.debt).toBe(4);
    expect(slideOutcome.world.itemGiven).toBe(true);

    // 初始状态本身就是一套可量化的基准
    expect(INITIAL_WORLD).toEqual({
      bolts: 1,
      hatchClosed: false,
      backupCalled: false,
      fileRead: false,
      itemGiven: false,
    });
    expect(INITIAL_RELATIONS).toEqual({ trust: 0, debt: 0 });
  });
});
