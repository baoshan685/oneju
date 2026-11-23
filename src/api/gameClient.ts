import type {
  HealthResponse,
  LLMSettings,
  TurnRequestPayload,
  TurnResponsePayload,
  TurnStreamEvent,
} from '../../shared/types';

async function safeParseJson<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  const data = await safeParseJson<HealthResponse & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || `无法连接裁决服务（HTTP ${res.status}）`);
  }
  return data;
}

export async function submitTurn(
  payload: TurnRequestPayload,
  signal?: AbortSignal,
): Promise<TurnResponsePayload> {
  const res = await fetch('/api/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const data = await safeParseJson<TurnResponsePayload & { error?: string }>(res);
  if (!res.ok || !data) {
    throw new Error(data?.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

export interface TurnStreamHandlers {
  onStatus?: (phase: 'adjudicating' | 'acting', message: string) => void;
  onVerdict?: (event: Extract<TurnStreamEvent, { type: 'verdict' }>) => void;
  onCue?: (cue: string) => void;
  onDelta?: (text: string) => void;
}

export async function submitTurnStream(
  payload: TurnRequestPayload,
  handlers: TurnStreamHandlers,
  signal?: AbortSignal,
): Promise<TurnResponsePayload> {
  const res = await fetch('/api/turn/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    const errData = await safeParseJson<{ error?: string }>(res);
    throw new Error(errData?.error || `请求失败（HTTP ${res.status}）`);
  }

  // Fallback if upstream returned standard JSON instead of SSE
  if (!res.body || !contentType.includes('text/event-stream')) {
    const data = await safeParseJson<TurnResponsePayload & { error?: string }>(res);
    if (!data) {
      throw new Error('裁决服务返回了无效响应');
    }
    return data;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalPayload: TurnResponsePayload | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? '';

    for (const rawBlock of parts) {
      const lines = rawBlock.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        let event: TurnStreamEvent;
        try {
          event = JSON.parse(jsonStr) as TurnStreamEvent;
        } catch {
          continue;
        }

        if (event.type === 'status') {
          handlers.onStatus?.(event.phase, event.message);
        } else if (event.type === 'verdict') {
          handlers.onVerdict?.(event);
        } else if (event.type === 'cue') {
          handlers.onCue?.(event.cue);
        } else if (event.type === 'delta') {
          handlers.onDelta?.(event.text);
        } else if (event.type === 'done') {
          finalPayload = event.payload;
        } else if (event.type === 'error') {
          throw new Error(event.error || '流式裁决中断');
        }
      }
    }
  }

  if (!finalPayload) {
    throw new Error('裁决流提前结束，请重试');
  }
  return finalPayload;
}

export async function probeLLMSettings(
  settings: Partial<LLMSettings>,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const res = await fetch('/api/test-llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  const data = await safeParseJson<{ ok: boolean; latencyMs: number; message: string; error?: string }>(res);
  if (!data) {
    return {
      ok: false,
      latencyMs: 0,
      message: `连接探测失败（HTTP ${res.status}）`,
    };
  }
  return {
    ok: Boolean(data.ok),
    latencyMs: data.latencyMs ?? 0,
    message: data.message || data.error || `HTTP ${res.status}`,
  };
}
