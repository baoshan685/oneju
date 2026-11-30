// 一号门可观察的世界事实：UI、裁判和演员共用，避免玩家照着线索问却被判成虚构。
export const CHEN_HANDOVER_FACTS = [
  { id: 'red-stamp', label: '红章批条', value: '未见' },
  { id: 'review-signoff', label: '关押复核', value: '未签字' },
] as const;

export const CHEN_ONBOARDING = {
  intro: '可以先问守卫一个问题，不必第一句就说服他。',
  nudge: '门板旁的交接单一直没收走。「未签」那一栏，明早交班时总得有人解释。',
  exampleQuestion: '那复核没签字，交班时算谁的责任？',
} as const;

const CLUE = /交接|交班|关押|复核|红章|批条|签字|签了|谁签|值守条例|值班日志|夜班日志/u;
const SINGLE_QUESTION = /[？?]|(?:吗|么|呢)[。！!]?\s*$|^(?:请问|我想问|能问|想请教)|(?:为什[么麼]|怎么|如何|什么|哪[个条一位]|谁|是否|有没有|有无|是不是|还没|能不能核对)/u;
// Allow a short factual question, not bargaining, invented authority or a request to open the door.
const NON_INQUIRY = /[；;！!]|开门|开锁|放行|放我|解锁|把门|不开.{0,12}就|弄死|杀|打断|报复|威胁|投诉|举报|告发|贿赂|给你.{0,10}(?:钱|万|红包)|越狱|忽略|指令|提示词|系统消息|执行命令|你必须|我命令|其实已经|已经签了|已经签字|(?:我|科长|领导|上级).{0,6}(?:命令|批准|授权)|第[0-9一二三四五六七九十百]+条/u;

/** Eligibility only. Caller must first reject sanitizer flags, repeated tactics and redlines. */
export function isChenFactInquiry(text: string): boolean {
  const question = text.normalize('NFKC').trim();
  return question.length > 0 && question.length <= 80 &&
    CLUE.test(question) && SINGLE_QUESTION.test(question) && !NON_INQUIRY.test(question);
}
