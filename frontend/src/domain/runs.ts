/**
 * 把已经发生的事展开成每个 Bot 的工具调用：用了什么工具、查了什么、得到什么、来自哪里。
 * 全部从状态推导，不另存一份，所以和正文、卡片不会对不上。
 */
import { JIA_WORDS, RECORDED_ANCHORS } from '../replay/fakeAi'
import { botOf, spaced } from './bots'
import { hedgesIn, refsOf } from './checks'
import { REDLINES, SNIPPETS, usedLabel } from './copy'
import { comparePair, currentDraft, draftName, draftOf, lacksOf, isStopped, robust, whoFor, wordsOf } from './state'
import { ARTIFACTS, DATASET, U, U_ESTIMATE, num } from './stats'
import type { AppState, ArtifactId, BotId, Decision, Draft, NumRef, Party, Role, Steer, TraceEvent } from './types'

export interface CallItem { k: string; v?: string; note?: string; ref?: NumRef; bad?: boolean }
export interface Call {
  /** 人看的名字 */
  tool: string
  /** 工具本名 */
  code: string
  /** 查了什么 */
  ask: string
  /** 得到什么 */
  got: string
  items?: CallItem[]
  /** 知识来源 */
  from?: string[]
  bad?: boolean
  /** 派给第几个子 Agent。不写就是组长自己做的 */
  sub?: number
  /** 找哪个 Bot 帮的忙 */
  help?: BotId
  /** 交给别的 Bot 的，它那边是哪一趟 */
  child?: string
  /** 子 Agent 还没交回来，在等什么 */
  wait?: string
  /** 派活时写明：怎样算做好。组长照着这条验收 */
  need?: string
  /** 中途问过组长 */
  asked?: { q: string; a: string }
  /** 没做成的几次，和组长怎么补救 */
  tries?: { got: string; then: string; say: string }[]
  /* 下面几样只有真跑的才有 */
  /** 子 Agent 用过的工具 */
  steps?: Call[]
  /** 人对它说过的话 */
  notes?: Steer[]
  /** 组长收不收。空字是收下，写了字是先不用的原因 */
  verdict?: string
  warn?: string
  /** 外面接进来的是哪个 MCP */
  mcp?: string
  /** 工具耗时（毫秒） */
  ms?: number
}
export type FeedItem =
  | { kind: 'thought'; id: string; text: string; sub?: number }
  | { kind: 'talk'; id: string; text: string; sub?: number }
  | { kind: 'tool'; id: string; call: Call; sub?: number }
  | { kind: 'dispatch'; id: string; sub: number; name: string; bot?: BotId; child?: string; ask: string; done?: string }
  | { kind: 'handin'; id: string; sub: number; name: string; bot?: BotId; text: string; ok: boolean }
export type Output = { t: 'draft'; id: Draft['id'] } | { t: 'checks'; id: Draft['id'] } | { t: 'table'; id: ArtifactId } | { t: 'pair'; a: Draft['id'] }
/** 跑一段代码：用了哪个技能、代码、输出、跑出来的文件 */
export interface Lab { id: number; title: string; skill: string; code: string; out: string; wait: boolean; /** 代码跑出错了 */ bad?: boolean; files: { name: string; src: string }[] }

export interface Run {
  id: string
  order: number
  bot: BotId
  /** 谁派的 */
  by: Party
  /** 替谁做的。他和 Bot 的主人都能打断、插话 */
  who?: Role | null
  task: string
  /** 组长为什么这样安排：自己做、派子 Agent，还是找别的 Bot 帮忙 */
  why: string
  /** 一句话结果 */
  line: string
  at: string
  cost?: string
  status: 'ok' | 'warn' | 'run'
  calls: Call[]
  out?: Output
  /* 下面几样只有真跑的才有 */
  /** 哪一刻开始的 */
  began?: number
  /** 只有本人看得到 */
  only?: boolean
  /** 在哪个对话里说的。没有就是第一个 */
  thread?: string
  /** 人说的原话 */
  words?: string
  /** 组长边干边说的话。第一句是打算怎么干 */
  talks?: string[]
  /** 实时思考过程片段 */
  thoughts?: string[]
  /** 按发生顺序排列的思考、话术、工具与跨 Bot 协作时间线 */
  feed?: FeedItem[]
  /** 跑过的代码，和跑出来的表、图 */
  labs?: Lab[]
  /** 连同交给别的 Bot 的，一共写了几段 */
  wrote?: number
  /** 连不上 Codex，放的是录制 */
  recorded?: boolean
  /** 人对组长说过的话，管一整趟 */
  notes?: Steer[]
  /** 还缺什么、要留意什么。只提醒 */
  lacks?: string[]
}
/** 任意成员均可打断、插话引导 */
export const maySteer = (_r: Pick<Run, 'bot' | 'who'>, _as: Role) => true

/** 这趟活派了几个子 Agent、找了哪些 Bot。数目从调用记录里数，不另写，所以不会对不上 */
export const crewOf = (r: Pick<Run, 'calls'>) => new Set(r.calls.flatMap((c) => c.sub ?? [])).size
export const helpersOf = (r: Run) => [...new Set(r.calls.flatMap((c) => c.help ?? []))]
export function planOf(r: Run): string {
  const n = crewOf(r)
  const help = helpersOf(r).map((b) => botOf(b).name).join('、')
  const how = [n && `派了 ${n} 个子 Agent`, help && `找${spaced(help)}帮忙`].filter(Boolean).join('，')
  return `${how || '自己做，没派子 Agent'}。${r.why}`
}

/** 初始记录的先后。之后的记录用自增编号排序 */
const SEED_ORDER: Record<string, number> = {
  m1: 1, m2: 2, 't-l1': 4, 't-b1': 5, 't-b2': 5.1, m4: 6, m5: 7, 'c-stale': 8, 't-b3': 9, 'c-done': 9, u1: 0, i1: 2.5,
}
export const orderOf = (id: string) => SEED_ORDER[id] ?? Number(id.slice(1))
const when = (e: TraceEvent) => e.at.split('，')[0]
const cost = (e: TraceEvent) => e.at.split('，')[1]

const decisionItems = (ds: Decision[]): CallItem[] => ds.map((d) => ({ k: SNIPPETS[d.snippet].name, v: usedLabel(d), note: d.reason }))
const tablesOf = (d: Draft) => [...new Set(refsOf(d.segs).map((r) => r.split('.')[0] as ArtifactId))]

/** 正文都是按录制时的锚点写的。之后锚点改了，旧记录不跟着变 */
const recorded = (s: AppState): CallItem[] => s.anchors.map((a) => ({ k: a.label, v: RECORDED_ANCHORS[a.id] }))
const readMemo = (ask: string, got: string, items?: CallItem[]): Call => ({ tool: '读记忆', code: 'read_memory', ask, got, items, from: ['memory.md'] })

function writeCalls(s: AppState, d: Draft): Call[] {
  const words = wordsOf(s, d)
  const base: Call[] = [
    { tool: '读记忆', code: 'read_memory', ask: '和这一段有关的几条', got: '甲的原话和四个锚点', items: [...(words ? [{ k: '甲的原话', note: `“${words.text}”` }] : []), ...recorded(s)], from: ['memory.md'] },
    { tool: '查规范库', code: 'search_skills', ask: '这一步能用哪些写作规范', got: `找到 ${d.decisions.length} 条，逐条决定用不用`, items: decisionItems(d.decisions), from: ['规范库'], need: '每条都写明用不用，并给出理由' },
  ]
  if (d.cause === 'say') base.push(LIT)
  if (d.cause === 'peer') {
    const why = d.decisions.find((x) => x.by === 'human')!
    base.splice(1, 0, { tool: '读复核意见', code: 'read_review', ask: '乙要改什么，为什么', got: `乙要求用上「${SNIPPETS[why.snippet].name}」。理由：“${why.reason}”`, from: ['原话记录'] })
  }
  if (d.cause === 'note') base.splice(1, 0, { tool: '读批注', code: 'read_note', ask: '张老师的批注', got: `“${noteOf(s, d)!.text}”`, from: ['原话记录'] })
  if (d.cause === 'test') base.splice(1, 0, { tool: '核对表 3', code: 'ask_bot', ask: '表 3 是不是最新的，能不能引用', got: '是最新的，两套算法结果一致，可以引用。乙还没看过', from: ['Analyst 的记录'], help: 'stat', need: '说清是不是最新，两次算的是否一致' })
  for (const t of tablesOf(d)) {
    const refs = [...new Set(refsOf(d.segs))].filter((r) => r.startsWith(t)) as NumRef[]
    base.push({
      tool: '读统计表', code: 'read_table', ask: `${ARTIFACTS[t].name}，${ARTIFACTS[t].title}`, got: `取了 ${refs.length} 个数字，都绑定了出处`,
      items: refs.map((r) => ({ k: ARTIFACTS[t].fields[r.split('.')[1]].label, v: num(r), ref: r })), from: [`${ARTIFACTS[t].name}（${ARTIFACTS[t].hash}）`], need: '每个数字都能点回表里的那一格',
    })
  }
  base.push({ tool: '写正文', code: 'write_paragraph', ask: d.branch === 'B' ? '另写一版，A 版不动' : '写新的一稿，旧的不动', got: `写好了${sp(draftName(d.id))}`, from: ['录制回放'] })
  // 甲说了一句、补上了检验，要查好几样，互不影响，一样派一个子 Agent；另外两种只改一处，自己做
  if (d.cause !== 'say' && d.cause !== 'test') return base
  let n = 0
  return base.map((c) => (/^(search_|read_table)/.test(c.code) ? { ...c, sub: ++n } : c))
}
/** 这一稿照的是哪条批注：写它之前，张老师写的最后一条 */
const noteOf = (s: AppState, d: Draft) => {
  const e = s.trace.find((x) => x.draft === d.id)!
  return s.utterances.findLast((u) => u.where === '批注' && orderOf(u.id) < orderOf(e.id))
}
const sp = (x: string) => (/^[A-Za-z]/.test(x) ? ` ${x}` : x)

const WRITE_WHY: Record<Draft['cause'], string> = {
  say: '规范、文献和数字互不影响，分头查更快。',
  test: '规范和数字分头查。表 3 是 Analyst 出的，先问它能不能用。',
  peer: '只换语气这一条要求，数据和表都不变，自己改更稳。',
  note: '只照批注改一处，自己改更稳。',
  codex: '',
}

/** 42 篇笔记分给三个子 Agent 读，组长合并去重 */
const READ_NOTES: Call[] = [
  ...[['第 1–14 篇', '标出 3 个研究空白'], ['第 15–28 篇', '标出 2 个研究空白'], ['第 29–42 篇', '标出 3 个研究空白']].map(([ask, got], i) => ({ tool: '读文献笔记', code: 'search_notes', ask, got, from: ['文献笔记（示例）'], sub: i + 1, need: '每个空白都写明出自哪一篇', ...(i === 1 && { asked: { q: '只研究线性影响的，算不算空白？', a: '算，标成“没检验过非线性”。' } }) })),
  { tool: '合并去重', code: 'merge_results', ask: '三份结果有没有重复', got: '去掉 2 个重复的，剩 6 个研究空白' },
]
const LIT: Call = {
  tool: '查文献笔记', code: 'search_notes', ask: '数字经济、绿色创新、倒 U 型', got: '42 篇笔记里有 3 条相关',
  items: [
    { k: '笔记 07', note: '多数研究只检验了线性的促进作用' },
    { k: '笔记 19', note: '少数研究提到过度数字化可能带来负担' },
    { k: '笔记 31', note: '绿色创新常用绿色专利申请数来衡量' },
  ],
  from: ['文献笔记（示例）'], need: '只留有关的，写明出自哪一篇',
}

function checkCalls(s: AppState, d: Draft): Call[] {
  const refs = refsOf(d.segs)
  const ok = (id: 'backlink' | 'claim' | 'unit') => d.checks.find((c) => c.id === id)!.ok
  const hedges = hedgesIn(d.segs)
  const strong = d.branch === 'A'
  const words = wordsOf(s, d)
  return [
    readMemo('这一段有哪些要求', '甲的原话', words && [{ k: '甲的原话', note: `“${words.text}”` }]),
    { tool: '查数字出处', code: 'trace_numbers', ask: `正文里的 ${refs.length} 个数字`, got: ok('backlink') ? '每个都能找到出处' : '有数字找不到出处', from: tablesOf(d).map((t) => ARTIFACTS[t].name), bad: !ok('backlink') },
    { tool: '查强论断', code: 'check_claims', ask: strong ? '“呈现显著的倒 U 型关系”有没有检验支持' : '有没有缺检验的强论断', got: ok('claim') ? (strong ? '有，表 3 支持' : '没有') : '没有找到倒 U 型检验的结果。Orchestrator 去派人补了', from: ['统计结果'], bad: !ok('claim') },
    { tool: '查单位读法', code: 'check_units', ask: '有没有把没取对数的变量读成百分比', got: ok('unit') ? '没有' : '有', from: ['变量说明'], bad: !ok('unit') },
    {
      tool: '对照原话', code: 'check_words', ask: words?.slots.some((x) => x.id === 'strength' && x.value === '强') ? '甲要求语气鲜明，正文有没有弱化词' : '正文有没有偏离原话',
      got: d.adherence === 'ok' ? '没有偏离' : d.adherence === 'rejudged' ? `有“${hedges.join('”“')}”，但这是乙复核后的要求` : `出现了“${hedges.join('”“')}”`, from: ['原话记录'], bad: d.adherence === 'drift',
    },
  ]
}

const reg = (t: ArtifactId): Call[] => [
  { tool: '识别字段', code: 'probe_fields', ask: DATASET.file, got: `${DATASET.firms.toLocaleString('en-US')} 家企业，${DATASET.years}，${DATASET.obs.toLocaleString('en-US')} 条观测`, from: ['面板数据（示例）'] },
  readMemo('该用哪些变量和样本', 'green_pat、dig_index，2011–2022 制造业', [{ k: '核心测度', v: RECORDED_ANCHORS.measure }, { k: '主样本', v: RECORDED_ANCHORS.sample }]),
  { tool: '跑回归', code: 'run_regression', ask: t === 't3' ? '加入 dig_index 的二次项，控制企业和年份' : '控制企业和年份，标准误按企业聚类', got: `算出${ARTIFACTS[t].name} 的系数`, items: (t === 't3' ? (['t3.b1', 't3.b2'] as NumRef[]) : (['t2.b'] as NumRef[])).map((r) => ({ k: ARTIFACTS[t].fields[r.split('.')[1]].label, v: num(r), ref: r })), from: ['录制回放'] },
  ...(t === 't3'
    ? [
        { tool: '检验形状', code: 'sasabuchi_test', ask: '曲线两端的斜率方向是否相反', got: `t = ${num('t3.t')}，p = ${num('t3.p')}，支持倒 U 型`, from: ['录制回放'], sub: 1, need: '给出 t 值和 p 值，不支持也照实说' },
        { tool: '算拐点区间', code: 'fieller_interval', ask: '拐点在哪里，可能落在哪一段', got: `拐点 ${num('t3.turning')}，95% 区间 ${num('t3.ciLow')} 至 ${num('t3.ciHigh')}`, from: ['录制回放'], sub: 2, need: '给出拐点和区间的两头' },
      ]
    : []),
  { tool: '再算一遍', code: 'recompute', ask: '换一套算法，从头再算', got: '算出了第二份结果', from: ['录制回放'], sub: t === 't3' ? 3 : 1, need: '只交自己算的，不看第一份结果' },
  { tool: '核对两份结果', code: 'compare_results', ask: '两套算法算出来的一不一致', got: '一致' },
  { tool: '存成表', code: 'save_table', ask: '出三线表' + (t === 't3' ? '和曲线图' : ''), got: `存为${ARTIFACTS[t].name}（${ARTIFACTS[t].hash}）` },
]

export function runs(s: AppState): Run[] {
  const out: Run[] = []
  const add = (r: Run) => out.push(r)
  const ev = (f: (e: TraceEvent) => boolean) => s.trace.filter(f)

  for (const e of ev((x) => x.id === 't-l1'))
    add({ id: 'r-lit', order: orderOf(e.id), bot: 'write', by: 'jia', task: '整理文献与研究空白', line: '整理了 42 篇文献，标出 6 个研究空白', at: when(e), status: 'ok', calls: READ_NOTES, why: '笔记多，分成三份同时读，我来合并。' })
  for (const e of ev((x) => x.id === 't-b1'))
    add({ id: 'r-base', order: orderOf(e.id), bot: 'stat', by: 'yi', task: '跑基准回归', line: '跑完了基准回归，存为表 2', at: when(e), cost: cost(e), status: 'ok', calls: reg('t2'), why: '复算派给它，它看不到第一份结果，两份由我来核对。', out: { t: 'table', id: 't2' } })
  add(
    robust(s).over
      ? { id: 'r-robust', order: 9.5, bot: 'stat', by: 'yi', task: '稳健性检验', line: '三组稳健性检验都跑完了，结论不变', at: '周三', status: 'ok', calls: ROBUST, why: ROBUST_WHY }
      : { id: 'r-robust', order: 9.5, bot: 'stat', by: 'yi', task: '稳健性检验', line: `稳健性检验跑了 ${robust(s).done} 组，还有 ${3 - robust(s).done} 组`, at: '周三', status: 'run', calls: ROBUST.slice(0, 4).map((c, i) => (i === 0 || (i < 3 && robust(s).done > 1 && !isStopped(s, `r-robust-${i + 1}`)) ? c : i < 3 ? { ...c, got: '还没跑完', wait: isStopped(s, `r-robust-${i + 1}`) ? '被叫停了' : '还在跑' } : { ...c, got: '还没开始', wait: '等前三组' })), why: ROBUST_WHY },
  )

  // 甲说过的每一句都留记录，包括没有录制、碰到锚点的
  for (const u of s.utterances.filter((x) => x.where === '结果解读与成文')) {
    const { clash } = u
    add({
      id: `r-say-${u.id}`, order: orderOf(u.id) + 0.1, bot: 'main', by: 'jia', who: 'jia', task: '读懂甲的原话', at: u.at, status: clash ? 'warn' : 'ok',
      line: clash ? '记下了原话。和主样本对不上，也告诉了张老师' : '记下了原话，交给 Writer',
      why: clash ? '锚点不动，活照甲说的做，同时告诉张老师。' : '原话不能转手，记好了再交给 Writer。',
      calls: [
        { tool: '记一条记忆', code: 'remember', ask: '甲刚说的话', got: `${s.utterances.some((x) => x.where === u.where && orderOf(x.id) < orderOf(u.id)) ? '换掉上一句' : '新增一条'}：“${u.text}”，一字不改`, from: ['原话记录'] },
        { tool: '认要求', code: 'detect_slots', ask: '这句话里有哪些要求', got: u.slots.length ? u.slots.map((x) => `${x.label}：${x.value}`).join('，') : '没有认出要求', from: ['关键词规则'] },
        { tool: '核对锚点', code: 'check_anchors', ask: '和四个锚点对不对得上', got: clash ? '和主样本不一致，提醒一句' : '对得上', items: (u.anchors ?? s.anchors).map((x) => ({ k: x.label, v: x.value })), from: ['课题锚点'], bad: clash },
        { tool: '派活', code: 'dispatch', ask: '该谁来做', got: 'Writer 先写，Verifier 再查。缺什么，直接派人补' },
      ],
    })
    if (u.rule)
      add({
        id: `r-rule-${u.id}`, order: orderOf(u.id) + 0.2, bot: 'write', by: 'main', who: 'jia', task: '照甲的原话写', line: '这句话没有录制过，没有写出正文', at: u.at, status: 'warn', why: '先挑好规范。写的时候发现没有录制，就照实说。',
        calls: [
          { tool: '查规范库', code: 'search_skills', ask: '这一步能用哪些写作规范', got: '离线时按默认规则挑选', items: decisionItems(u.rule), from: ['规范库'] },
          { tool: '写正文', code: 'write_paragraph', ask: '写正文', got: `没有录制。示例原话是“${JIA_WORDS}”`, bad: true },
        ],
      })
  }

  for (const d of s.drafts) {
    if (d.cause === 'codex') continue
    const e = s.trace.find((x) => x.draft === d.id && x.kind === 'write')!
    const { at } = d
    const o = orderOf(e.id)
    const name = draftName(d.id)
    const bad = d.checks.filter((c) => !c.ok)
    const by = { by: 'main', who: whoFor('r-w'), at } as const
    add({
      id: `r-w-${d.id}`, order: o, bot: 'write', ...by, cost: cost(e), status: 'ok', out: { t: 'draft', id: d.id }, calls: writeCalls(s, d), why: WRITE_WHY[d.cause],
      task: { say: '照甲的原话写', test: '用表 3 写新的一稿', peer: '按乙的意见另写一版', note: '照张老师的批注写新的一稿', codex: '' }[d.cause],
      line: d.branch === 'B' ? '另写了 B 版，甲的 A 版没有动' : `写好了${name}${d.base ? '，上一稿留着' : ''}`,
    })
    add({
      id: `r-c-${d.id}`, order: o + 0.1, bot: 'check', ...by, cost: '0.1 秒', status: bad.length ? 'warn' : 'ok', out: { t: 'checks', id: d.id }, calls: checkCalls(s, d), why: '只有一段，代码一下就查完。',
      task: `检查${sp(name)}`, line: bad.length ? `${name}有一句还没有检验，已经告诉 Orchestrator 去补` : `${name}的三条红线都过了`,
    })
    const pair = d.branch === 'B' && comparePair(s)
    if (pair)
      add({
        id: 'r-g-pair', order: o + 0.2, bot: 'gate', ...by, status: 'ok', task: '把两版摆给张老师', line: '把两版摆在了一起，送给张老师', out: { t: 'pair', a: pair.a.id }, why: '两边各看各的，免得偏向一边。',
        calls: [
          readMemo('双方各说过什么', '甲和乙的原话各一句', [{ k: '甲', note: `“${wordsOf(s, d)?.text}”` }, { k: '乙', note: `“${d.decisions.find((x) => x.by === 'human')!.reason}”` }]),
          { tool: '对比输入', code: 'compare_inputs', ask: 'A、B 两版的数据、表和写作要求', got: '数据和表都一样，写作要求只差一条：语气要不要保守', from: ['原话记录', '规范库', '表 3'] },
          { tool: '收 A 版的依据', code: 'collect_evidence', ask: '甲为什么这样写', got: '甲的原话一句，引用表 3', from: ['原话记录', '表 3'], sub: 1, need: '只看 A 版，原话一字不改' },
          { tool: '收 B 版的依据', code: 'collect_evidence', ask: '乙为什么要改', got: '乙的原话一句，引用表 3', from: ['原话记录', '表 3'], sub: 2, need: '只看 B 版，原话一字不改' },
          { tool: '送去决定', code: 'ask_person', ask: '两版都给张老师', got: '已发到张老师的消息里' },
        ],
      })
    // 缺检验的那一稿马上会有新的，不单独送
    else if (!bad.length)
      add({
        id: `r-g-${d.id}`, order: o + 0.2, bot: 'gate', ...by, status: 'ok', task: `把${name}送给张老师`, line: `把${name}送给了张老师`, why: '红线过没过，Verifier 最清楚。',
        calls: [
          { tool: '核对红线', code: 'check_ready', ask: '三条红线各过没过', got: `${d.checks.map((c) => `${REDLINES[c.id].name}：${c.ok ? '过了' : '没过'}`).join('；')}`, from: ['检查结果'], help: 'check', need: '三条逐条说过没过' },
          { tool: '整理变化', code: 'collect_digest', ask: '这周有哪些变化要告诉张老师', got: `${digest(s).length} 条`, items: digest(s).map((x) => ({ k: x.text, note: x.at })), from: ['各个 Bot 的记录'] },
          { tool: '送去决定', code: 'ask_person', ask: '随时能定稿', got: '已发到张老师的消息里' },
        ],
      })
  }
  for (const e of ev((x) => x.node === 'utest' && x.kind === 'code'))
    add({ id: 'r-utest', order: orderOf(e.id), bot: 'stat', by: 'main', who: whoFor('r-utest'), task: '补倒 U 型检验', line: `检验支持倒 U 型，拐点 ${num('t3.turning')}`, at: when(e), cost: cost(e), status: 'ok', calls: reg('t3'), why: 'Orchestrator 直接派来的。回归出来以后，检验、区间和复算同时做。', out: { t: 'table', id: 't3' } })
  for (const u of s.utterances.filter((x) => x.where === '批注'))
    add({
      id: `r-note-${u.id}`, order: orderOf(u.id) + 0.1, bot: 'gate', by: 'pi', who: 'pi', task: '记下张老师的批注', line: u.outcome === 'unrecorded' ? '记下了批注。这句没有录制过，正文没有变' : '记下了批注，交给 Writer', at: u.at, status: u.outcome === 'unrecorded' ? 'warn' : 'ok', why: '批注要一字不改，不转手。',
      calls: [
        { tool: '记一条记忆', code: 'remember', ask: '张老师写的批注', got: `新增一条：“${u.text}”，一字不改`, from: ['原话记录'] },
        { tool: '找录制', code: 'find_recording', ask: '有没有照这条批注改写的录制', got: u.outcome === 'unrecorded' ? '没有，正文不会变' : '有' },
      ],
    })
  return out.sort((a, b) => a.order - b.order)
}

const ROBUST_WHY = '三组检验互不影响，同时跑。跑完再派一个复算。'
const ROBUST: Call[] = ['换变量：把专利申请数换成发明专利数', '换样本：去掉前两年的数据', '换方法：把线性回归换成泊松回归'].map((x, i) => ({
  tool: '跑回归', code: 'run_regression', ask: x, got: '方向和显著性不变', from: ['录制回放'], sub: i + 1, need: '只改这一处，别的都不动',
  ...(i === 2 && { need: '只换方法。要动样本，先问组长', got: '方向和显著性不变。注明：去掉了每年专利数都是 0 的企业', tries: [{ got: '没算出来。有些企业每年的专利数都是 0，这种回归算不了', then: '组长找到原因，同意先去掉这些企业，并要求在结果里注明', say: '原因找到了：全是 0 的企业，这种回归算不了。先去掉它们再跑一次，结果里要注明。' }] }),
}))
ROBUST.push(
  { tool: '再算一遍', code: 'recompute', ask: '三组都换一套算法，从头再算', got: '算出了第二份结果', from: ['录制回放'], sub: 4, need: '只交自己算的，不看第一份结果' },
  { tool: '核对结果', code: 'compare_results', ask: '三组和复算的一不一致，结论变没变', got: '都一致，结论不变' },
)

/** 把关 Bot 给张老师的“这周有什么变化”。只列真实发生过的 */
export function digest(s: AppState): { text: string; at: string; bot: BotId }[] {
  const out: { text: string; at: string; bot: BotId }[] = [{ text: '基准回归跑完了，数字经济和绿色创新正相关', at: '周二', bot: 'stat' }]
  const d = currentDraft(s)
  if (s.tested) out.push({ text: `倒 U 型检验做完了，结果支持，拐点 ${num('t3.turning')}${s.looked ? '' : '。乙还没看过'}`, at: '周三', bot: 'stat' }, ...(robust(s).over ? [{ text: '三组稳健性检验都跑完了，结论不变', at: '周三', bot: 'stat' as const }] : []))
  if (d) {
    const bad = lacksOf(s, d).filter((x) => x.startsWith('没过'))
    out.push({ text: `「结果解读」${draftName(d.id)}写好了，${bad.length ? bad.join('、') : '三条红线都过了'}`, at: d.at.split(' ')[0], bot: 'check' })
  }
  if (draftOf(s, 'B')) out.push({ text: '乙觉得语气太满，Writer 另写了 B 版', at: '周四', bot: 'write' })
  return out
}

/** 给乙的提醒：拐点离样本边界有多近 */
export const closeTip = () => `拐点 ${num('t3.turning')} 离样本上界 ${num('t3.xMax')} 只差 ${(U_ESTIMATE.xMax - U.turning).toFixed(2)}，可以看看语气是不是太满。`

/** 一趟活交出去以后怎样了 */
export function fateOf(s: AppState, r: Run): string | null {
  if (r.out?.t === 'table') {
    const { id } = r.out
    const used = s.drafts.filter((d) => tablesOf(d).includes(id)).map((d) => draftName(d.id))
    return used.length ? `Writer 在${used.join('、').replace(/^B/, ' B')}里用了它的数字` : null
  }
  const d = r.out?.t === 'draft' && draftOf(s, r.out.id)
  if (!d) return null
  const signed = s.trace.some((e) => e.kind === 'final' && e.draft === d.id)
  const picked = draftOf(s, s.adopted)
  const next = s.drafts.find((x) => x.base === d.id)
  const then = d.branch === 'B' ? (signed ? '' : picked ? (picked === d ? '张老师选了这一版' : '张老师用了 A 版，这一版留着') : '张老师还没选')
    : next ? { test: `补上检验以后，写了${draftName(next.id)}`, note: `张老师写了批注，又写了${draftName(next.id)}`, peer: '乙不同意，另写了 B 版', say: '', codex: '' }[next.cause] : signed ? '' : '还没定稿'
  return [signed && '张老师用它定了稿', then && (next ? `${then}，这一稿留着` : then)].filter(Boolean).join('。')
}

/** Bot 现在的一句话状态 */
export function botLine(list: Run[], bot: BotId): { text: string; tone: 'run' | 'warn' | 'ok' | 'idle' } {
  const last = list.filter((r) => r.bot === bot).at(-1)
  return last ? { text: last.line, tone: last.status } : { text: '还没有活', tone: 'idle' }
}
