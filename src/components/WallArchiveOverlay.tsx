import { useState } from 'react';
import type { FailureArchiveEntry, GuardProfile } from '../../shared/types';
import { getChenStallLabel } from '../state/chenOnboarding';

interface WallArchiveOverlayProps {
  guard: GuardProfile;
  archive: FailureArchiveEntry[];
  onClearArchive: () => void;
  onClose: () => void;
}

export function WallArchiveOverlay({
  guard,
  archive,
  onClearArchive,
  onClose,
}: WallArchiveOverlayProps) {
  const [confirmingClear, setConfirmingClear] = useState(false);

  return (
    <div
      className="overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="墙上刻痕 · 失败原因归档"
      onClick={onClose}
    >
      <div className="overlay-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="overlay-header">
          <h2 className="overlay-title">
            墙上刻痕 · {guard.doorNumber} {guard.name}
          </h2>
          <button type="button" className="overlay-close" onClick={onClose}>
            返回门缝 [Esc]
          </button>
        </header>

        <p className="overlay-intro">
          每一次越狱失败，你用过的话术都会被归档。{guard.name}
          记住了以下被识破的角度——再次敲门时若沿用相同套路，会立刻触发反制并拉满警觉。
        </p>

        {archive.length === 0 ? (
          <p className="overlay-intro" style={{ color: 'var(--ink-soft)', fontStyle: 'italic' }}>
            墙面尚且平整，还没有刻下失败的痕迹。
          </p>
        ) : (
          <>
            <div className="archive-list">
              {[...archive].reverse().map((entry) => (
                <article key={entry.id} className="archive-item">
                  <div className="archive-meta">
                    第 {entry.attemptNumber} 次敲门 · 已失效话术：【{entry.tacticUsed}】（
                    {entry.burnedVectorLabel}）
                  </div>
                  <p className="archive-quote">“{entry.keyQuote}”</p>
                  <p className="archive-reason">{entry.failureReason}</p>
                  {entry.glancedHint && <p className="archive-hint">{entry.glancedHint}</p>}
                  {guard.id === 'chen' && getChenStallLabel(entry) && (
                    <p className="archive-hint" style={{ color: 'rgba(217, 182, 117, 0.88)' }}>
                      卡点：{getChenStallLabel(entry)}
                    </p>
                  )}
                </article>
              ))}
            </div>

            <div className="epilogue-actions" style={{ marginTop: '28px' }}>
              {confirmingClear ? (
                <>
                  <button
                    type="button"
                    className="epilogue-action danger-confirm"
                    onClick={() => {
                      onClearArchive();
                      onClose();
                    }}
                  >
                    再次点击确认抹去刻痕（不可撤销）
                  </button>
                  <button
                    type="button"
                    className="epilogue-action"
                    onClick={() => setConfirmingClear(false)}
                  >
                    取消
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="epilogue-action"
                  onClick={() => setConfirmingClear(true)}
                >
                  抹去这间牢房的刻痕（重置此守卫记忆）
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
