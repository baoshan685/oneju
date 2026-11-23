import type { ChatMessage } from './prompts.js';

export interface ResolvedLLMConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  judgeMode: 'dual' | 'single';
  source: 'client' | 'env';
}

export interface LLMCallOptions {
  temperature?: number;
  maxTokens?: number;
  expectJson?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface UrlValidationResult {
  ok: boolean;
  isLocalLoopback: boolean;
  reason?: string;
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

function isPrivateOrMetadataHost(hostname: string): {
  blocked: boolean;
  isLoopback: boolean;
  reason?: string;
} {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    if (process.env.ONEJU_PUBLIC_MODE === 'true') {
      return {
        blocked: true,
        isLoopback: true,
        reason: '公网部署模式已禁用本地回环地址代理（ONEJU_PUBLIC_MODE=true）',
      };
    }
    return { blocked: false, isLoopback: true };
  }

  if (
    host === '0.0.0.0' ||
    host === '::' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.azure.internal' ||
    host === '100.100.100.200' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { blocked: true, isLoopback: false, reason: '禁止访问内网或云元数据地址' };
  }

  // IPv4 private / link-local / loopback ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { blocked: true, isLoopback: false, reason: '禁止访问私有网段或元数据 IP 地址' };
    }
  }

  // IPv6 private / link-local / mapped IPv4
  if (
    host.includes(':') &&
    (/^(fc|fd|fe[89ab]|::ffff:)/i.test(host) || host === '::1')
  ) {
    return { blocked: true, isLoopback: false, reason: '禁止访问私有 IPv6 地址' };
  }

  return { blocked: false, isLoopback: false };
}

export function validateCustomBaseUrl(rawUrl: string): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, isLocalLoopback: false, reason: 'API Base URL 不能为空' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, isLocalLoopback: false, reason: 'API Base URL 格式无效' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, isLocalLoopback: false, reason: '仅支持 http/https 协议的 API Base URL' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, isLocalLoopback: false, reason: 'API Base URL 不允许包含内嵌凭据' };
  }

  const hostCheck = isPrivateOrMetadataHost(parsed.hostname);
  if (hostCheck.blocked) {
    return { ok: false, isLocalLoopback: hostCheck.isLoopback, reason: hostCheck.reason };
  }

  if (
    process.env.ONEJU_PUBLIC_MODE === 'true' &&
    parsed.protocol !== 'https:'
  ) {
    return { ok: false, isLocalLoopback: false, reason: '公网部署模式下自定义 API 仅支持 HTTPS' };
  }

  const allowedHostsRaw = process.env.LLM_ALLOWED_HOSTS?.trim();
  if (allowedHostsRaw) {
    const allowed = allowedHostsRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const h = parsed.hostname.toLowerCase();
    const matched = allowed.some((rule) => h === rule || h.endsWith(`.${rule}`));
    if (!matched) {
      return {
        ok: false,
        isLocalLoopback: hostCheck.isLoopback,
        reason: `域名 ${parsed.hostname} 不在服务端允许的 LLM_ALLOWED_HOSTS 白名单中`,
      };
    }
  }

  return { ok: true, isLocalLoopback: hostCheck.isLoopback };
}

export function resolveServerEnvConfig(): ResolvedLLMConfig | null {
  const judgeMode = process.env.LLM_JUDGE_MODE === 'single' ? 'single' : 'dual';

  if (process.env.LLM_API_KEY?.trim()) {
    return {
      apiKey: process.env.LLM_API_KEY.trim(),
      baseUrl: (process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1').trim(),
      model: (process.env.LLM_MODEL || 'deepseek-chat').trim(),
      judgeMode,
      source: 'env',
    };
  }
  if (process.env.DEEPSEEK_API_KEY?.trim()) {
    return {
      apiKey: process.env.DEEPSEEK_API_KEY.trim(),
      baseUrl: (process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1').trim(),
      model: (process.env.LLM_MODEL || 'deepseek-chat').trim(),
      judgeMode,
      source: 'env',
    };
  }
  if (process.env.ARK_API_KEY?.trim()) {
    return {
      apiKey: process.env.ARK_API_KEY.trim(),
      baseUrl: (process.env.LLM_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3').trim(),
      model: (process.env.LLM_MODEL || 'doubao-seed-1-6-250615').trim(),
      judgeMode,
      source: 'env',
    };
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return {
      apiKey: process.env.OPENAI_API_KEY.trim(),
      baseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').trim(),
      model: (process.env.LLM_MODEL || 'gpt-4o-mini').trim(),
      judgeMode,
      source: 'env',
    };
  }
  if (process.env.MOONSHOT_API_KEY?.trim()) {
    return {
      apiKey: process.env.MOONSHOT_API_KEY.trim(),
      baseUrl: (process.env.LLM_BASE_URL || 'https://api.moonshot.cn/v1').trim(),
      model: (process.env.LLM_MODEL || 'moonshot-v1-8k').trim(),
      judgeMode,
      source: 'env',
    };
  }
  if (process.env.DASHSCOPE_API_KEY?.trim()) {
    return {
      apiKey: process.env.DASHSCOPE_API_KEY.trim(),
      baseUrl: (process.env.LLM_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').trim(),
      model: (process.env.LLM_MODEL || 'qwen-plus').trim(),
      judgeMode,
      source: 'env',
    };
  }
  return null;
}

export function resolveEffectiveLLMConfig(clientLlm?: {
  mode?: 'auto' | 'custom' | 'local';
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  judgeMode?: 'auto' | 'dual' | 'single';
}): ResolvedLLMConfig | null {
  if (clientLlm?.mode === 'local') {
    return null;
  }

  if (clientLlm?.mode === 'custom') {
    const baseUrl = clientLlm.baseUrl?.trim() || '';
    const model = clientLlm.model?.trim() || '';
    if (!baseUrl || !model) {
      return null;
    }
    const urlCheck = validateCustomBaseUrl(baseUrl);
    if (!urlCheck.ok) {
      const err = new Error(urlCheck.reason || '自定义 API Base URL 不合法') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
    if (clientLlm.apiKey?.trim() || urlCheck.isLocalLoopback) {
      return {
        baseUrl,
        apiKey: clientLlm.apiKey?.trim() || 'ollama',
        model,
        judgeMode: clientLlm.judgeMode === 'single' ? 'single' : 'dual',
        source: 'client',
      };
    }
    return null;
  }

  const envConfig = resolveServerEnvConfig();
  if (
    envConfig &&
    (clientLlm?.judgeMode === 'dual' || clientLlm?.judgeMode === 'single')
  ) {
    return {
      ...envConfig,
      judgeMode: clientLlm.judgeMode,
    };
  }
  return envConfig;
}

function repairTruncatedJson(candidate: string): string {
  let s = candidate.trim().replace(/,\s*([}\]])/g, '$1');

  // Detect if we're inside an unterminated double-quoted string and track depth
  let inString = false;
  let escaped = false;
  let openBraces = 0;
  let openBrackets = 0;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else {
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        openBraces++;
      } else if (ch === '}') {
        openBraces--;
      } else if (ch === '[') {
        openBrackets++;
      } else if (ch === ']') {
        openBrackets--;
      }
    }
  }

  if (inString) {
    if (escaped) s = s.slice(0, -1);
    s += '"';
  }

  // Strip dangling incomplete key-value pairs caused by mid-key, post-colon, or partial-literal truncation:
  // 1) e.g. `{"a": 1, "note":`  -> `{"a": 1`
  s = s.replace(/,\s*"[^"]*"\s*:\s*$/g, '');
  // 2) e.g. `{"a": 1, "note"` (truncated inside key name with no colon) -> `{"a": 1`
  s = s.replace(/,\s*"[^"]*"\s*$/g, '');
  // 3) e.g. `{"a": 1, "ok": tr` or `{"a": 1, "n": -` (truncated primitive value) -> `{"a": 1`
  s = s.replace(/,\s*"[^"]*"\s*:\s*(?:tru|tr|t|fals|fal|fa|f|nul|nu|n|-)\s*$/gi, '');
  // 4) Trailing comma
  s = s.replace(/,\s*$/, '');

  // Recalculate open braces/brackets after cleanup
  inString = false;
  escaped = false;
  openBraces = 0;
  openBrackets = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else {
      if (ch === '"') inString = true;
      else if (ch === '{') openBraces++;
      else if (ch === '}') openBraces--;
      else if (ch === '[') openBrackets++;
      else if (ch === ']') openBrackets--;
    }
  }

  while (openBrackets > 0) {
    s += ']';
    openBrackets--;
  }
  while (openBraces > 0) {
    s += '}';
    openBraces--;
  }
  return s;
}

function stripThinkingAndFences(rawText: string): string {
  let cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // If an unclosed <think> tag exists (e.g. model ran out of tokens while thinking)
  const unclosedThink = cleaned.search(/<think>/i);
  if (unclosedThink !== -1) {
    const beforeThink = cleaned.slice(0, unclosedThink);
    cleaned = beforeThink.includes('{') ? beforeThink : cleaned.slice(unclosedThink + 7);
  }
  return cleaned
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
}

export function extractJsonObject<T = Record<string, unknown>>(rawText: string): T {
  const cleaned = stripThinkingAndFences(rawText);

  // Direct parse attempt
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    if (start !== -1) {
      const end = cleaned.lastIndexOf('}');
      if (end > start) {
        const candidate = cleaned.slice(start, end + 1);
        try {
          return JSON.parse(candidate) as T;
        } catch {
          try {
            const repaired = candidate.replace(/,\s*([}\]])/g, '$1');
            return JSON.parse(repaired) as T;
          } catch {
            // Fall through to truncation repair
          }
        }
      }
      // Handle missing closing brace or truncated tail (e.g. reasoning model hitting token budget)
      try {
        const tailCandidate = cleaned.slice(start);
        return JSON.parse(repairTruncatedJson(tailCandidate)) as T;
      } catch {
        // Fall through to error
      }
    }
    throw new Error(`无法从模型输出中解析合法 JSON：${cleaned.slice(0, 140)}`);
  }
}

function createCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('LLM 请求超时')), timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('请求已取消'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return { signal: controller.signal, cleanup };
}

function sanitizeUpstreamError(status: number, errText: string): string {
  try {
    const parsed = JSON.parse(errText) as { error?: { message?: string }; message?: string };
    const msg = parsed?.error?.message || parsed?.message;
    if (msg && typeof msg === 'string') {
      return `LLM 接口返回 ${status}: ${msg.slice(0, 160)}`;
    }
  } catch {
    // Not JSON (e.g. HTML gateway page)
  }
  const stripped = errText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return `LLM 接口返回 ${status}${stripped ? `: ${stripped.slice(0, 120)}` : ''}`;
}

export async function callChatCompletion(
  config: ResolvedLLMConfig,
  messages: ChatMessage[],
  options: LLMCallOptions = {},
): Promise<string> {
  const url = normalizeBaseUrl(config.baseUrl);
  const timeoutMs = options.timeoutMs ?? 28000;
  const { signal, cleanup } = createCombinedSignal(timeoutMs, options.signal);

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: options.temperature ?? 0.3,
    max_tokens: options.maxTokens ?? 512,
  };

  if (options.expectJson) {
    body.response_format = { type: 'json_object' };
  }

  try {
    const doFetch = async (payload: Record<string, unknown>) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal,
      });

    let res = await doFetch(body);

    // Some OpenAI-compatible endpoints reject response_format: json_object with 400 or 422; retry once without it
    if (!res.ok && (res.status === 400 || res.status === 422) && body.response_format) {
      const retryBody = { ...body };
      delete retryBody.response_format;
      res = await doFetch(retryBody);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(sanitizeUpstreamError(res.status, errText));
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    };

    const content = data.choices?.[0]?.message?.content;
    if (!content || typeof content !== 'string') {
      const hadReasoning = Boolean(data.choices?.[0]?.message?.reasoning_content);
      throw new Error(
        hadReasoning
          ? '推理模型耗尽了思考预算，未能输出正文（请提高 max_tokens 或切换非思考模型）'
          : 'LLM 响应缺少 message.content 字段',
      );
    }
    return content;
  } finally {
    cleanup();
  }
}

export async function streamChatCompletion(
  config: ResolvedLLMConfig,
  messages: ChatMessage[],
  options: LLMCallOptions,
  onDelta: (chunk: string) => void,
): Promise<string> {
  const url = normalizeBaseUrl(config.baseUrl);
  const timeoutMs = options.timeoutMs ?? 32000;
  const { signal, cleanup } = createCombinedSignal(timeoutMs, options.signal);

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: options.temperature ?? 0.72,
    max_tokens: options.maxTokens ?? 1200,
    stream: true,
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(sanitizeUpstreamError(res.status, errText));
    }

    const contentType = res.headers.get('content-type') || '';
    if (!res.body || !contentType.includes('text/event-stream')) {
      // Upstream ignored stream:true and returned standard JSON
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = stripThinkingAndFences(data.choices?.[0]?.message?.content || '');
      if (!text) throw new Error('LLM 响应缺少 message.content 字段');
      onDelta(text);
      return text;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuffer = '';
    let accumulated = '';
    let inThinkBlock = false;
    let pendingTagBuf = '';

    const emitFiltered = (piece: string) => {
      if (!piece) return;
      pendingTagBuf += piece;

      while (pendingTagBuf.length > 0) {
        if (inThinkBlock) {
          const endIdx = pendingTagBuf.search(/<\/think>/i);
          if (endIdx !== -1) {
            pendingTagBuf = pendingTagBuf.slice(endIdx + 8);
            inThinkBlock = false;
          } else {
            // Keep tail in case </think> splits across chunks
            if (pendingTagBuf.length > 8) {
              pendingTagBuf = pendingTagBuf.slice(-8);
            }
            break;
          }
        } else {
          const startIdx = pendingTagBuf.search(/<think>/i);
          if (startIdx !== -1) {
            const before = pendingTagBuf.slice(0, startIdx);
            if (before) {
              accumulated += before;
              onDelta(before);
            }
            pendingTagBuf = pendingTagBuf.slice(startIdx + 7);
            inThinkBlock = true;
          } else {
            // Check if buffer ends with partial "<think" prefix
            const partialIdx = pendingTagBuf.lastIndexOf('<');
            if (
              partialIdx !== -1 &&
              pendingTagBuf.length - partialIdx < 7 &&
              '<think>'.startsWith(pendingTagBuf.slice(partialIdx).toLowerCase())
            ) {
              const safe = pendingTagBuf.slice(0, partialIdx);
              if (safe) {
                accumulated += safe;
                onDelta(safe);
              }
              pendingTagBuf = pendingTagBuf.slice(partialIdx);
              break;
            }
            accumulated += pendingTagBuf;
            onDelta(pendingTagBuf);
            pendingTagBuf = '';
          }
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });

      const lines = sseBuffer.split(/\r?\n/);
      sseBuffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const chunk = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
          };
          const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            emitFiltered(delta);
          }
        } catch {
          // Ignore non-JSON heartbeat lines
        }
      }
    }

    if (!inThinkBlock && pendingTagBuf) {
      accumulated += pendingTagBuf;
      onDelta(pendingTagBuf);
      pendingTagBuf = '';
    }

    if (!accumulated.trim()) {
      throw new Error('LLM 流式响应为空');
    }
    return accumulated;
  } finally {
    cleanup();
  }
}

export async function testLLMConnection(config: ResolvedLLMConfig): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
}> {
  const started = Date.now();
  try {
    const content = await callChatCompletion(
      config,
      [
        { role: 'system', content: '你是一个连通性检查节点。仅返回 JSON：{"status":"ok"}' },
        { role: 'user', content: 'ping' },
      ],
      { temperature: 0, maxTokens: 256, expectJson: true, timeoutMs: 15000 },
    );
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      latencyMs,
      message: `连接成功（${config.model} · ${latencyMs}ms · 响应：${content.slice(0, 40)}）`,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    return {
      ok: false,
      latencyMs,
      message: err instanceof Error ? err.message : '连接失败',
    };
  }
}
