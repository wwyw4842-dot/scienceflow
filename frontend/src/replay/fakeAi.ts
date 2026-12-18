/**
 * FAKE_AI：离线回放。不发任何网络请求，也不接真模型。
 * 命中录制就回放；没命中就只给规则结果并如实说明，不编造正文。
 */
import type { Anchor, Decision, Seg, Slot } from '../domain/types'

export const FAKE_AI = true as const

/** 录制时的锚点。锚点改了，录制结果就不能再当证据 */
export const RECORDED_ANCHORS: Record<Anchor['id'], string> = {
  question: '数字经济→绿色创新',
  hypothesis: 'H1 倒 U 型关系',
  measure: '数字经济指数',
  sample: '2011–2022 制造业',
}

export const JIA_WORDS = '写一段结果解读，把倒 U 型关系写鲜明'
/** 以前的示例句，说了也照样放录制 */
const JIA_WORDS_OLD = '倒 U 型关系是本文核心创新，结论要写得鲜明，别写成 may suggest'
export const YI_REASON = '拐点离样本上界很近，结论稳一点更好'
export const PI_NOTE = '保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来'
export const YI_SAMPLE_REASON = '2015 年前的数字经济指数口径不一致'

const key = (s: string) => s.toLowerCase().replace(/[\s“”"'。，,.!！、]/g, '')

/** 说的是不是示例那句：标点、空格不计较 */
export const isSample = (words: string) => [JIA_WORDS, JIA_WORDS_OLD].some((x) => key(x) === key(words))

/** 槽位识别：离线用关键词规则 */
export function detectSlots(text: string): Slot[] {
  const out: Slot[] = []
  if (/鲜明|有力|明确写|写得?强|别写成\s*may/i.test(text)) out.push({ id: 'strength', label: '结论强度', value: '强' })
  else if (/保守|谨慎|稳妥|稳一点/.test(text)) out.push({ id: 'strength', label: '结论强度', value: '弱' })
  if (/倒\s*U\s*型/i.test(text)) out.push({ id: 'object', label: '核心对象', value: '倒 U 型关系' })
  if (/取对数|对数|ln\s*\(/i.test(text)) out.push({ id: 'model', label: '模型设定', value: '取对数' })
  return out
}

/** 原话里的年份区间与主样本锚点不同，就是锚点冲突 */
export function detectAnchorConflict(text: string, anchors: Anchor[]) {
  const sample = anchors.find((a) => a.id === 'sample')!
  const said = text.match(/(20\d\d)\s*(?:[-–—~至到])\s*(20\d\d)/)
  const now = sample.value.match(/(20\d\d)–(20\d\d)/)
  if (!said || !now || (said[1] === now[1] && said[2] === now[2])) return null
  return { anchor: sample.id, before: sample.value, after: sample.value.replace(now[0], `${said[1]}–${said[2]}`) }
}

/** 听起来想改哪个锚点：直接说“改主样本”，或者说样本要用别的年份 */
export function detectAnchorWish(text: string, anchors: Anchor[]): { id: Anchor['id']; value?: string } | null {
  const clash = detectAnchorConflict(text, anchors)
  if (clash && /改|换|样本/.test(text)) return { id: clash.anchor, value: clash.after }
  if (/(不|别|不要|不用)(想|用|再)?(改|换|调整)/.test(text)) return null
  // 要改的是锚点本身，不是它的写法：“改主样本”“主样本换成……”，而不是“换一种方式写研究问题”
  const hit = anchors.find((a) => new RegExp(`(改|换|调整)(一下|下|掉)?${a.label}|${a.label}(想|要|得|能不能)?(改|换|调整)(一下|下|成|为|掉)?([，。,]|$|[^，。]{0,12}(制造业|指数|年))`).test(text))
  return hit ? { id: hit.id } : /(改|换|调整)(一下|下)?锚点|锚点(想|要|得)?(改|换|调整)/.test(text) ? { id: 'sample' } : null
}

const locksStrong = (slots: Slot[]) => slots.some((s) => s.id === 'strength' && s.value === '强')

/** 第 1 步前置过滤：与原话冲突的片段由代码让位，不进入模型候选 */
function guard(slots: Slot[]): Decision | null {
  return locksStrong(slots)
    ? { snippet: 'conservative', strength: 'suggest', by: 'code', overridden: true, reason: '甲要求结论写得鲜明，所以这条没用。' }
    : null
}

const RECORDED_PICKS: Decision[] = [
  { snippet: 'threeLine', strength: 'default', by: 'llm', reason: '这段要引用回归表，按课题组格式标星号。' },
  { snippet: 'coefReport', strength: 'default', by: 'llm', reason: '正文会报告系数，标准误和样本量要写全。' },
  { snippet: 'turningPoint', strength: 'suggest', by: 'llm', reason: '拐点值得报告，区间写不写由作者决定。' },
  { snippet: 'litExpand', strength: 'off', by: 'llm', reason: '这段只解读结果，不和文献逐篇对比。' },
  { snippet: 'logUnit', strength: 'off', by: 'llm', reason: '被解释变量没有取对数，用不上。' },
]

export function pickByRule(slots: Slot[]): Decision[] {
  const g = guard(slots)
  return [
    g ?? { snippet: 'conservative', strength: 'default', by: 'rule', reason: '原话没提语气，按写正文时的默认规则。' },
    { snippet: 'threeLine', strength: 'default', by: 'rule', reason: '写正文时的默认规则。' },
    { snippet: 'coefReport', strength: 'default', by: 'rule', reason: '写正文时的默认规则。' },
    { snippet: 'turningPoint', strength: 'suggest', by: 'rule', reason: '写正文时的默认规则。' },
    { snippet: 'litExpand', strength: 'off', by: 'rule', reason: '写正文时的默认规则。' },
    { snippet: 'logUnit', strength: 'default', by: 'rule', reason: '写正文时的默认规则。' },
  ]
}

const OPEN = '数字经济发展水平与制造业企业绿色创新之间'
const COEFS: Seg[] = [
  '。一次项系数为', { ref: 't3.b1' }, '（标准误', { ref: 't3.se1' }, '），二次项系数为', { ref: 't3.b2' },
  '（标准误', { ref: 't3.se2' }, '），均在 1% 水平上显著（N =', { ref: 't3.n' }, '）。拐点位于数字经济指数', { ref: 't3.turning' }, '处',
]
const CI: Seg[] = ['，95% 置信区间为', { ref: 't3.ciLow' }, '至', { ref: 't3.ciHigh' }]
const TEST: Seg[] = ['。Sasabuchi 检验在 5% 水平上拒绝单调关系的原假设（t =', { ref: 't3.t' }, '，p =', { ref: 't3.p' }, '）']

const PARAGRAPHS: Record<'v1' | 'v2' | 'B', Seg[]> = {
  v1: [
    OPEN, { mark: 'a', text: ['呈现显著的倒 U 型关系'] }, '。基准回归中，数字经济指数的系数为', { ref: 't2.b' },
    '（标准误', { ref: 't2.se' }, '，N =', { ref: 't2.n' }, '），在 1% 水平上显著，',
    { mark: 'a', text: ['说明适度的数字化最能带动企业的绿色创新'] }, '。',
  ],
  v2: [
    OPEN, { mark: 'a', text: ['呈现显著的倒 U 型关系'] }, ...COEFS, ...TEST, '，',
    { mark: 'a', text: ['说明适度的数字化最能带动企业的绿色创新'] }, '。',
  ],
  B: [
    OPEN, { mark: 'b', text: ['可能存在倒 U 型关系'] }, ...COEFS, '，', { mark: 'b', text: ['接近样本上界', { ref: 't3.xMax' }] },
    ...TEST, '，', { mark: 'b', text: ['但这一结论仍需更大样本验证'] }, '。',
  ],
}

export interface Replay { decisions: Decision[]; segs: Seg[] }

/** 写作回放。键 = 原话 + 保留的槽位 + 场景 */
export function replayWrite(scene: 'v1' | 'v2', words: string, slots: Slot[]): Replay | null {
  const full = detectSlots(JIA_WORDS)
  const sameSlots = full.length === slots.length && full.every((f) => slots.some((s) => s.id === f.id && s.value === f.value))
  if (!isSample(words) || !sameSlots) return null
  return { decisions: [guard(slots)!, ...RECORDED_PICKS], segs: PARAGRAPHS[scene] }
}

/** 改判回放：只录制了「把默认保守学术语气改为挂载」 */
export const canReplayRejudge = (snippet: string, to: string) => snippet === 'conservative' && to === 'default'
export function replayRejudge(base: Decision[], reason: string): Replay {
  return {
    decisions: base.map((d) => (d.snippet === 'conservative' ? { snippet: d.snippet, strength: 'default', by: 'human', reason } : d)),
    segs: PARAGRAPHS.B,
  }
}

/** 按导师批注重写：只录制了「采用 A 版 + 演示批注」。其他批注照样保存，但不猜它的意思 */
export const canReplayNote = (note: string, branch: 'A' | 'B') => branch === 'A' && key(note) === key(PI_NOTE)
export function replayNote(base: Seg[], decisions: Decision[]): Replay {
  const at = base.findIndex((s) => typeof s !== 'string' && 'ref' in s && s.ref === 't3.turning')
  return {
    decisions: decisions.map((d) =>
      d.snippet === 'turningPoint' ? { snippet: d.snippet, strength: 'default', by: 'code', reason: '张老师批注要求报告拐点的置信区间。' } : d,
    ),
    segs: [...base.slice(0, at + 2), ...CI, ...base.slice(at + 2)],
  }
}
