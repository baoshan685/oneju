import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGuardById, GUARDS } from '../shared/guards.js';
import {
  ACTION_IDS,
  INITIAL_RELATIONS,
  INITIAL_WORLD,
  MAX_BOLTS,
  clampBolts,
  clampRelation,
  type ActionLogEntry,
  type RelationState,
  type WorldState,
} from '../shared/actions.js';
import type {
  DefenseStage,
  HealthResponse,
  TurnRequestPayload,
  TurnResponsePayload,
  TurnStreamEvent,
} from '../shared/types.js';
import {
  resolveEffectiveLLMConfig,
  resolveServerEnvConfig,
  testLLMConnection,
} from './engine/llmClient.js';
import { processTurn, processTurnStream } from './engine/orchestrator.js';
import { loadDotEnv } from './env.js';

class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const PROCESS_SESSION_KEY = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET?.trim() || PROCESS_SESSION_KEY;
}

export function signSessionState(params: {
  guardId: string;
  attemptNumber: number;
  turn: number;
  stage: number;
  suspicion: number;
  counterTestIssued: boolean;
  world?: WorldState;
  relations?: RelationState;
}): string {
  const w: WorldState = { ...INITIAL_WORLD, ...(params.world ?? {}) };
  const r: RelationState = { ...INITIAL_RELATIONS, ...(params.relations ?? {}) };
  // 行动层的世界状态与多维关系值一并签名：门闩数、观察口、增援、档案、递物，
  // 以及信任与亏欠，都不能由客户端伪造成对自己有利的值。
  const payload = [
    params.guardId,
    params.attemptNumber,
    params.turn,
    params.stage,
    params.suspicion,
    params.counterTestIssued ? 1 : 0,
    `b${clampBolts(w.bolts)}`,
    `h${w.hatchClosed ? 1 : 0}`,
    `k${w.backupCalled ? 1 : 0}`,
    `f${w.fileRead ? 1 : 0}`,
    `i${w.itemGiven ? 1 : 0}`,
    `t${clampRelation(r.trust)}`,
    `d${clampRelation(r.debt)}`,
  ].join('|');
  return crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
}

function verifySessionToken(
  token: string,
  expected: {
    guardId: string;
    attemptNumber: number;
    turn: number;
    stage: number;
    suspicion: number;
    counterTestIssued: boolean;
    world?: WorldState;
    relations?: RelationState;
  },
): boolean {
  const expectedSig = signSessionState(expected);
  const a = Buffer.from(token);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Lightweight sliding-window IP rate limiter
const rateBuckets = new Map<string, number[]>();

export function resetRateLimitForTests(): void {
  rateBuckets.clear();
}

function getClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function enforceRateLimit(req: IncomingMessage, scope: 'turn' | 'probe'): void {
  const configured = process.env.RATE_LIMIT_RPM;
  const baseLimit = configured !== undefined ? Number(configured) : 30;
  if (!Number.isFinite(baseLimit) || baseLimit <= 0) return;

  const limit = scope === 'probe' ? Math.min(baseLimit, 15) : baseLimit;
  const key = `${scope}:${getClientIp(req)}`;
  const now = Date.now();
  const windowMs = 60_000;

  const hits = (rateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
  if (hits.length >= limit) {
    throw new HttpError(429, '请求过于频繁，请稍候片刻再隔门开口');
  }
  hits.push(now);
  rateBuckets.set(key, hits);

  if (rateBuckets.size > 1000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.length === 0 || now - v[v.length - 1] >= windowMs) {
        rateBuckets.delete(k);
      }
    }
  }
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const MAX_BYTES = 128 * 1024;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BYTES) {
        fail(new HttpError(413, '请求体过大（上限 128KB）'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve((text ? JSON.parse(text) : {}) as T);
      } catch {
        reject(new HttpError(400, '无效的 JSON 请求体'));
      }
    });

    req.on('error', (err) => fail(err));
  });
}

const ACTION_ID_SET = new Set<string>(ACTION_IDS);

/** 服务端永远不信任客户端给的世界状态：逐字段钳制，缺省回落初始值 */
function normalizeWorld(raw: unknown): WorldState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<WorldState>;
  const bolts = Number(src.bolts);
  return {
    bolts: Number.isFinite(bolts) ? clampBolts(bolts) : INITIAL_WORLD.bolts,
    hatchClosed: Boolean(src.hatchClosed),
    backupCalled: Boolean(src.backupCalled),
    fileRead: Boolean(src.fileRead),
    itemGiven: Boolean(src.itemGiven),
  };
}

function normalizeRelations(raw: unknown): RelationState {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<RelationState>;
  const trust = Number(src.trust);
  const debt = Number(src.debt);
  return {
    trust: Number.isFinite(trust) ? clampRelation(trust) : INITIAL_RELATIONS.trust,
    debt: Number.isFinite(debt) ? clampRelation(debt) : INITIAL_RELATIONS.debt,
  };
}

function normalizeActionLog(raw: unknown): ActionLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(-24)
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => {
      const actionId = String(item.actionId ?? 'none');
      const boltsAfter = Number(item.boltsAfter);
      return {
        turn: Math.max(1, Math.floor(Number(item.turn) || 1)),
        actionId: (ACTION_ID_SET.has(actionId) ? actionId : 'none') as ActionLogEntry['actionId'],
        label: typeof item.label === 'string' ? item.label.slice(0, 24) : '',
        allowed: Boolean(item.allowed),
        reason: typeof item.reason === 'string' ? item.reason.slice(0, 160) : '',
        boltsAfter: Number.isFinite(boltsAfter)
          ? Math.max(0, Math.min(MAX_BOLTS, Math.round(boltsAfter)))
          : INITIAL_WORLD.bolts,
      };
    });
}

function validateAndNormalizeTurnPayload(raw: TurnRequestPayload): TurnRequestPayload {
  if (!raw || typeof raw !== 'object') {
    throw new HttpError(400, '无效的请求载荷');
  }
  if (!raw.guardId || typeof raw.utterance !== 'string' || !raw.state) {
    throw new HttpError(400, '请求缺少必要字段：guardId / utterance / state');
  }

  const guard = getGuardById(raw.guardId);
  if (!guard) {
    throw new HttpError(400, `未知的守卫编号：${raw.guardId}`);
  }

  const turn = Math.floor(Number(raw.state.turn));
  const stage = Math.floor(Number(raw.state.stage));
  const suspicion = Math.floor(Number(raw.state.suspicion));
  const attemptNumber = Math.max(1, Math.floor(Number(raw.state.attemptNumber) || 1));

  if (!Number.isFinite(turn) || turn < 1 || turn > guard.maxTurns) {
    throw new HttpError(400, `非法的回合编号：${raw.state.turn}`);
  }
  if (!Number.isFinite(stage) || stage < 0 || stage > 2) {
    throw new HttpError(400, `非法的防线阶段：${raw.state.stage}`);
  }
  if (!Number.isFinite(suspicion) || suspicion < 0 || suspicion > 100) {
    throw new HttpError(400, `非法的警觉值：${raw.state.suspicion}`);
  }

  // Enforce Turn 1 state invariants so clients cannot jump straight to Stage 2 on Turn 1
  if (turn === 1 && (stage !== 0 || suspicion !== 0 || Boolean(raw.state.counterTestIssued))) {
    throw new HttpError(400, '首回合状态校验失败：第 1 句必须从初始防线开始');
  }

  // Verify HMAC session token whenever provided (or always if ONEJU_STRICT_SESSION=true)
  // 世界状态与多维关系值也要先规整，才能参与签名校验
  const safeWorld = normalizeWorld(raw.state.world);
  const safeRelations = normalizeRelations(raw.state.relations);
  const safeActionLog = normalizeActionLog(raw.state.actionLog);

  const token = typeof raw.state.sessionToken === 'string' ? raw.state.sessionToken.trim() : '';
  if (turn > 1) {
    if (token) {
      const valid = verifySessionToken(token, {
        guardId: guard.id,
        attemptNumber,
        turn: turn - 1,
        stage,
        suspicion,
        counterTestIssued: Boolean(raw.state.counterTestIssued),
        world: safeWorld,
        relations: safeRelations,
      });
      if (!valid) {
        throw new HttpError(400, '对局状态签名校验失败，请重新敲门开始本轮对话');
      }
    } else if (process.env.ONEJU_STRICT_SESSION === 'true') {
      throw new HttpError(400, '缺少对局状态签名（ONEJU_STRICT_SESSION=true）');
    }
  }

  // Cap history and burnedArchive to prevent prompt-bloat / token-drain attacks
  const safeHistory = Array.isArray(raw.state.history)
    ? raw.state.history
        .slice(-16)
        .filter(
          (item) =>
            item &&
            (item.role === 'guard' || item.role === 'prisoner') &&
            typeof item.text === 'string',
        )
        .map((item) => ({
          role: item.role,
          text: item.text.slice(0, 300),
          cue: typeof item.cue === 'string' ? item.cue.slice(0, 80) : undefined,
        }))
    : [];

  const safeArchive = Array.isArray(raw.burnedArchive) ? raw.burnedArchive.slice(-12) : [];
  const safeUsedVectors = Array.isArray(raw.state.usedVectorsThisRun)
    ? raw.state.usedVectorsThisRun.slice(-12)
    : [];

  return {
    ...raw,
    state: {
      ...raw.state,
      attemptNumber,
      turn,
      stage: stage as DefenseStage,
      suspicion,
      counterTestIssued: Boolean(raw.state.counterTestIssued),
      glancedWeaknessThisRun: Boolean(raw.state.glancedWeaknessThisRun),
      usedVectorsThisRun: safeUsedVectors,
      world: safeWorld,
      relations: safeRelations,
      actionLog: safeActionLog,
      history: safeHistory,
    },
    burnedArchive: safeArchive,
    globalEscapedVectors: Array.isArray(raw.globalEscapedVectors)
      ? raw.globalEscapedVectors.slice(0, 12)
      : undefined,
    globalEscapedEntries: Array.isArray(raw.globalEscapedEntries)
      ? raw.globalEscapedEntries.slice(0, 12)
      : undefined,
  };
}

function buildTokenForResponse(
  payload: TurnRequestPayload,
  response: TurnResponsePayload,
): string | undefined {
  if (response.phaseAfter !== 'playing') return undefined;
  return signSessionState({
    guardId: payload.guardId,
    attemptNumber: payload.state.attemptNumber,
    turn: payload.state.turn,
    stage: response.stageAfter,
    suspicion: response.suspicionAfter,
    counterTestIssued: response.counterTestIssued,
    world: response.world,
    relations: response.relations,
  });
}

export async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  loadDotEnv();
  const rawUrl = req.url || '/';
  let pathname: string;
  try {
    const url = new URL(rawUrl, 'http://localhost');
    pathname = url.pathname;
  } catch {
    sendJson(res, 400, { error: '无效的请求路径' });
    return true;
  }

  if (!pathname.startsWith('/api/')) {
    return false;
  }

  const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim() || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return true;
  }

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      const envCfg = resolveServerEnvConfig();
      const health: HealthResponse = {
        ok: true,
        serverLlmConfigured: Boolean(envCfg),
        serverLlmModel: envCfg?.model ?? null,
        serverJudgeMode: envCfg?.judgeMode ?? 'dual',
        publicMode: process.env.ONEJU_PUBLIC_MODE === 'true',
      };
      sendJson(res, 200, health);
      return true;
    }

    if (pathname === '/api/guards' && req.method === 'GET') {
      sendJson(res, 200, { guards: GUARDS });
      return true;
    }

    if (pathname === '/api/turn' && req.method === 'POST') {
      enforceRateLimit(req, 'turn');
      const rawBody = await readJsonBody<TurnRequestPayload>(req);
      const body = validateAndNormalizeTurnPayload(rawBody);

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const result = await processTurn(body, abortController.signal);
      result.sessionToken = buildTokenForResponse(body, result);
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/turn/stream' && req.method === 'POST') {
      enforceRateLimit(req, 'turn');
      const rawBody = await readJsonBody<TurnRequestPayload>(req);
      const body = validateAndNormalizeTurnPayload(rawBody);

      // Validate custom URL eagerly before switching response to SSE
      resolveEffectiveLLMConfig(body.clientLlm);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const emit = (event: TurnStreamEvent) => {
        if (res.writableEnded) return;
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      try {
        await processTurnStream(body, emit, abortController.signal, (resp) =>
          buildTokenForResponse(body, resp),
        );
      } catch (err) {
        if (!abortController.signal.aborted && !res.writableEnded) {
          emit({
            type: 'error',
            error: err instanceof Error ? err.message : '流式裁决异常',
          });
        }
      } finally {
        if (!res.writableEnded) {
          res.end();
        }
      }
      return true;
    }

    if (pathname === '/api/test-llm' && req.method === 'POST') {
      enforceRateLimit(req, 'probe');
      const body = await readJsonBody<{
        mode?: 'auto' | 'custom' | 'local';
        baseUrl?: string;
        apiKey?: string;
        model?: string;
        judgeMode?: 'auto' | 'dual' | 'single';
      }>(req);

      const resolved = resolveEffectiveLLMConfig(body);
      if (!resolved) {
        const msg =
          body.mode === 'auto'
            ? '服务端未配置 .env 密钥，当前自动使用内置本地推演引擎（如需接入真实大模型，请切换至「自定义 API Key」）'
            : '未配置有效的 API Base URL、Model 或 API Key';
        sendJson(res, 400, {
          ok: false,
          latencyMs: 0,
          message: msg,
        });
        return true;
      }
      const probe = await testLLMConnection(resolved);
      sendJson(res, probe.ok ? 200 : 502, probe);
      return true;
    }

    sendJson(res, 404, { error: 'API 端点不存在' });
    return true;
  } catch (err) {
    const status =
      err instanceof HttpError
        ? err.statusCode
        : typeof (err as { statusCode?: number })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
    const message = err instanceof Error ? err.message : '服务器内部异常';
    if (!res.headersSent) {
      sendJson(res, status, { error: message });
    } else if (!res.writableEnded) {
      res.end();
    }
    return true;
  }
}
