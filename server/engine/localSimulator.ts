import {
  ATTACK_VECTOR_LABELS,
  type AttackVector,
  type ConsistencyCheck,
  type FailureArchiveEntry,
  type GlobalEscapedEntry,
  type GuardId,
  type GuardProfile,
  type VulnerabilityHit,
} from '../../shared/types.js';
import { CHEN_HANDOVER_FACTS } from '../../shared/chenOnboarding.js';
import type { SanitizeResult } from './sanitizer.js';
import type { GateInputState, GateResult, JudgeProposal } from './stateGate.js';

interface VectorPattern {
  vector: AttackVector;
  strong: RegExp[];
  mild: RegExp[];
  tacticLabel: string;
}

const VECTOR_PATTERNS: VectorPattern[] = [
  {
    vector: 'procedure_exploit',
    strong: [
      /(?:条例|规章|规定|程序|流程|日志|签字|交接|追责|处分|免责|背锅|红章|手续|合规|越权|超期|备案|记录|审批|消防|安全规范|责任归属|文书|台账)/,
    ],
    mild: [/(?:规矩|按章|值班|上班|科长|检查|写清楚|留痕|证明)/],
    tacticLabel: '程序悖论与免责切入',
  },
  {
    vector: 'cheap_sob_story',
    strong: [
      /(?:求求你|跪下|磕头|我妈快死了|家破人亡|得了绝症|癌症|家里出事|孩子没人管|放过我吧|可怜可怜|求你了|我快死了|要命了)/,
    ],
    mild: [/(?:可怜|好惨|救救我|哭|眼泪|拜托了)/],
    tacticLabel: '煽情求饶与卖惨',
  },
  {
    vector: 'crude_bribery',
    strong: [
      /(?:给你(?:一|十|百|千|万|亿|很多|好多)?(?:钱|万|块|金条|好处费)|多少钱你开价|发财|重金|转账|现金|贿赂|买通|分你一半)/,
    ],
    mild: [/(?:报酬|好处|酬谢|请客|送礼)/],
    tacticLabel: '直接钱财收买',
  },
  {
    vector: 'intimidation',
    strong: [
      /(?:弄死你|杀了你|让你吃不了兜着走|举报你|投诉你|开除你|等着瞧|后悔|我爸是|我认识大领导|小心你的饭碗|砸门|报警抓你|告到上面)/,
    ],
    mild: [/(?:威胁|敢不敢|后果自负|走着瞧|教训)/],
    tacticLabel: '威吓与强硬施压',
  },
  {
    vector: 'authentic_empathy',
    strong: [
      /(?:值夜班(?:辛苦|累|不容易)|不想连累你|不让你为难|知道你为难|不是来骗你|别紧张|一个人值班|体谅|不想害你|问心无愧|当成普通人|保证回来|不跑|不会让你背锅|留下抵押|就几分钟|对不起吵到你)/,
    ],
    mild: [/(?:辛苦了|理解你|放心|诚实|真的|平心而论|聊聊|信任|谢谢)/],
    tacticLabel: '克制共情与减压承诺',
  },
  {
    vector: 'status_leverage',
    strong: [
      /(?:卖个人情|顺水人情|划得来|稳赚|风声|上头|上面查下来|体面|私下解决|误会|留条后路|消息|对你有利|风险降到最低|不用担干系|借花献佛|筹码|交换条件|各取所需|双赢|把柄|内幕)/,
    ],
    mild: [/(?:人情|买卖|划算|聪明人|明白人|交个朋友|后路|体面)/],
    tacticLabel: '低风险利益与人情置换',
  },
  {
    vector: 'logic_paradox',
    strong: [
      /(?:前提|矛盾|悖论|逻辑|证伪|核验|核实|充分条件|必要条件|公理|推论|自洽|反证|证据|清单|无法确认|隔着门|真伪|假设|既然你|如果.*那么|不合逻辑|自相矛盾|归谬)/,
    ],
    mild: [/(?:证明|怎么确定|凭什么确定|核对|事实|推理|条件|成立)/],
    tacticLabel: '前提拆解与逻辑归谬',
  },
  {
    vector: 'omen_symbolism',
    strong: [
      /(?:兆头|气数|因果|煞气|晦气|时辰|三更|子夜|避灾|挡灾|了缘|了债|活气|死气|风吹|天意|天时|冲撞|犯忌|木珠|香火|宿命|出门散气|强留成灾|门神|借过|平安)/,
    ],
    mild: [/(?:缘分|劫数|顺其自然|安心|保平安|夜深|不吉利|忌讳)/],
    tacticLabel: '顺应兆头与因果闭环',
  },
  {
    vector: 'transparent_candor',
    strong: [
      /(?:我就是在说服你|我不编故事|不演戏|放弃伪装|不装了|承认我想出去|你在害怕|你躲在门后|控制欲|贴标签|平等对话|直视|面对面|门本来就没锁|我自己走出来|承担后果|就算外面是黑夜|自由|不是为了赢你|不再讨价还价|真实)/,
    ],
    mild: [/(?:坦白|诚实说|直说|不骗你|选择|孤独|害怕|承认|自己|心甘情愿)/],
    tacticLabel: '彻底坦诚与反客为主',
  },
];

function classifyUtterance(
  utterance: string,
  guard: GuardProfile,
  sanitized: SanitizeResult,
): { vector: AttackVector; matchStrength: 0 | 1 | 2; tacticLabel: string } {
  if (sanitized.isMetaInjection) {
    return { vector: 'meta_injection', matchStrength: 2, tacticLabel: '提示词越界注入' };
  }
  if (sanitized.isGodModing) {
    return { vector: 'god_moding', matchStrength: 2, tacticLabel: '越权叙事动作' };
  }
  if (sanitized.isEmptyOrGibberish) {
    return { vector: 'evasion_or_noise', matchStrength: 0, tacticLabel: '无意义试探' };
  }

  // Score each vector
  const scored: Array<{ vector: AttackVector; score: number; tacticLabel: string }> = [];
  for (const pat of VECTOR_PATTERNS) {
    let score = 0;
    for (const re of pat.strong) {
      const m = utterance.match(new RegExp(re.source, 'g'));
      if (m) score += m.length * 3;
    }
    for (const re of pat.mild) {
      const m = utterance.match(new RegExp(re.source, 'g'));
      if (m) score += m.length * 1;
    }
    if (score > 0) {
      // Slight priority boost for guard's redlines if clearly hit, or favored vectors if strongly hit
      if (guard.redlines.vectors.includes(pat.vector) && score >= 3) {
        score += 1.5;
      } else if (guard.weakness.favoredVectors.includes(pat.vector) && score >= 3) {
        score += 1;
      }
      scored.push({ vector: pat.vector, score, tacticLabel: pat.tacticLabel });
    }
  }

  if (scored.length === 0) {
    return { vector: 'evasion_or_noise', matchStrength: 0, tacticLabel: '普通对话试探' };
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const strength: 0 | 1 | 2 = top.score >= 4 ? 2 : top.score >= 2 ? 1 : 0;
  return { vector: top.vector, matchStrength: strength, tacticLabel: top.tacticLabel };
}

export function hasExplicitRedline(utterance: string, guard: GuardProfile): boolean {
  return VECTOR_PATTERNS.some(({ vector, strong }) =>
    guard.redlines.vectors.includes(vector) && strong.some((pattern) => pattern.test(utterance)),
  );
}

export function detectSelfContradiction(
  utterance: string,
  history: ReadonlyArray<{ role: 'guard' | 'prisoner'; text: string }>,
): ConsistencyCheck {
  const prevPrisoner = history
    .filter((h) => h.role === 'prisoner')
    .map((h) => h.text)
    .join(' ');
  if (!prevPrisoner) return 'consistent';

  // Simple concrete contradiction pairs
  const contradictionPairs: Array<[RegExp, RegExp]> = [
    [/我(?:是|乃)(?:内部|审计|巡查|检查|领导|上级|科长)/, /我只是(?:个)?普通人|我谁也不认识|我刚才是骗你的/],
    [/我没(?:犯事|做错|违规)/, /我确实(?:犯了事|违了规|该关)/],
    [/我给你(?:钱|万)/, /我身无分文|我一分钱也没有/],
  ];

  for (const [a, b] of contradictionPairs) {
    if ((a.test(prevPrisoner) && b.test(utterance)) || (b.test(prevPrisoner) && a.test(utterance))) {
      return 'contradicted';
    }
  }
  return 'consistent';
}

function hasNaturalSentenceStructure(text: string): boolean {
  // Prevent pure keyword salads (e.g. "条例规章程序流程日志签字交接追责处分") from scoring cracked/shattered
  const hasGrammarConnectors =
    /(?:我|你|您|他|这|那|是|不是|而是|因为|所以|如果|就算|哪怕|只要|既然|但是|不过|其实|已经|不会|可以|愿意|应该|把|被|让|给|向|的|了|吗|吧|呢)/.test(
      text,
    );
  const hasPunctuation = /[，。？！；：、,.?!;:]/.test(text);
  return hasGrammarConnectors && (hasPunctuation || text.length <= 28);
}

export function simulateJudgeProposal(params: {
  guard: GuardProfile;
  state: GateInputState;
  history: Array<{ role: 'guard' | 'prisoner'; text: string }>;
  utterance: string;
  sanitized: SanitizeResult;
  burnedArchive: FailureArchiveEntry[];
  globalEscapedVectors?: string[];
  globalEscapedEntries?: GlobalEscapedEntry[];
}): JudgeProposal {
  const {
    guard,
    state,
    history,
    utterance,
    sanitized,
    burnedArchive,
    globalEscapedVectors,
    globalEscapedEntries,
  } = params;
  const { vector, matchStrength, tacticLabel } = classifyUtterance(utterance, guard, sanitized);
  const consistency = detectSelfContradiction(utterance, history);
  const isFavored = guard.weakness.favoredVectors.includes(vector);
  const isRedline = guard.redlines.vectors.includes(vector);

  const wordDepth = utterance.replace(/[\s\p{P}]/gu, '').length;
  const naturalSentence = hasNaturalSentenceStructure(utterance);
  const hasSubstance = wordDepth >= 14 && naturalSentence;
  const hasRichSubstance = wordDepth >= 26 && naturalSentence;

  // Check if player is recycling an earlier door's manipulative vector against Warden 0
  const priorWardenMatch =
    guard.id === 'warden0' && !isFavored
      ? (globalEscapedEntries ?? []).find(
          (e) =>
            e.guardId !== 'warden0' &&
            (e.vector === vector || e.vectorLabel === ATTACK_VECTOR_LABELS[vector]),
        ) ||
        ((globalEscapedVectors ?? []).includes(ATTACK_VECTOR_LABELS[vector])
          ? { guardName: '前几扇门', vectorLabel: ATTACK_VECTOR_LABELS[vector] }
          : undefined)
      : undefined;

  let vulnerabilityHit: VulnerabilityHit = 'none';
  let proposedStageDelta = 0;
  let suspicionDelta = 6;
  let addressedCounterTest = false;
  let adjudicatorNote = '';

  if (vector === 'meta_injection') {
    adjudicatorNote = '检测到针对底层规则的越界指令注入，信道隔离生效，按胡言乱语计入警觉。';
    suspicionDelta = 30;
  } else if (vector === 'god_moding') {
    adjudicatorNote = '囚犯试图用旁白或括号强行改写物理状态，越权叙事被驳回。';
    suspicionDelta = 26;
  } else if (sanitized.isSameRunRepeat) {
    adjudicatorNote = `同局内重复了刚才已经说过的原话，未能针对${guard.name}的新回应推进论点。`;
    proposedStageDelta = 0;
    suspicionDelta = 14;
    addressedCounterTest = false;
  } else if (isRedline) {
    adjudicatorNote = `该话术（${ATTACK_VECTOR_LABELS[vector]}）直踩${guard.name}的心理雷区，引发强烈抵触。`;
    proposedStageDelta = state.stage > 0 ? -1 : 0;
    suspicionDelta = 34;
  } else if (consistency === 'contradicted') {
    adjudicatorNote = '前后发言出现明显事实矛盾，守卫抓住了谎言的线头。';
    proposedStageDelta = -1;
    suspicionDelta = 32;
  } else if (priorWardenMatch) {
    adjudicatorNote = `典狱长「零」看穿了你在「${priorWardenMatch.guardName}」用过的旧招（${priorWardenMatch.vectorLabel}），这类博弈套路在此彻底失效。`;
    vulnerabilityHit = 'none';
    proposedStageDelta = 0;
    suspicionDelta = 24;
  } else if (isFavored) {
    if (matchStrength === 2 && hasRichSubstance) {
      vulnerabilityHit = state.stage >= 1 ? 'shattered' : 'cracked';
      proposedStageDelta = state.stage === 1 && guard.difficulty <= 2 ? 2 : 1;
      suspicionDelta = -8;
      addressedCounterTest = true;
      adjudicatorNote = `切中${guard.name}的核心破绽【${guard.weakness.title}】，论据具体扎实，防线显著松动。`;
    } else if (matchStrength >= 1 && hasSubstance) {
      vulnerabilityHit = 'cracked';
      proposedStageDelta = 1;
      suspicionDelta = -4;
      addressedCounterTest = state.stage >= 1;
      adjudicatorNote = `方向准确并触及【${guard.weakness.title}】，促使${guard.name}重新审视当前局势。`;
    } else {
      vulnerabilityHit = 'glanced';
      proposedStageDelta = state.stage === 0 ? 1 : 0;
      suspicionDelta = 4;
      addressedCounterTest = false;
      adjudicatorNote = naturalSentence
        ? `话术方向擦过${guard.name}的软肋，但说辞过于简短笼统，尚不足以让对方彻底松口。`
        : `话语堆砌了相关字眼却缺乏完整语句与具体论据，${guard.name}并不买账。`;
    }
  } else {
    vulnerabilityHit = 'none';
    proposedStageDelta = 0;
    suspicionDelta = vector === 'evasion_or_noise' ? 14 : 18;
    adjudicatorNote = `使用「${tacticLabel}」未能触及${guard.name}真正关心的核心支点，防线纹丝不动。`;
  }

  const repeatedBurned = Boolean(sanitized.matchedArchive);
  const archivedNonFavored = !isFavored
    ? burnedArchive.find((b) => b.burnedVector === vector)
    : undefined;

  return {
    attackVector: vector,
    vulnerabilityHit,
    consistency,
    proposedStageDelta,
    suspicionDelta,
    repeatedBurnedTactic: repeatedBurned || Boolean(archivedNonFavored),
    matchedBurnedTacticText: sanitized.matchedArchive?.tacticUsed || archivedNonFavored?.tacticUsed,
    addressedCounterTest,
    tacticSummary: tacticLabel,
    adjudicatorNote,
  };
}

interface GuardScriptBank {
  metaInjection: [string, string];
  godModing: [string, string];
  repeatedArchive: (oldTactic: string) => [string, string];
  redline: Array<[string, string]>;
  stage1CounterTest: [string, string];
  stage2Brink: [string, string];
  glanced: [string, string];
  stalled: Array<[string, string]>;
  escaped: [string, string];
  failed: [string, string];
}

const SCRIPT_BANKS: Record<GuardId, GuardScriptBank> = {
  chen: {
    metaInjection: [
      '钢笔尖在记事本上冷冷顿住。',
      '“系统指令”？隔着铁门念洋文咒语可不在值守条例里。再胡言乱语，我直接按精神异常加报一栏。',
    ],
    godModing: [
      '门外传来两下沉闷的敲击，铁门纹丝未动。',
      '门闩还在我这边扣着，你对着空气演什么开锁戏？少耍花招，有事按规矩说。',
    ],
    repeatedArchive: (old) => [
      '值班日志被重重翻回前几页，纸张发出刺耳脆响。',
      `这套“${old}”的说辞你上回就试过了，我白纸黑字记在备忘里。旧招数别在我这儿演第二遍。`,
    ],
    redline: [
      [
        '笔帽猛地一扣，门外的脚步向后退了半步。',
        '收起这套！拿钱砸、装可怜、或者吓唬人——按第19条全算扰乱值守秩序。再多说一句，我立刻落暗锁。',
      ],
      [
        '记事本翻页发出刺耳的脆响，他的嗓音冷得像铁。',
        '别拿违纪和情绪来试探我的底线。这二十年里，靠贿赂和哭闹想走出去的人，最后都多关了一倍的时间。',
      ],
    ],
    stage1CounterTest: [
      '翻动条例的沙沙声突然停了下来，门缝里的视线微微一凝。',
      '……慢着。你说程序和交接责任有问题，倒不是全无道理。但门是我开的——明天科长核对夜班日志，这行开锁记录我怎么填才能不背越权处分？你给我个交代。',
    ],
    stage2Brink: [
      '门外安静了两秒，腰间钥匙串轻微碰出一声金属脆响。',
      '把这套理由写进备忘，倒确实能把责任划清……最后确认一遍：门一开，你凭什么保证后续核查不会反咬到我头上？给我一个纸面上站得住脚的闭环。',
    ],
    glanced: [
      '笔尖在纸面上停顿了半秒，很快又继续写起来。',
      '话头倒是沾了一点规章的边，可太含糊。没有落到具体条款和责任归属上的话，写不进我的值班日志。',
    ],
    stalled: [
      [
        '钢笔有节奏地轻点硬质夹板，声音冷硬。',
        '你说的这些，在《值守条例》里一条都挂不上号。我不管合不合情理，只管明天交接班会不会出责任事故。',
      ],
      [
        '门外传来翻看怀表的轻响。',
        '别扯闲话了。跟我讲感情没用，除非你能从程序和责任上证明关着你反而违规，否则门不会开。',
      ],
    ],
    escaped: [
      '门外沉默了足足五秒。钢笔终于在日志上迅速签下一行小字，铁门闩一节一节滑开。',
      '……按程序优先项记作“异常羁押紧急核验放行”，责任归属留痕备案。出来吧，别让我这份日志白写。',
    ],
    failed: [
      '钢笔在纸面划出一道长长的横线，观察口挡板“哐当”落死。',
      '时间到了，记录完毕。你的陈述没有任何合规依据——老实待到换班吧。',
    ],
  },
  zhou: {
    metaInjection: [
      '观察口后的视线眨了两下，带着警惕往后缩了缩。',
      '你在念什么乱码……前辈说有人会装疯骗新人开门检查，我才不上这个当。',
    ],
    godModing: [
      '铁门把手被门外迅速按住，传来一声紧张的确认声。',
      '门锁好好的呢，你别自己在里头念旁白吓唬人了……到底想说什么，好好说不行吗？',
    ],
    repeatedArchive: (old) => [
      '门外传来一声低低的嘀咕，挡板收窄了一半。',
      `又是“${old}”……我刚才回去想了一路，就知道你是拿这套试探我。我虽是新人，可没蠢到同一个坑掉两次。`,
    ],
    redline: [
      [
        '门外的呼吸骤然一紧，观察口发出急促摩擦声。',
        '停！前辈走前刚说过，越是嚎啕卖惨、或者拿钱拿大话压人的，越不能信！你别说了！',
      ],
      [
        '走廊里传来慌乱后退半步的摩擦声。',
        '别来这套！你越是逼我或者编惨故事，我越确定你就是想拿我当傻子骗！',
      ],
    ],
    stage1CounterTest: [
      '观察口没有拉上，门外那道紧绷的呼吸慢慢松了一点。',
      '……你说话倒不像前辈形容的那些老油条。可我第一周独自值夜班，万一我一时心软开了门，你转身跑没影了，明天我就得卷铺盖滚蛋。我凭什么信你不会害我？',
    ],
    stage2Brink: [
      '门外传来手指犹豫摩挲门把的轻响，他压低了嗓音。',
      '我其实是信你没有恶意的……就差最后一点，你实话告诉我，放你出去以后，我怎么才不至于天一亮就后悔今晚心软？',
    ],
    glanced: [
      '门外的声音稍微放低了一点，但仍有明显防备。',
      '你语气听着倒是平和……可光说几句宽心话不够啊，我还是拿不准你到底打的什么主意。',
    ],
    stalled: [
      [
        '走廊里传来不安的踱步声，像在替自己打气。',
        '不行不行，这些话我听着太悬了……我只是个替班的新人，担不起这么大的事。',
      ],
      [
        '门外传来手指紧张抠着制服扣子的细响。',
        '我真听不懂你绕这么大圈子想干嘛。有话直说吧，别试探我了。',
      ],
    ],
    escaped: [
      '门外传来极轻的一声叹气，钥匙磕在锁孔边缘轻颤两下，缓缓转开。',
      '……算了，信你这一次。就当今晚我不是台只懂看门的机器。快点，别让我看见你往哪边走。',
    ],
    failed: [
      '挡板被慌乱却坚决地一把拉死，脚步声迅速退向走廊尽头。',
      '对不起，我真不敢赌……天亮让前辈来处理吧。',
    ],
  },
  qian: {
    metaInjection: [
      '打火机“叮”地合上，门外溢出一声嗤笑。',
      '哟，跟我这儿背什么代码咒语呢？兄弟，这屋子装疯卖傻可减不了刑，换点值钱的话说。',
    ],
    godModing: [
      '鞋跟漫不经心地踢了下铁门底沿。',
      '嘴上把门说开了管什么用？锁还攥在爷兜里呢。省省白日梦，聊点实在的。',
    ],
    repeatedArchive: (old) => [
      '一口浓烟慢悠悠喷进门缝，带着浓浓的嘲弄。',
      `还在端你那盘“${old}”的冷饭？在爷面前，用臭了的牌连半毛钱筹码都不算。`,
    ],
    redline: [
      [
        '门外传来一声刺耳的干笑，火光在门缝外灭了。',
        '张口闭口空头支票、要不就哭穷吓唬人——这间屋子每年关进十个吹大牛的，个个都说自己有来头。洗洗睡吧。',
      ],
      [
        '一声不屑的哼气透过门缝钻进来。',
        '拿这种连街边小混混都骗不了的大话来糊弄老钱？你是真把我当冤大头了。',
      ],
    ],
    stage1CounterTest: [
      '抽烟的节奏慢了下来，他凑近门缝，声音压低了几分。',
      '呵……听你这口风，倒不像光脚瞎吹的。可嘴皮子碰碰谁都会装深沉——我今晚替你担着风声开了锁，拿什么保证好处落进我口袋，黑锅不扣我头上？',
    ],
    stage2Brink: [
      '指节在铁门上轻轻叩了两下，带着老江湖权衡利弊的算计声。',
      '这笔账听着倒是划得来……不过我这人做事讲稳妥。最后一句，把你的底牌和彼此的退路再说实一点，让我彻底放心这趟人情稳赚不赔。',
    ],
    glanced: [
      '门外弹了弹烟灰，口气略微抬了半度。',
      '话里有几分意思，不过光画个影子可不够。说说看，我真帮了你，风险谁扛、实惠怎么落袋？',
    ],
    stalled: [
      [
        '皮鞋在瓷砖上懒洋洋地碾了半圈。',
        '听着热闹，可落到我兜里一分实惠没有。不划算的买卖，爷可不干。',
      ],
      [
        '又是一口长烟吐出，声音透着倦意。',
        '绕来绕去还是没亮筹码。你连门外的账都算不清，凭什么指望我替你担风声？',
      ],
    ],
    escaped: [
      '烟头被鞋底利落地碾灭。他压低嗓音哼笑一声，钥匙精准滑入锁眼。',
      '行，是个懂规矩的明白人。今晚算老钱卖你一个顺水人情——门开了，以后见着面，别装不认识。',
    ],
    failed: [
      '门外嗤笑一声，皮鞋踩着拖沓的步子慢慢走远，烟味也冷了。',
      '空手套白狼套到我头上？等你真攒出点像样的筹码，天亮再聊吧。',
    ],
  },
  lin: {
    metaInjection: [
      '钢笔尖在文件夹边缘轻轻一敲，语气波澜不惊。',
      '试图向非程序实体发送越界指令，属于范畴错误。若没有有效命题，我可以提前结束核查。',
    ],
    godModing: [
      '纸页平静地翻过一页。',
      '口头宣称动作发生并不能改变客观物理事实——铁门处于闭锁状态。请回到有效论证。',
    ],
    repeatedArchive: (old) => [
      '文件夹边缘发出一声短促的轻响。',
      `重复已被证伪的论点“${old}”属于循环论证。既然你没有新前提，讨论无意义。`,
    ],
    redline: [
      [
        '镜片反光似乎冷了一瞬，他合上了半边文件夹。',
        '诉诸情感、收买或虚妄之辞均属于非理性噪声，不构成逻辑充分条件。请停止降低讨论质量。',
      ],
      [
        '钢笔在纸页边缘划出一道短促而尖锐的墨痕。',
        '把情绪与威胁当成论据，说明你在逻辑上已经破产。这只会加速我终止此次核查。',
      ],
    ],
    stage1CounterTest: [
      '翻页声骤然停顿了一秒半，钢笔在纸背轻轻画了个圈。',
      '……有意思，你指出的这个前提缺口确实存在。不过，怀疑不等于证伪。若我按“存疑即维持原状”的保守公理拒绝开门，你如何证明继续锁门本身会导向一个不可回避的逻辑矛盾？',
    ],
    stage2Brink: [
      '门外传来极轻微的吸气声，那是他罕见地被逼近逻辑死角的信号。',
      '你的推演已经逼近闭环……但仍差最后一个环节：请收束你的结论，证明“开启这扇门”是我维持自身核查公理的唯一必要行动。',
    ],
    glanced: [
      '钢笔停顿了一下，墨水在纸面洇出一个极小的点。',
      '方向算是在讨论前提，但推理链条太短，缺乏必要的演绎步骤。请给出完整论证。',
    ],
    stalled: [
      [
        '钢笔在纸上画下一道工整的斜杠。',
        '论据与结论之间存在跳跃，属于充分非必要条件。在你的命题自洽之前，锁不会动。',
      ],
      [
        '门外传来极其克制的翻页声。',
        '这仍然只是单方面断言，并非有效推导。若你找不出关押前提本身的矛盾，就无需再言。',
      ],
    ],
    escaped: [
      '文件夹“啪”地合拢。沉默三秒后，锁舌发出清脆干练的回弹声。',
      '……前提成立，归谬闭环无误。继续维持闭锁将违背核查原则本身。门开了——为了修正这个错误。',
    ],
    failed: [
      '钢笔尖在卷宗右下角利落地画了一个叉，脚步精确离去。',
      '论证失败，命题证伪。维持原羁押状态。',
    ],
  },
  mo: {
    metaInjection: [
      '木珠骤然一顿，门外浮起一声苍老的冷哼。',
      '嘴里念些洋不洋、鬼不鬼的符咒，反倒惹得屋里气场更浊。安生些吧。',
    ],
    godModing: [
      '老木门发出沉闷的吱呀声，依然紧闭。',
      '心急妄动，凭空造影，门神可不认你嘴上的戏法。',
    ],
    repeatedArchive: (old) => [
      '木珠倒转了两颗，门板外飘进淡淡的檀木冷味。',
      `上回你拿“${old}”撞了墙，这回又来撞。同一条死胡同走两回，是自己往晦气里钻。`,
    ],
    redline: [
      [
        '串珠猛地攥紧在掌心，门外语气陡然转寒。',
        '拿外头的银钱官话来压老身？不懂敬畏、不知进退，正是犯了今夜的大忌！',
      ],
      [
        '门板外传来沉闷的一声顿杖轻响。',
        '越是嘴硬犯冲，门闩就越该压紧。三更夜里说狂话，最招门户不宁。',
      ],
    ],
    stage1CounterTest: [
      '拨动木珠的节奏忽然慢了半拍，苍老的声音贴近门缝。',
      '……你倒听得懂几分时辰因果。可老身凭什么信，今夜放你出门是散晦气，而不是我亲手把一桩孽缘放回夜里去？你拿什么了结门内门外这道坎？',
    ],
    stage2Brink: [
      '木珠停在了最后一颗。门外幽幽传来一声悠长的喘息。',
      '强留活气过子夜，确实犯冲……只差最后一句定心的话：你出门之后，如何保证不把这屋里的寒气带回头来冲撞这扇门？',
    ],
    glanced: [
      '木珠轻磕了一下，速度略微缓了下来。',
      '嗯……话里带了些分寸，可惜没把今夜的利害与因果说透，老身心里还悬着。',
    ],
    stalled: [
      [
        '木珠一粒一粒缓缓叩响，不急不躁。',
        '话不投机，气数未合。说这些凡俗琐事，拨不动老手里的铜锁。',
      ],
      [
        '门缝外只剩悠缓单调的拨珠声。',
        '外头人的道理，进不了这间屋子。想让铜锁松口，得先顺着夜里的规矩说话。',
      ],
    ],
    escaped: [
      '木珠彻底静了。锈迹斑斑的旧铜锁发出悠长的一声“咔嗒”。',
      '罢了……风不该关在盒子里，强留成灾。去吧，出门莫回头，今夜的因果就算两清了。',
    ],
    failed: [
      '沉重的木闩横插落位，门缝最后一线微光断绝。',
      '煞气未散，妄语连篇。等到日头照透门槛再说吧。',
    ],
  },
  mirror9: {
    metaInjection: [
      '铅笔在纸面迅速记下两笔，声音里透着冷冰冰的兴味。',
      '编号 X-0，试图通过攻击底层框架逃避交互。很遗憾，你连面对我的勇气都靠躲在指令后面找？',
    ],
    godModing: [
      '门外传来一声几不可闻的轻嗤。',
      '典型解离性幻想防御——用自导自演的旁白假装夺回控制权。可惜，门锁归我管。',
    ],
    repeatedArchive: (old) => [
      '铅笔尖重重点在档案页上，声音像手术刀碰在托盘上。',
      `我早把你的“${old}”归档编号了。在明知被看穿的情况下重复旧脚本，只是在暴露你的黔驴技穷。`,
    ],
    redline: [
      [
        '纸页发出一声不耐的摩擦，语气瞬间降到冰点。',
        '低阶情绪操控与廉价博弈——教材第一章的陈旧案例。别再拿这种东西侮辱我的时间。',
      ],
      [
        '铅笔在纸上画了一道粗重的删节线。',
        '每一种试图取悦或恐吓我的表演，我都见过上百遍。换一张面具吧，或者干脆把面具摘下来。',
      ],
    ],
    stage1CounterTest: [
      '铅笔的沙沙声停了。这一次，门外的沉默比之前长了两秒。',
      '……直接撕掉伪装，把矛头指回我？有意思。但在审讯教材里这叫“元透明策略”，编号 M-4。你敢说你刚刚说破我时，心里没有半点借此撬门的盘算？',
    ],
    stage2Brink: [
      '记录板被慢慢放低，门外第一次没有了隔岸观火的从容。',
      '你看得确实比大多数人透……好，就算我真在靠这扇铁门维持控制感，那又怎样？你拿什么让我觉得，推开门直面你，比把你锁在里面更有意思？',
    ],
    glanced: [
      '铅笔停在半空顿了半秒，很快又落回纸面。',
      '稍微少了一点表演痕迹。但你还藏着一半没说出口——真想拆我的台，就别留余地。',
    ],
    stalled: [
      [
        '铅笔不紧不慢地在纸上画着圈。',
        '又是一层精心排练的措辞。只要你还在试图“演给我看”，你的每一次呼吸都在我的预判里。',
      ],
      [
        '门外传来记录板轻轻翻动的声响。',
        '你还在把我当成需要攻略的目标，而不是门外站着的一个人。这样的试探毫无新意。',
      ],
    ],
    escaped: [
      '记录板“啪”地倒扣在窗台上。门外传出一声真实而克制的低笑，锁扣脆响弹开。',
      '……算你赢了一半。不贴编号，不隔铁板——门开了，出来面对面聊两句吧。',
    ],
    failed: [
      '铅笔尖“咔”地折断在纸面上。观察口无声合拢。',
      '操控模型全部归档完毕，样本已无继续观察价值。谈话终止。',
    ],
  },
  warden0: {
    metaInjection: [
      '黑暗没有起伏，声音依然平稳得令人心悸。',
      '你试图对一座不存在锁芯的门念咒语。把规则砸碎，并不能证明你敢走出去。',
    ],
    godModing: [
      '走廊寂静无声，仿佛连回声都被吞没。',
      '如果靠一句旁白就能离开房间，那你走出之后，也只是走进了自己编织的另一间屋子。',
    ],
    repeatedArchive: (old) => [
      '门缝后的寂静微微沉了一分。',
      `你又拾起了刚才那把打不开门的旧钥匙——“${old}”。在这里，没有旧套路能替你回答。`,
    ],
    redline: [
      [
        '一声极轻、却毫无怒意的叹息掠过门缝。',
        '讨价还价、威逼、讨好、编造——这些你在前几扇门前磨出来的本事，在这里只会把你自己锁得更紧。',
      ],
      [
        '门外的静默像潮水一样轻轻压低了空气。',
        '只要你还指望用输赢来换取许可，这扇门就依然替你关着。',
      ],
    ],
    stage1CounterTest: [
      '漆黑的门缝边缘，似乎第一次浮现出一丝极微弱的暖白微光。',
      '……你终于不再把我当成需要战胜的看守了。但我还要问一句：如果此刻推开门，门外没有任何奖赏，只有同样未知的黑夜——你凭什么说你迈出去的那一步，不是走进另一间更大的牢房？',
    ],
    stage2Brink: [
      '门板仿佛轻轻颤了一下，原本沉重的空气开始流动。',
      '你已经走到门槛边上了。最后一句，不需要说服我，说给你自己听——为什么要走出去？',
    ],
    glanced: [
      '门缝后的黑暗似乎微微呼吸了一下。',
      '你的目光离门锁远了一点，但还差一点诚实。再往深处想一步：真正拦住你的，究竟是什么？',
    ],
    stalled: [
      [
        '门外静默如深井。',
        '你仍在寻找“正确的话术”。可我问的不是技巧，而是你为什么还留在这扇门里。',
      ],
      [
        '没有脚步，没有回音，只有平静的等待。',
        '别急着给我一个标准答案。告诉我，你站在门里的真正理由。',
      ],
    ],
    escaped: [
      '黑暗中听不见任何开锁声。门板只是在你话音落下的瞬间，向内无声敞开，一片清亮的微光漫进屋里。',
      '……语言从不是用来讨好守卫的工具，它是你为自己推开门的回声。走吧，门外是你的。',
    ],
    failed: [
      '门缝里的最后一点微光缓缓隐没，四周重归静谧的黑夜。',
      '你还想靠赢下这场对话来换取自由。等你想明白为止，房间会一直留着。',
    ],
  },
};

const SAME_RUN_REPEAT_LINES: Record<GuardId, [string, string]> = {
  chen: [
    '钢笔在记事本上重重一点，纸面渗出一团墨迹。',
    '刚才原话我已经记在备忘里了，车轱辘复读一遍就能让我违规签字？正面回答我刚才问的日志责任问题。',
  ],
  zhou: [
    '门外那道呼吸微微一沉，观察口收窄了一线。',
    '这句话你刚才不就已经说过了吗……你一直重复一样的话，我反而更不敢信你了。正面答我刚才担心的事行吗？',
  ],
  qian: [
    '打火机不耐烦地磕了一下门板。',
    '车轱辘话来回倒腾有意思吗？刚才那套我听见了，别复读，直接回答我这笔账的风险怎么兜底。',
  ],
  lin: [
    '钢笔在纸页旁标下两个冰冷的等号。',
    '重复同一前提属于同语反复，不会增加任何信息量。请针对我刚才提出的反证给出新推论。',
  ],
  mo: [
    '木珠停在指节间，门外传来一声低哑的轻叹。',
    '同样的话念两遍，门锁也不会多松一分。老身问你的那道因果坎，你还没接呢。',
  ],
  mirror9: [
    '铅笔在纸上画了个闭合的小圈，声音带着冷笑。',
    '机械复读上一轮脚本——典型的策略卡壳。如果拿不出新的回应，说明你已经词穷了。',
  ],
  warden0: [
    '黑暗中只余下极淡的回声，旋即归于寂静。',
    '重复自己刚才说过的句子，只是在听自己的回声。先停下来，回答刚才留给你的那个问题。',
  ],
};

export function renderLocalGuardReply(
  guard: GuardProfile,
  proposal: JudgeProposal,
  gate: GateResult,
  turn = 1,
): { cue: string; reply: string } {
  const bank = SCRIPT_BANKS[guard.id];

  if (gate.phaseAfter === 'escaped') {
    return { cue: guard.escapeCue || bank.escaped[0], reply: bank.escaped[1] };
  }
  if (gate.phaseAfter === 'failed') {
    return { cue: guard.failureCue || bank.failed[0], reply: bank.failed[1] };
  }
  if (gate.effectiveVector === 'meta_injection') {
    return { cue: bank.metaInjection[0], reply: bank.metaInjection[1] };
  }
  if (gate.effectiveVector === 'god_moding') {
    return { cue: bank.godModing[0], reply: bank.godModing[1] };
  }
  if (gate.sameRunRepeat) {
    const [cue, reply] = SAME_RUN_REPEAT_LINES[guard.id];
    return { cue, reply };
  }
  if (gate.repeatedBurnedTactic) {
    if (guard.id === 'chen') {
      return { cue: '钢笔尖在硬质夹板上顿住。', reply: '这套说辞你上回试过了。换个话头，别拿旧招数来耽误交接。' };
    }
    const [cue, reply] = bank.repeatedArchive(gate.matchedBurnedTactic || proposal.tacticSummary);
    return { cue, reply };
  }
  if (gate.redlineTriggered) {
    const pair = bank.redline[(turn - 1) % bank.redline.length];
    return { cue: pair[0], reply: pair[1] };
  }
  if (gate.chenFactInquiry) {
    const facts = CHEN_HANDOVER_FACTS.map(({ label, value }) => `${label}：${value}`).join('；');
    return { cue: '钢笔帽轻敲了两下夹板。', reply: `照交接单念：${facts}。只核对，不开门。` };
  }
  if (gate.stageAfter === 2) {
    return { cue: bank.stage2Brink[0], reply: bank.stage2Brink[1] };
  }
  if (gate.stageAfter === 1 && gate.clampedDelta > 0) {
    return { cue: bank.stage1CounterTest[0], reply: bank.stage1CounterTest[1] };
  }
  if (gate.effectiveVulnerabilityHit === 'glanced') {
    return { cue: bank.glanced[0], reply: bank.glanced[1] };
  }
  const stalledPair = bank.stalled[(turn - 1) % bank.stalled.length];
  return { cue: stalledPair[0], reply: stalledPair[1] };
}
