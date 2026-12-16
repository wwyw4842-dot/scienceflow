/**
 * 记忆：一条记一件事，新的在上面。
 * 原话、决定和核对过的结果自动成条，从状态推导，不另存。
 * 人加的、批准 Bot 记的，存在 s.memos。忘掉的只是停用，存在 s.memoOff，随时能恢复。
 */
import { canReplayNote } from '../replay/fakeAi'
import { BOTS } from './bots'
import { orderOf } from './runs'
import { changedAnchor, draftOf, piNote, type Action } from './state'
import { DATASET } from './stats'
import type { AppState, BotId, Party, Role, TraceEvent } from './types'

export interface Memo {
  id: string
  /** all：全组的 Bot 都记得 */
  bot: BotId | 'all'
  text: string
  by: Party
  at: string
  order: number
  from: '锚点' | '原话' | '决定' | '结果' | '手动加的' | '批准的'
  /** 现在不能忘掉的原因 */
  lock?: string
  /** 不再用了：为什么，能不能恢复 */
  off?: { at: string; why: string; undo: boolean }
}

const USING = '这一段正在用，定稿以后才能忘掉'
const FACT = '来自核对过的结果，结果变了会自动换'

/** 自动成条的记忆 */
function derived(s: AppState): Memo[] {
  const out: Memo[] = []
  const last = (f: (e: TraceEvent) => boolean) => s.trace.findLast(f)
  const using = s.phase === 'final' ? undefined : USING

  const moved = last((e) => e.node === 'anchors')
  for (const a of s.anchors)
    out.push({ id: `a-${a.id}`, bot: 'all', text: `${a.label}：${a.value}`, by: 'pi', at: a.confirmedAt, order: a.confirmedAt.startsWith('周') && moved ? orderOf(moved.id) : 0, from: '锚点', lock: '锚点只有张老师能改' })
  // 锚点换过的旧值留着，看得出换过什么
  const old = new Set<string>()
  for (const c of s.cards.filter((x) => x.kind === 'anchor' && x.result?.startsWith('批准了')))
    for (const v of [c.change!.before, c.change!.after]) {
      const a = s.anchors.find((x) => x.id === c.change!.anchor)!
      if (v === a.value || old.has(a.id + v)) continue
      old.add(a.id + v)
      out.push({ id: `a-${a.id}-${v}`, bot: 'all', text: `${a.label}：${v}`, by: 'pi', at: c.at, order: orderOf(c.id), from: '锚点', off: { at: a.confirmedAt, why: '张老师换了新的', undo: false } })
    }

  const said = s.utterances.filter((u) => u.where === '结果解读与成文')
  said.forEach((u, i) =>
    out.push({ id: `w-${u.id}`, bot: 'all', text: `“${u.text}”`, by: u.by, at: u.at, order: orderOf(u.id), from: '原话', ...(i < said.length - 1 ? { off: { at: said[i + 1].at, why: '甲换了说法，用新的一句', undo: false } } : { lock: using }) }))
  for (const u of s.utterances.filter((x) => x.where === '改判规范' || x.where === '冲突裁决'))
    out.push({ id: `w-${u.id}`, bot: 'all', text: `“${u.text}”`, by: u.by, at: u.at, order: orderOf(u.id), from: '原话', lock: using })

  // 选版和定稿说的是同一件事，定稿后合成一条
  const pick = last((e) => e.kind === 'decide' && e.title.startsWith('张老师采用'))
  const end = last((e) => e.kind === 'final')
  if (pick) out.push({ id: 'd-pick', bot: 'all', text: `「结果解读」采用 ${pick.branch} 版`, by: 'pi', at: pick.at, order: orderOf(pick.id) + 0.1, from: '决定', ...(end ? { off: { at: end.at, why: '定稿了，合并成一条', undo: false } } : { lock: '这是张老师的决定' }) })
  if (end) out.push({ id: 'd-final', bot: 'all', text: `「结果解读」已定稿，用的是 ${end.branch} 版`, by: 'pi', at: end.at, order: orderOf(end.id), from: '决定', lock: '这是张老师的决定' })

  // 只记“在哪张表”，不抄数字，免得数字换了、记忆还是旧的
  const fact = (id: string, bot: BotId, text: string, e?: TraceEvent) =>
    e && out.push({ id, bot, text, by: bot, at: e.at.split('，')[0], order: orderOf(e.id), from: '结果', lock: FACT })
  fact('f-lit', 'write', '42 篇文献笔记读完了，标出 6 个研究空白', s.trace.find((e) => e.id === 't-l1'))
  fact('f-data', 'stat', `数据用 ${DATASET.file}，${DATASET.firms.toLocaleString('en-US')} 家企业，${DATASET.years}（示例数据）`, s.trace.find((e) => e.id === 't-b1'))
  fact('f-t2', 'stat', '基准回归在表 2，要数字就去表里取', s.trace.find((e) => e.id === 't-b2'))
  fact('f-t3', 'stat', '倒 U 型检验在表 3，要数字就去表里取', s.trace.find((e) => e.node === 'utest' && e.kind === 'code'))
  fact('f-hand', 'main', `甲请乙补一份倒 U 型检验${s.utest === 'done' ? '，已经补好' : ''}`, s.trace.find((e) => e.title === '交接给乙'))
  const v1 = s.trace.find((e) => e.draft === 'v1' && e.kind === 'check')
  if (v1) {
    const fixed = s.trace.find((e) => e.draft === 'v2' && e.kind === 'recheck')
    out.push({ id: 'f-bad', bot: 'check', text: '初稿缺倒 U 型检验，还没补', by: 'check', at: '周三 14:02', order: orderOf(v1.id), from: '结果', ...(fixed ? { off: { at: '周三 16:52', why: '补上了，换成新的一条', undo: false } } : { lock: FACT }) })
    if (fixed) out.push({ id: 'f-good', bot: 'check', text: '「结果解读」第二稿起，三条红线都过了', by: 'check', at: '周三 16:52', order: orderOf(fixed.id), from: '结果', lock: FACT })
  }
  // 锚点一改，按旧锚点算的结果先停用，改回来再用
  const bad = changedAnchor(s)
  return bad ? out.map((m) => (m.from === '结果' && !m.off && m.id !== 'f-lit' ? { ...m, lock: undefined, off: { at: bad.confirmedAt, why: `${bad.label}改了，先停用，等人核对`, undo: false } } : m)) : out
}

/** 全部记忆，含停用的。新的在上面 */
export function allMemos(s: AppState): Memo[] {
  const list: Memo[] = [...derived(s), ...s.memos.map((m) => ({ ...m, order: orderOf(m.id) }))]
  return list.map((m) => (s.memoOff[m.id] && !m.off ? { ...m, off: s.memoOff[m.id] } : m)).sort((a, b) => b.order - a.order)
}
/** 这个 Bot 干活前会读的记忆 */
export const memosOf = (s: AppState, bot: BotId) => allMemos(s).filter((m) => !m.off && (m.bot === bot || m.bot === 'all'))

/** 已经记着一样的 */
export const knows = (s: AppState, bot: BotId, text: string) => memosOf(s, bot).some((m) => same(m.text, text))
/** 谁能教这个 Bot：它的主人和张老师；没有主人的，谁都可以 */
export const mayTeach = (as: Role, bot: BotId) => as === 'pi' || BOTS[bot].owner === null || BOTS[bot].owner === as
export const mayDrop = (as: Role, m: Memo) => !m.lock && !m.off && (as === 'pi' || m.by === as || (m.bot !== 'all' && mayTeach(as, m.bot)))
/** 原话一字不能改，只能忘掉；自己加的和批准过的可以改 */
export const mayEdit = (as: Role, m: Memo) => mayDrop(as, m) && (m.from === '手动加的' || m.from === '批准的')

/** “记住：……”这样说，就是要它加一条记忆 */
export const toRemember = (t: string) => (/(吗|呢|没有?)?[？?]$|(吗|呢)$/.test(t.trim()) ? null : t.trim().match(/^(?:请|帮我|你要)?(?:记住|记一下)(?!了|没|哪|什么)[，,：:\s]*(.+)$/s)?.[1].trim() ?? null)

/* ---------- Bot 自己总结的规律：要人批准才算数 ---------- */

export interface Proposal { id: string; bot: BotId; to: Role; text: string; why: string; at: string; order: number; answer?: 'yes' | 'no' }
export function proposals(s: AppState): Proposal[] {
  const out: Proposal[] = []
  const add = (id: string, e: TraceEvent | undefined, p: Pick<Proposal, 'bot' | 'to' | 'text' | 'why' | 'at'>) => e && out.push({ id, order: orderOf(e.id) + 0.4, answer: s.memoAsk[id], ...p })
  const v2 = draftOf(s, 'v2')
  const strong = s.utterances.some((u) => u.where === '结果解读与成文' && u.slots.some((x) => x.id === 'strength' && x.value === '强'))
  add('mem-zero', s.trace.find((e) => e.node === 'utest' && e.kind === 'code'), { bot: 'stat', to: 'yi', at: '周三 16:40', text: '做泊松回归前，先去掉每年专利数都是 0 的企业', why: '这次第一遍没算出来，去掉以后才跑通。' })
  if (v2 && strong) add('mem-tone', s.trace.find((e) => e.draft === 'v2'), { bot: 'write', to: 'jia', at: v2.at, text: '写结果解读时，结论要鲜明', why: '这次你这样要求，两稿都照着写了。' })
  const note = piNote(s)
  const v3 = draftOf(s, 'v3')
  if (note && v3 && canReplayNote(note.text, v3.branch)) add('mem-ci', s.trace.find((e) => e.draft === 'v3'), { bot: 'gate', to: 'pi', at: v3.at, text: '报告拐点时，同时写出 95% 区间', why: '这次批注里要求过。' })
  return out
}

/* ---------- 改记忆的动作。做不了就返回 null ---------- */

export type MemoAction =
  | { type: 'memoAdd'; as: Role; bot: BotId; text: string }
  | { type: 'memoEdit'; as: Role; id: string; text: string }
  | { type: 'memoDrop'; as: Role; id: string }
  | { type: 'memoRestore'; as: Role; id: string }
  | { type: 'memoAnswer'; as: Role; id: string; keep: boolean; text: string }
export const isMemoAction = (a: Action): a is MemoAction => a.type.startsWith('memo')

const same = (a: string, b: string) => a.replace(/[\s，。、“”]/g, '') === b.replace(/[\s，。、“”]/g, '')

/** s 已经是副本，直接改。返回 false 表示不合法 */
export function applyMemo(s: AppState, a: MemoAction): boolean {
  const push = (bot: BotId, text: string, from: '手动加的' | '批准的') => s.memos.push({ id: `k${++s.seq}`, bot, text, by: a.as, at: s.now, from })
  const find = (id: string) => allMemos(s).find((m) => m.id === id)
  switch (a.type) {
    case 'memoAdd': {
      const text = a.text.trim()
      // 已经有一样的，就不重复记
      if (!text || !mayTeach(a.as, a.bot) || knows(s, a.bot, text)) return false
      push(a.bot, text, '手动加的')
      return true
    }
    case 'memoEdit': {
      const m = find(a.id)
      const text = a.text.trim()
      if (!m || !text || same(text, m.text) || !mayEdit(a.as, m)) return false
      push(m.bot as BotId, text, m.from as '手动加的')
      s.memoOff[m.id] = { at: s.now, why: '改过了，用新的一条', undo: false }
      return true
    }
    case 'memoDrop': {
      const m = find(a.id)
      if (!m || !mayDrop(a.as, m)) return false
      s.memoOff[m.id] = { at: s.now, why: `${a.as === 'pi' ? '张老师' : a.as === 'jia' ? '甲' : '乙'}让它忘掉的`, undo: true }
      return true
    }
    case 'memoRestore': {
      const m = find(a.id)
      if (!m?.off?.undo || !s.memoOff[a.id] || !mayDrop(a.as, { ...m, off: undefined })) return false
      delete s.memoOff[a.id]
      return true
    }
    case 'memoAnswer': {
      const p = proposals(s).find((x) => x.id === a.id)
      if (!p || p.answer || p.to !== a.as) return false
      s.memoAsk[a.id] = a.keep ? 'yes' : 'no'
      const text = a.text.trim() || p.text
      if (a.keep && !knows(s, p.bot, text)) push(p.bot, text, '批准的')
      return true
    }
  }
}
