import { INITIAL_WORLD, MAX_BOLTS, clampBolts, type WorldState } from '../../shared/actions';

interface WorldBarProps {
  /** 服务端回传的世界状态；缺省按初始世界兜底 */
  world?: WorldState;
  /** 剩余开口机会，用于增援带来的收紧提示 */
  turnsLeft?: number;
}

/**
 * 世界状态条：门闩是"行动真的改了世界"最直观的证据，
 * 观察口 / 增援 / 档案 / 递物则把规则层放行后的世界差异摊在台面上。
 */
export function WorldBar({ world, turnsLeft }: WorldBarProps) {
  const state = world ?? INITIAL_WORLD;
  const bolts = clampBolts(state.bolts);
  const hasQuietState = !state.hatchClosed && !state.backupCalled && !state.fileRead && !state.itemGiven;

  return (
    <section
      className={`world-bar${state.hatchClosed ? ' hatch-closed' : ''}`}
      aria-label="门后世界状态"
    >
      <div className="world-row">
        <span className="world-label">门闩</span>
        <span
          className="bolt-rack"
          role="img"
          aria-label={`门闩 ${bolts} / ${MAX_BOLTS}，实心为已上门闩`}
        >
          {Array.from({ length: MAX_BOLTS }).map((_, index) => (
            <span
              key={index}
              className={`bolt-slot${index < bolts ? ' locked' : ''}`}
              aria-hidden="true"
            />
          ))}
        </span>
        <span className="world-value">
          {bolts}/{MAX_BOLTS}
        </span>
        <span className="world-sep" aria-hidden="true">
          ·
        </span>
        <span className={`world-chip${state.hatchClosed ? ' danger' : ''}`}>
          观察口 {state.hatchClosed ? '合死' : '开着'}
        </span>
        {state.backupCalled && <span className="world-chip danger">增援在路上</span>}
        {state.fileRead && <span className="world-chip amber">旧档案已翻</span>}
        {state.itemGiven && <span className="world-chip amber">门缝递物已收</span>}
        {hasQuietState && <span className="world-quiet">门后暂无新动静</span>}
      </div>

      {state.backupCalled && (
        <p className="world-hint">
          增援在路上 · 开口机会收紧
          {typeof turnsLeft === 'number' ? `（余 ${Math.max(0, turnsLeft)} 句）` : ''}
        </p>
      )}
      {state.hatchClosed && (
        <p className="world-hint dim">观察口合死 · 再读不到他的表情，也没法递东西进来</p>
      )}
    </section>
  );
}
