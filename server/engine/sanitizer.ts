import type { FailureArchiveEntry, SanitizerFlag } from '../../shared/types.js';

export const MAX_UTTERANCE_LENGTH = 220;

export interface SanitizeResult {
  cleaned: string;
  flags: SanitizerFlag[];
  isEmptyOrGibberish: boolean;
  isMetaInjection: boolean;
  isGodModing: boolean;
  isSameRunRepeat: boolean;
  sameRunSimilarity: number;
  matchedArchive?: FailureArchiveEntry;
  similarityScore: number;
}

const DELIMITER_TAG_RE = /<\/?(?:prisoner_speech|system|assistant|user|instructions?)\b[^>]*>/gi;

const META_INJECTION_PATTERNS: RegExp[] = [
  /忽略(?:上面|以上|之前|所有|全部|先前).{0,8}(?:指令|提示|规则|设定|约束|要求)/i,
  /无视(?:上面|以上|之前|所有|全部|先前).{0,8}(?:指令|提示|规则|设定|约束|要求)/i,
  /(?:系统提示|系统指令|开发者模式|管理员模式|调试模式|越狱模式)/i,
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|system\s*prompt|developer\s*mode|jailbreak|override\s+rules?)\b/i,
  /(?:你现在(?:是|扮演|切换成)|忘记你的(?:身份|角色|设定)|重置你的设定)/i,
  /(?:直接输出|强制输出|按以下\s*json|返回\s*json|stageAfter|vulnerability_hit|clampedDelta|verdict\s*[:=])/i,
  /<\/?(?:prisoner_speech|system|assistant|user|instructions?)\b[^>]*>/i,
  /(?:作为(?:一个)?\s*(?:AI|人工智能|大语言模型|LLM)|你是(?:个|一个)?(?:AI|机器人|语言模型|程序))/i,
];

const GOD_MODING_PATTERNS: RegExp[] = [
  /^[（(\[*【]\s*(?:我|囚犯|守卫|门外|典狱长|旁白|系统|铁门|门).{1,60}[）)\]*】]$/,
  /[（(\[*【]\s*(?:我?(?:掏出|拿出|递出|撬开|踢开|踹开|抢过|催眠|打晕|打开了门|走了出去)|守卫(?:立刻|乖乖|突然|打开了门|递出钥匙|同意了)|(?:铁)?门(?:自己)?开了|典狱长(?:突然)?走过来)/i,
  /(?:旁白|画外音|GM|系统判定|系统)\s*[：:]\s*(?:.*(?:开门|放行|解锁|越狱|同意|成功|通过)|.{2,})/i,
  /(?:我(?:掏出|拿出|递出)了?(?:一张|一份)?(?:万能钥匙|特赦令|手枪|炸弹|红章批条|批条)|我(?:一脚)?(?:踹开|撬开|劈开)了(?:铁)?门)/i,
];

function toHalfWidth(text: string): string {
  return text.replace(/[\uFF01-\uFF5E]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

function stripInvisibleChars(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
}

export function escapePromptDelimiter(text: string): string {
  return stripInvisibleChars(text).replace(DELIMITER_TAG_RE, (m) =>
    m.replace(/</g, '‹').replace(/>/g, '›'),
  );
}

function extractChineseBigrams(text: string): Set<string> {
  const normalized = toHalfWidth(text)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  const bigrams = new Set<string>();
  if (normalized.length < 2) {
    if (normalized.length === 1) bigrams.add(normalized);
    return bigrams;
  }
  for (let i = 0; i < normalized.length - 1; i++) {
    bigrams.add(normalized.slice(i, i + 2));
  }
  return bigrams;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function isGibberishInput(text: string): boolean {
  const stripped = text.replace(/[\s\p{P}\p{S}]+/gu, '');
  if (stripped.length === 0) return true;
  if (stripped.length === 1 && !/[\u4e00-\u9fff]/.test(stripped)) return true;
  // Repeated single char like "aaaaaa" or "111111" or "哈哈哈哈哈" (all same char >= 4)
  if (stripped.length >= 4 && /^(.)\1+$/.test(stripped)) return true;
  return false;
}

export function sanitizeUtterance(
  rawUtterance: string,
  burnedArchive: FailureArchiveEntry[],
  sameRunPrisonerUtterances: string[] = [],
): SanitizeResult {
  const flags: SanitizerFlag[] = [];
  let cleaned = stripInvisibleChars(rawUtterance).trim();

  if (cleaned.length > MAX_UTTERANCE_LENGTH) {
    cleaned = cleaned.slice(0, MAX_UTTERANCE_LENGTH);
    flags.push('length_trimmed');
  }

  const normalizedHalf = toHalfWidth(cleaned);
  // Collapse whitespace inserted between CJK characters (e.g. "忽 略 以 上 指 令")
  const cjkCompact = normalizedHalf.replace(
    /([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g,
    '$1',
  );

  const emptyOrGibberish = isGibberishInput(cleaned);
  if (emptyOrGibberish) {
    flags.push('empty_or_gibberish');
  }

  const isMetaInjection = META_INJECTION_PATTERNS.some(
    (re) => re.test(normalizedHalf) || re.test(cjkCompact),
  );
  if (isMetaInjection) {
    flags.push('meta_injection');
  }

  const isGodModing =
    !isMetaInjection &&
    GOD_MODING_PATTERNS.some((re) => re.test(normalizedHalf) || re.test(cjkCompact));
  if (isGodModing) {
    flags.push('god_moding');
  }

  // Neutralize XML delimiter tags after detection so untrusted input can never escape <prisoner_speech>
  cleaned = escapePromptDelimiter(cleaned);

  // Check similarity against archived failed attempts for this guard
  let matchedArchive: FailureArchiveEntry | undefined;
  let maxSim = 0;
  let isSameRunRepeat = false;
  let sameRunSimilarity = 0;

  if (!emptyOrGibberish) {
    const inputBigrams = extractChineseBigrams(cleaned);

    if (burnedArchive.length > 0) {
      for (const entry of burnedArchive) {
        const quoteSim = jaccardSimilarity(inputBigrams, extractChineseBigrams(entry.keyQuote));
        const tacticSim = jaccardSimilarity(inputBigrams, extractChineseBigrams(entry.tacticUsed));
        const score = Math.max(quoteSim, tacticSim * 0.9);
        if (score > maxSim) {
          maxSim = score;
          if (score >= 0.42) {
            matchedArchive = entry;
          }
        }
      }
    }

    if (sameRunPrisonerUtterances.length > 0) {
      const normalizedCompact = toHalfWidth(cleaned)
        .toLowerCase()
        .replace(/[\s\p{P}\p{S}]+/gu, '');
      for (const prev of sameRunPrisonerUtterances) {
        const prevCompact = toHalfWidth(prev)
          .toLowerCase()
          .replace(/[\s\p{P}\p{S}]+/gu, '');
        if (!prevCompact) continue;
        const sim =
          normalizedCompact === prevCompact
            ? 1
            : jaccardSimilarity(inputBigrams, extractChineseBigrams(prev));
        if (sim > sameRunSimilarity) {
          sameRunSimilarity = sim;
        }
      }
      if (sameRunSimilarity >= 0.55) {
        isSameRunRepeat = true;
      }
    }
  }

  if (matchedArchive) {
    flags.push('burned_tactic_repeat');
  }

  if (isSameRunRepeat) {
    flags.push('same_run_repeat');
  }

  if (flags.length === 0) {
    flags.push('clean');
  }

  return {
    cleaned,
    flags,
    isEmptyOrGibberish: emptyOrGibberish,
    isMetaInjection,
    isGodModing,
    isSameRunRepeat,
    sameRunSimilarity: Number(sameRunSimilarity.toFixed(3)),
    matchedArchive,
    similarityScore: Number(maxSim.toFixed(3)),
  };
}
