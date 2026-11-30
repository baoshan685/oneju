import type { CSSProperties } from 'react';
import { INITIAL_RELATIONS, clampRelation, type RelationState } from '../../shared/actions';

interface RelationPanelProps {
  /** 服务端回传的多维关系值（信任 / 亏欠）；缺省按初始关系兜底 */
  relations?: RelationState;
  /** 张力沿用既有的 suspicion 字段 */
  tension: number;
}

type MetricKey = 'trust' | 'tension' | 'debt';

interface MetricDef {
  key: MetricKey;
  label: string;
  hint: string;
  /** 冷绿 / 暖红 / 琥珀 */
  rgb: string;
}

const METRICS: MetricDef[] = [
  { key: 'trust', label: '信任', hint: '他愿不愿意为你冒一点风险', rgb: '122, 158, 134' },
  { key: 'tension', label: '张力', hint: '他已经起了多少疑心（沿用警觉 suspicion）', rgb: '196, 102, 92' },
  { key: 'debt', label: '亏欠', hint: '他敢不敢就这么把你关着', rgb: '217, 182, 117' },
];

function formatValue(value: number): string {
  return value.toString().padStart(2, '0');
}

export function RelationPanel({ relations, tension }: RelationPanelProps) {
  const safe = relations ?? INITIAL_RELATIONS;
  const values: Record<MetricKey, number> = {
    trust: clampRelation(safe.trust),
    tension: clampRelation(tension),
    debt: clampRelation(safe.debt),
  };

  return (
    <section className="relation-panel" aria-label="守卫关系三维量化">
      <p className="relation-heading">
        <span>关系量化 · 三维</span>
        <span className="relation-heading-note">0—100 · 张力即警觉</span>
      </p>

      <div className="relation-rows">
        {METRICS.map((metric) => {
          const value = values[metric.key];
          return (
            <div
              key={metric.key}
              className="relation-row"
              style={{ '--metric-rgb': metric.rgb } as CSSProperties}
              title={metric.hint}
            >
              <span className="relation-name">{metric.label}</span>
              <div
                className="relation-track"
                role="meter"
                aria-label={metric.label}
                aria-valuenow={value}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span className="relation-fill" style={{ width: `${value}%` }} />
                <span className="relation-ticks" aria-hidden="true" />
              </div>
              <span className="relation-value">
                {formatValue(value)}
                <span className="relation-value-unit">/100</span>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
