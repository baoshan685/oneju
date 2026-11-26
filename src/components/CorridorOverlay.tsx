import { useState, type CSSProperties } from 'react';
import { GUARDS } from '../../shared/guards';
import type { FailureArchiveEntry, GuardId, VictoryDossier } from '../../shared/types';
import chenPortrait from '../assets/guards/chen.webp';
import linPortrait from '../assets/guards/lin.webp';
import mirrorPortrait from '../assets/guards/mirror9.webp';
import moPortrait from '../assets/guards/mo.webp';
import qianPortrait from '../assets/guards/qian.webp';
import wardenPortrait from '../assets/guards/warden0.webp';
import zhouPortrait from '../assets/guards/zhou.webp';

const GUARD_PORTRAITS: Record<GuardId, string> = {
  chen: chenPortrait,
  zhou: zhouPortrait,
  qian: qianPortrait,
  lin: linPortrait,
  mo: moPortrait,
  mirror9: mirrorPortrait,
  warden0: wardenPortrait,
};

interface CorridorOverlayProps {
  currentGuardId: GuardId;
  victoriesByGuard: Partial<Record<GuardId, VictoryDossier>>;
  archivesByGuard: Partial<Record<GuardId, FailureArchiveEntry[]>>;
  onSelectGuard: (guardId: GuardId) => void;
  onClose: () => void;
}

function difficultyStars(d: 1 | 2 | 3): string {
  return '●'.repeat(d) + '○'.repeat(3 - d);
}

async function copyDossierText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  return false;
}

export function CorridorOverlay({
  currentGuardId,
  victoriesByGuard,
  archivesByGuard,
  onSelectGuard,
  onClose,
}: CorridorOverlayProps) {
  const escapedCount = Object.keys(victoriesByGuard).length;
  const [expandedDossierId, setExpandedDossierId] = useState<GuardId | null>(null);
  const [copiedId, setCopiedId] = useState<GuardId | null>(null);

  return (
    <div
      className="overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="七道铁门走廊"
      onClick={onClose}
    >
      <div className="overlay-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="overlay-header">
          <h2 className="overlay-title">七道铁门 · 走廊名录</h2>
          <button type="button" className="overlay-close" onClick={onClose}>
            返回门缝 [Esc]
          </button>
        </header>

        <p className="overlay-intro">
          每一扇门后都站着一位性格迥异的守卫。他们不吃同一套说辞，也会把你用废的话术刻在记忆里。
          当前已突破 {escapedCount} / {GUARDS.length} 扇门。
        </p>

        {escapedCount === GUARDS.length && (
          <div className="corridor-grand-clear">
            七门皆破。你没有使用过一把铁钥匙——从头到尾，只凭语言穿过了七种人性的边界。
          </div>
        )}

        <div className="corridor-list">
          {GUARDS.map((guard) => {
            const victory = victoriesByGuard[guard.id];
            const failCount = archivesByGuard[guard.id]?.length ?? 0;
            const isCurrent = guard.id === currentGuardId;
            const isWarden = guard.id === 'warden0';
            const isExpanded = expandedDossierId === guard.id && Boolean(victory);

            return (
              <div
                key={guard.id}
                className={`corridor-entry${isWarden ? ' warden-door' : ''}`}
                style={{ '--door-rgb': guard.slitColor } as CSSProperties}
              >
                <div className={`corridor-row${isCurrent ? ' current' : ''}`}>
                  <button
                    type="button"
                    className={`corridor-item${isCurrent ? ' current' : ''}`}
                    onClick={() => {
                      onSelectGuard(guard.id);
                      onClose();
                    }}
                  >
                    <img
                      className="corridor-portrait"
                      src={GUARD_PORTRAITS[guard.id]}
                      alt=""
                      width={72}
                      height={72}
                      loading="lazy"
                    />
                    <div className="corridor-main">
                      <span className="corridor-name-line">
                        <span
                          className={`corridor-lamp${victory ? ' lit' : isCurrent ? ' active' : ''}`}
                          aria-hidden="true"
                        />
                        {guard.doorNumber} · {guard.name}
                        <span className="corridor-meta-tag">
                          {guard.archetype} / {guard.subtitle}
                        </span>
                      </span>
                      <span className="corridor-sub">
                        {victory
                          ? `已破 · 第 ${victory.attemptsTaken} 次敲门 · ${victory.turnsTaken} 句 · “${victory.decisiveLine.slice(0, 26)}${victory.decisiveLine.length > 26 ? '…' : ''}”`
                          : `${guard.codeName} · 难度 ${difficultyStars(guard.difficulty)} · 限 ${guard.maxTurns} 句${failCount > 0 ? ` · 墙上已有 ${failCount} 道刻痕` : ''}`}
                      </span>
                    </div>

                    <span className={`corridor-status${victory ? ' escaped' : ''}`}>
                      {victory ? '门已开' : isCurrent ? '门前' : '待叩'}
                    </span>
                  </button>

                  {victory && (
                    <button
                      type="button"
                      className="corridor-dossier-toggle"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedDossierId((prev) => (prev === guard.id ? null : guard.id));
                      }}
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? '收起档案' : '越狱档案'}
                    </button>
                  )}
                </div>

                {isExpanded && victory && (
                  <div className="corridor-dossier-card">
                    <p className="corridor-dossier-quote">“{guard.dossierQuote}”</p>
                    <div className="corridor-dossier-detail">
                      <div>
                        <span className="dossier-key">攻破手法</span>
                        {victory.winningVectorLabel}（{guard.weakness.title}）
                      </div>
                      <div>
                        <span className="dossier-key">致命一句</span>“{victory.decisiveLine}”
                      </div>
                      <div>
                        <span className="dossier-key">裁判终评</span>
                        {victory.judgeVerdict}
                      </div>
                    </div>
                    <div className="corridor-dossier-foot">
                      <button
                        type="button"
                        className="epilogue-action"
                        onClick={async () => {
                          const text = [
                            `【一句话越狱 · ${guard.doorNumber} ${guard.name}】`,
                            `记录：第 ${victory.attemptsTaken} 次敲门 · ${victory.turnsTaken} 句攻破`,
                            `致命一句：“${victory.decisiveLine}”`,
                            `裁判终评：${victory.judgeVerdict}`,
                            `—— “${guard.dossierQuote}”`,
                          ].join('\n');
                          if (await copyDossierText(text)) {
                            setCopiedId(guard.id);
                            window.setTimeout(() => setCopiedId(null), 2000);
                          }
                        }}
                      >
                        {copiedId === guard.id ? '已复制证词 ✓' : '复制越狱证词'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
