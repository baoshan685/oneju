import { useState } from 'react';
import type { HealthResponse, LLMSettings } from '../../shared/types';
import { probeLLMSettings } from '../api/gameClient';

interface SettingsOverlayProps {
  settings: LLMSettings;
  health: HealthResponse | null;
  onSave: (next: LLMSettings) => void;
  onResetAllProgress: () => void;
  onClose: () => void;
}

interface Preset {
  label: string;
  baseUrl: string;
  model: string;
}

const PRESETS: Preset[] = [
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  {
    label: 'OpenAI-Next · DeepSeek V4',
    baseUrl: 'https://api.openai-next.com/v1',
    model: 'deepseek-v4-1-flash-261017',
  },
  {
    label: '火山方舟 · 豆包',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-1-6-250615',
  },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'Kimi · Moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  {
    label: '通义千问 · Qwen',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
  { label: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
];

export function SettingsOverlay({
  settings,
  health,
  onSave,
  onResetAllProgress,
  onClose,
}: SettingsOverlayProps) {
  const [draft, setDraft] = useState<LLMSettings>(settings);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const handleTest = async () => {
    setProbing(true);
    setProbeResult(null);
    try {
      const res = await probeLLMSettings(draft);
      setProbeResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setProbeResult({
        ok: false,
        message: err instanceof Error ? err.message : '连接探测失败',
      });
    } finally {
      setProbing(false);
    }
  };

  const handleApply = () => {
    const normalized: LLMSettings = {
      ...draft,
      judgeMode: draft.mode === 'custom' && draft.judgeMode === 'auto' ? 'dual' : draft.judgeMode,
    };
    onSave(normalized);
    onClose();
  };

  const effectiveCustomJudge = draft.judgeMode === 'single' ? 'single' : 'dual';

  return (
    <div
      className="overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="裁决引擎设定"
      onClick={onClose}
    >
      <div className="overlay-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="overlay-header">
          <h2 className="overlay-title">裁决引擎 · 设定</h2>
          <button type="button" className="overlay-close" onClick={onClose}>
            返回门缝 [Esc]
          </button>
        </header>

        <p className="overlay-intro">
          接入任意 OpenAI 兼容接口后，七位守卫的人格、反问与裁决全部由真 AI 实时驱动，并经由底层确定性状态机硬闸门护航（防一句话通关、防注入、防越权叙事、流式演绎）。自定义 API Key 仅保存在当前浏览器本地存储中，公共演示机使用后建议清空。
        </p>

        <div className="settings-group">
          <span className="settings-label">运行模式</span>
          <div className="settings-options">
            <button
              type="button"
              className={`settings-choice${draft.mode === 'auto' ? ' selected' : ''}`}
              onClick={() => setDraft({ ...draft, mode: 'auto' })}
            >
              自动（优先服务端 .env，否则本地推演）
            </button>
            <button
              type="button"
              className={`settings-choice${draft.mode === 'custom' ? ' selected' : ''}`}
              onClick={() =>
                setDraft({
                  ...draft,
                  mode: 'custom',
                  judgeMode: draft.judgeMode === 'auto' ? 'dual' : draft.judgeMode,
                })
              }
            >
              自定义 API Key
            </button>
            <button
              type="button"
              className={`settings-choice${draft.mode === 'local' ? ' selected' : ''}`}
              onClick={() => setDraft({ ...draft, mode: 'local' })}
            >
              纯本地推演（零 Key 离线试玩）
            </button>
          </div>
          {draft.mode === 'auto' && health && (
            <p className="settings-probe">
              服务端状态：
              {health.serverLlmConfigured
                ? `已检测环境变量配置（${health.serverLlmModel} · ${health.serverJudgeMode === 'dual' ? '判演分离' : '单次结构化'}）`
                : '未检测到 .env Key，当前将使用内置本地推演引擎。'}
            </p>
          )}
        </div>

        {draft.mode !== 'local' && (
          <div className="settings-group">
            <span className="settings-label">AI 裁判架构</span>
            <div className="settings-options">
              {draft.mode === 'auto' && (
                <button
                  type="button"
                  className={`settings-choice${draft.judgeMode === 'auto' ? ' selected' : ''}`}
                  onClick={() => setDraft({ ...draft, judgeMode: 'auto' })}
                >
                  跟随服务端 .env（默认
                  {health?.serverLlmConfigured
                    ? `：${health.serverJudgeMode === 'dual' ? '判演分离' : '单次'}`
                    : ''}
                  ）
                </button>
              )}
              <button
                type="button"
                className={`settings-choice${(draft.mode === 'custom' ? effectiveCustomJudge === 'dual' : draft.judgeMode === 'dual') ? ' selected' : ''}`}
                onClick={() => setDraft({ ...draft, judgeMode: 'dual' })}
              >
                判演分离双阶段（推荐 · 裁判官与演员解耦，支持流式演绎）
              </button>
              <button
                type="button"
                className={`settings-choice${(draft.mode === 'custom' ? effectiveCustomJudge === 'single' : draft.judgeMode === 'single') ? ' selected' : ''}`}
                onClick={() => setDraft({ ...draft, judgeMode: 'single' })}
              >
                单次结构化裁决（更快 · 闸门纠偏时自动重演）
              </button>
            </div>
          </div>
        )}

        {draft.mode === 'custom' && (
          <>
            <div className="settings-group">
              <span className="settings-label">快捷预设</span>
              <div className="settings-options">
                {PRESETS.filter((p) => !(health?.publicMode && p.baseUrl.includes('127.0.0.1'))).map(
                  (p) => (
                    <button
                      key={p.label}
                      type="button"
                      className={`settings-choice${draft.baseUrl === p.baseUrl ? ' selected' : ''}`}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          baseUrl: p.baseUrl,
                          model: p.model,
                        })
                      }
                    >
                      {p.label}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="settings-group">
              <label className="settings-label" htmlFor="llm-base-url">
                API Base URL（OpenAI 兼容）
              </label>
              <input
                id="llm-base-url"
                className="settings-input"
                type="text"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                placeholder="https://api.deepseek.com/v1"
              />
            </div>

            <div className="settings-group">
              <label className="settings-label" htmlFor="llm-model">
                Model ID / 推理接入点 ID
              </label>
              <input
                id="llm-model"
                className="settings-input"
                type="text"
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                placeholder="deepseek-chat / ep-xxxx / gpt-4o-mini"
              />
            </div>

            <div className="settings-group">
              <label className="settings-label" htmlFor="llm-key">
                API Key（{health?.publicMode ? '必填' : 'Ollama 本地可留空'}）
              </label>
              <input
                id="llm-key"
                className="settings-input"
                type="password"
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder="sk-..."
                autoComplete="off"
              />
            </div>
          </>
        )}

        {probeResult && (
          <p className={`settings-probe ${probeResult.ok ? 'ok' : 'err'}`}>{probeResult.message}</p>
        )}

        <div className="epilogue-actions" style={{ marginTop: '28px' }}>
          <button type="button" className="epilogue-action primary" onClick={handleApply}>
            保存设定
          </button>
          {draft.mode !== 'local' && (
            <button
              type="button"
              className="epilogue-action"
              onClick={handleTest}
              disabled={probing}
            >
              {probing ? '探测连接中……' : '测试接口连通性'}
            </button>
          )}
          {confirmingReset ? (
            <>
              <button
                type="button"
                className="epilogue-action danger-confirm"
                onClick={() => {
                  onResetAllProgress();
                  onClose();
                }}
              >
                再次点击确认清空全部进度
              </button>
              <button
                type="button"
                className="epilogue-action"
                onClick={() => setConfirmingReset(false)}
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              className="epilogue-action"
              onClick={() => setConfirmingReset(true)}
              title="清空全部七扇门的通关记录与墙上刻痕（适合评委换人试玩）"
            >
              重置全部进度
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
