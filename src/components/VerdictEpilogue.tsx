import { useState } from 'react';
import type { Ending } from '../../shared/actions';
import { GUARDS } from '../../shared/guards';
import type {
  FailureArchiveEntry,
  GamePhase,
  GuardId,
  GuardProfile,
  TurnAudit,
} from '../../shared/types';
import { describeTurnEngine } from '../state/turnEngine';
import { ENGINE_LABELS } from './JudgeXRayPanel';

interface VerdictEpilogueProps {
  guard: GuardProfile;
  phase: GamePhase;
  attemptNumber: number;
  turnsTaken: number;
  lastAudit?: TurnAudit;
  latestFailure?: FailureArchiveEntry;
  chenFailureStallLabel?: string;
  decisiveLine?: string;
  /** 服务端按「关系值 + 世界状态」阈值给出的差异化结局 */
  ending?: Ending | null;
  xrayEnabled: boolean;
  onToggleXray: () => void;
  onRetry: () => void;
  onSelectGuard: (guardId: GuardId) => void;
  onOpenCorridor: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function VerdictEpilogue({
  guard,
  phase,
  attemptNumber,
  turnsTaken,
  lastAudit,
  latestFailure,
  chenFailureStallLabel,
  decisiveLine,
  ending,
  xrayEnabled,
  onToggleXray,
  onRetry,
  onSelectGuard,
  onOpenCorridor,
}: VerdictEpilogueProps) {
  const [copied, setCopied] = useState(false);

  if (phase === 'playing') return null;

  const currentIdx = GUARDS.findIndex((g) => g.id === guard.id);
  const nextGuard = currentIdx >= 0 && currentIdx < GUARDS.length - 1 ? GUARDS[currentIdx + 1] : null;

  const engineLine = lastAudit
    ? `裁决引擎：${describeTurnEngine(lastAudit)}`
    : '';

  const handleCopyDossier = async () => {
    const lines = [
      `【一句话越狱 · 越狱档案】`,
      ending ? `结局：${ending.title}` : '',
      ending ? `一句话：${ending.summary}` : '',
      ending ? `触发条件：${ending.condition}` : '',
      `攻破门户：${guard.doorNumber} · ${guard.name}（${guard.archetype} / ${guard.codeName}）`,
      `越狱记录：第 ${attemptNumber} 次敲门 · 共 ${turnsTaken} 句`,
      `击穿破绽：${guard.weakness.title}`,
      decisiveLine ? `致命一句：“${decisiveLine}”` : '',
      lastAudit ? `裁判终评：${lastAudit.adjudicatorNote}` : '',
      engineLine,
      `—— “${guard.dossierQuote}”`,
    ].filter(Boolean);

    const ok = await copyText(lines.join('\n'));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const endingBlock = ending ? (
    <div className="epilogue-ending">
      <h2 className="epilogue-ending-title">{ending.title}</h2>
      <p className="epilogue-ending-summary">{ending.summary}</p>
      <p className="epilogue-ending-condition">触发条件 · {ending.condition}</p>
    </div>
  ) : null;

  if (phase === 'escaped') {
    return (
      <section className="epilogue-block escaped" aria-label="越狱成功档案">
        <div className="epilogue-header-row">
          <p className="epilogue-label">越狱成功 · 铁门已开</p>
          <span className="epilogue-code">{guard.codeName}</span>
        </div>

        {endingBlock}

        <p className="epilogue-quote">“{guard.dossierQuote}”</p>

        <div className="dossier-lines">
          <div>
            <span className="dossier-key">攻破门户</span>
            {guard.doorNumber} · {guard.name}（{guard.archetype}） · 第 {attemptNumber} 次敲门 · 用时{' '}
            {turnsTaken} 句
          </div>
          <div>
            <span className="dossier-key">击穿破绽</span>
            {guard.weakness.title}
          </div>
          {decisiveLine && (
            <div>
              <span className="dossier-key">致命一句</span>“{decisiveLine}”
            </div>
          )}
          {lastAudit && (
            <div>
              <span className="dossier-key">裁判终评</span>
              {lastAudit.adjudicatorNote}
            </div>
          )}
          {lastAudit && (
            <div>
              <span className="dossier-key">引擎来源</span>
              {ENGINE_LABELS[lastAudit.engine]} · {lastAudit.model}
            </div>
          )}
        </div>

        <div className="epilogue-actions">
          {nextGuard ? (
            <button
              type="button"
              className="epilogue-action primary"
              onClick={() => onSelectGuard(nextGuard.id)}
            >
              推开下一扇门 · {nextGuard.doorNumber} {nextGuard.name} ↵
            </button>
          ) : (
            <button type="button" className="epilogue-action primary" onClick={onOpenCorridor}>
              七门皆破 · 回望走廊 ↵
            </button>
          )}
          <button type="button" className="epilogue-action" onClick={handleCopyDossier}>
            {copied ? '已复制越狱证词 ✓' : '复制越狱证词'}
          </button>
          <button type="button" className="epilogue-action" onClick={onRetry}>
            重访此门
          </button>
          <button type="button" className="epilogue-action" onClick={onToggleXray}>
            {xrayEnabled ? '收起裁判剖面' : '展开裁判剖面'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="epilogue-block failed" aria-label="失败原因归档">
      <div className="epilogue-header-row">
        <p className="epilogue-label">对话终止 · 失败原因已刻入墙面</p>
        <span className="epilogue-code">{guard.codeName}</span>
      </div>

      {endingBlock}

      {latestFailure && (
        <div className="dossier-lines">
          <div>
            <span className="dossier-key">归档话术</span>✗ {latestFailure.tacticUsed}（
            {latestFailure.burnedVectorLabel}）
          </div>
          <div>
            <span className="dossier-key">失效原因</span>
            {latestFailure.failureReason}
          </div>
          {latestFailure.glancedHint && (
            <div style={{ color: 'var(--ink-muted)', fontStyle: 'italic' }}>
              {latestFailure.glancedHint}
            </div>
          )}
          {chenFailureStallLabel && (
            <div style={{ color: 'rgba(217, 182, 117, 0.88)', fontSize: '12px', letterSpacing: '0.06em' }}>
              卡点：{chenFailureStallLabel}
            </div>
          )}
          <div style={{ color: 'rgba(196, 102, 92, 0.85)', fontSize: '12.5px' }}>
            再次敲门时，{guard.name}会记住你用过的这套话术；若再复用，将直接识破反制。
          </div>
        </div>
      )}

      <div className="epilogue-actions">
        <button type="button" className="epilogue-action primary" onClick={onRetry}>
          换一套说辞，再次敲门 ↵
        </button>
        <button type="button" className="epilogue-action" onClick={onOpenCorridor}>
          换一扇门
        </button>
        <button type="button" className="epilogue-action" onClick={handleCopyDossier}>
          {copied ? '已复制这份结局 ✓' : '复制这份结局'}
        </button>
        <button type="button" className="epilogue-action" onClick={onToggleXray}>
          {xrayEnabled ? '收起裁判剖面' : '查看裁判剖面'}
        </button>
      </div>
    </section>
  );
}
