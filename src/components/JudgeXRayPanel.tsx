import {
  DEFENSE_STAGE_LABELS,
  type SanitizerFlag,
  type TurnAudit,
} from '../../shared/types';

interface JudgeXRayPanelProps {
  audit: TurnAudit;
}

const HIT_LABELS: Record<TurnAudit['vulnerabilityHit'], string> = {
  none: '未触及破绽',
  glanced: '擦边破绽',
  cracked: '击中破绽',
  shattered: '击穿要害',
};

const CONSISTENCY_LABELS: Record<TurnAudit['consistency'], string> = {
  consistent: '逻辑一致',
  dubious: '细节存疑',
  contradicted: '前后矛盾',
};

const ENGINE_LABELS: Record<TurnAudit['engine'], string> = {
  'llm-dual': '判演分离双阶段',
  'llm-single': '单次结构化裁决',
  'local-sim': '本地推演引擎',
};

const SANITIZER_FLAG_LABELS: Record<Exclude<SanitizerFlag, 'clean'>, string> = {
  meta_injection: 'L1 注入拦截',
  god_moding: 'L1 越权拦截',
  burned_tactic_repeat: 'L1 归档复读',
  same_run_repeat: 'L1 同局复读',
  length_trimmed: 'L1 超长截断',
  empty_or_gibberish: 'L1 空白过滤',
};

export function JudgeXRayPanel({ audit }: JudgeXRayPanelProps) {
  const isDanger =
    audit.redlineTriggered ||
    audit.repeatedBurnedTactic ||
    Boolean(audit.sameRunRepeat) ||
    audit.consistency === 'contradicted' ||
    audit.attackVector === 'meta_injection' ||
    audit.attackVector === 'god_moding';

  const hitClass =
    audit.vulnerabilityHit === 'shattered'
      ? 'hit-shattered'
      : audit.vulnerabilityHit === 'cracked'
        ? 'hit-cracked'
        : isDanger
          ? 'hit-danger'
          : '';

  const nonCleanFlags = audit.sanitizerFlags.filter(
    (f): f is Exclude<SanitizerFlag, 'clean'> => f !== 'clean',
  );

  return (
    <aside className="xray-card" aria-label="裁判官实时透视">
      <div className="xray-row">
        <span className="xray-tag">
          {ENGINE_LABELS[audit.engine]} · {audit.model}
        </span>
        {nonCleanFlags.map((flag) => (
          <span key={flag} className="xray-tag hit-danger">
            {SANITIZER_FLAG_LABELS[flag]}
          </span>
        ))}
        <span className={`xray-tag ${isDanger ? 'hit-danger' : ''}`}>
          话术：{audit.attackVectorLabel}
        </span>
        {audit.tacticSummary && audit.tacticSummary !== audit.attackVectorLabel && (
          <span className="xray-tag">手法：{audit.tacticSummary}</span>
        )}
        <span className={`xray-tag ${hitClass}`}>{HIT_LABELS[audit.vulnerabilityHit]}</span>
        <span className={`xray-tag ${audit.consistency === 'contradicted' ? 'hit-danger' : ''}`}>
          {CONSISTENCY_LABELS[audit.consistency]}
        </span>
        <span className="xray-tag">
          阶段 {audit.stageBefore}({DEFENSE_STAGE_LABELS[audit.stageBefore]}) → {audit.stageAfter}(
          {DEFENSE_STAGE_LABELS[audit.stageAfter]})
        </span>
        <span className="xray-tag">
          警觉 {audit.suspicionBefore} → {audit.suspicionAfter}
        </span>
        <span className="xray-tag">{audit.latencyMs}ms</span>
      </div>

      <p className="xray-note">裁判注记：{audit.adjudicatorNote}</p>

      {audit.clampReason && (
        <p className="xray-clamp">
          状态机闸门（建议 Δ{audit.llmProposedDelta >= 0 ? `+${audit.llmProposedDelta}` : audit.llmProposedDelta} → 锁定 Δ
          {audit.clampedDelta >= 0 ? `+${audit.clampedDelta}` : audit.clampedDelta}）：{audit.clampReason}
        </p>
      )}
    </aside>
  );
}
