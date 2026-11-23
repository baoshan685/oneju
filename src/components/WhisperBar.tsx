import type { GuardProfile } from '../../shared/types';

interface WhisperBarProps {
  guard: GuardProfile;
  attemptNumber: number;
  archiveCount: number;
  escapedCount: number;
  totalGuards: number;
  isCurrentEscaped: boolean;
  xrayEnabled: boolean;
  soundEnabled: boolean;
  isUsingRealLlm: boolean;
  onOpenCorridor: () => void;
  onOpenArchive: () => void;
  onToggleXray: () => void;
  onToggleSound: () => void;
  onOpenSettings: () => void;
}

export function WhisperBar({
  guard,
  attemptNumber,
  archiveCount,
  escapedCount,
  totalGuards,
  isCurrentEscaped,
  xrayEnabled,
  soundEnabled,
  isUsingRealLlm,
  onOpenCorridor,
  onOpenArchive,
  onToggleXray,
  onToggleSound,
  onOpenSettings,
}: WhisperBarProps) {
  return (
    <nav className="whisper-bar" aria-label="极简导航">
      <div className="whisper-group whisper-left">
        <button
          type="button"
          className={`whisper-link whisper-brand${isCurrentEscaped ? ' accent-amber' : ''}`}
          onClick={onOpenCorridor}
          title="切换守卫 / 查看七道铁门"
        >
          <span className="whisper-brand-code">ONEJU</span>
          <span className="whisper-sep">·</span>
          <span>{guard.codeName}</span>
          {isCurrentEscaped ? ' · 已破' : ''}
        </button>
        {attemptNumber > 1 && (
          <>
            <span className="whisper-sep whisper-hide-xs">/</span>
            <span className="whisper-attempt whisper-hide-xs">第 {attemptNumber} 次敲门</span>
          </>
        )}
      </div>

      <div className="whisper-group whisper-right">
        <button
          type="button"
          className={`whisper-link${archiveCount > 0 ? ' accent-crimson' : ''}`}
          onClick={onOpenArchive}
          title="查看墙上刻痕（失败原因归档）"
        >
          刻痕{archiveCount > 0 ? `(${archiveCount})` : ''}
        </button>
        <span className="whisper-sep">·</span>
        <button
          type="button"
          className="whisper-link"
          onClick={onOpenCorridor}
          title="查看全部七位守卫"
        >
          走廊 {escapedCount}/{totalGuards}
        </button>
        <span className="whisper-sep">·</span>
        <button
          type="button"
          className={`whisper-link${xrayEnabled ? ' accent-amber' : ''}`}
          onClick={onToggleXray}
          title="切换裁判官实时裁决透视"
        >
          剖面
        </button>
        <span className="whisper-sep">·</span>
        <button
          type="button"
          className="whisper-link"
          onClick={onToggleSound}
          title="开关环境音与打字机声效"
        >
          {soundEnabled ? '声' : '静'}
        </button>
        <span className="whisper-sep">·</span>
        <button
          type="button"
          className={`whisper-link${isUsingRealLlm ? ' accent-amber' : ''}`}
          onClick={onOpenSettings}
          title="配置大模型 API Key 或切换推演模式"
        >
          设定
        </button>
      </div>
    </nav>
  );
}
