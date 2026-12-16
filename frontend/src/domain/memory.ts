/**
 * 记忆：一条记一件事，新的在上面。
 * 原话、决定和核对过的结果自动成条，从状态推导，不另存。
 * 人加的、批准 Bot 记的，存在 s.memos。忘掉的只是停用，存在 s.memoOff，随时能恢复。
 */
import { canReplayNote, detectAnchorConflict } from '../replay/fakeAi'
import { BOTS, spaced } from './bots'
import { MEMBERS } from './copy'
import { orderOf } from './runs'
import { changedAnchor, draftOf, piNote, robust, type Action } from './state'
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
  /** 现在不能动的原因 */
  lock?: string
  /** 不再用了：为什么。undo：谁让它忘掉的，能恢复 */
  off?: { at: string; why: string; undo?: Role }
}

const FACT = '来自核对过的结果，结果变了会自动换'
/** 要记成原话的几种：写作要求、要求另写的理由、选版本时的批注、不定稿的意见 */
const WORDS = ['改判规范', '冲突裁决', '定稿意见']

/** 自动成条的记忆 */
function derived(s: AppState): Memo[] {
  const out: Memo[] = []
  const last = (f: (e: TraceEvent) => boolean) => s.trace.findLast(f)
  const end = last((e) => e.kind === 'final')

  for (const a of s.anchors)
    out.push({ id: `a-${a.id}`, bot: 'all', text: `${a.label}：${a.value}`, by: 'pi', at: a.confirmedAt, order: a.seq ?? 0, from: '锚点', lock: '锚点只有张老师能改' })
  // 锚点换过的旧值留着，看得出换过什么
  const old = new Set<string>()
  for (const c of s.cards.filter((x) => x.kind === 'anchor' && x.change?.approvedAt)) {
    const a = s.anchors.find((x) => x.id === c.change!.anchor)!
    for (const [v, at] of [[c.change!.before, c.change!.beforeAt!], [c.change!.after, c.change!.approvedAt!]]) {
      if (v === a.value || old.has(a.id + v)) continue
      old.add(a.id + v)
      out.push({ id: `a-${a.id}-${v}`, bot: 'all', text: `${a.label}：${v}`, by: 'pi', at, order: orderOf(c.id), from: '锚点', off: { at: a.confirmedAt, why: '张老师换了新的' } })
    }
  }

  // 原话只管这一段。定稿以后停用，想一直照做要另外批准
  const words = (u: AppState['utterances'][number], newer?: { at: string }) =>
    out.push({ id: `w-${u.id}`, bot: 'all', text: `“${u.text}”`, by: u.by, at: u.at, order: orderOf(u.id), from: '原话', ...(newer ? { off: { at: newer.at, why: '换了说法，用新的一句' } } : end ? { off: { at: end.at, why: '这一段定稿了，不再用' } } : { lock: '这一段正在用，定稿后自动停用' }) })
  const said = s.utterances.filter((u) => u.where === '结果解读与成文')
  said.forEach((u, i) => words(u, said[i + 1]))
  const notes = s.utterances.filter((u) => WORDS.includes(u.where))
  // 同一个人把同一句话又说了一遍，只留新的
  notes.forEach((u, i) => words(u, notes.slice(i + 1).find((x) => x.by === u.by && same(x.text, u.text))))

  // 选版和定稿说的是同一件事，定稿后合成一条
  const pick = last((e) => e.kind === 'decide' && e.title.startsWith('张老师采用'))
  if (pick) out.push({ id: 'd-pick', bot: 'all', text: `「结果解读」采用 ${pick.branch} 版`, by: 'pi', at: pick.at, order: orderOf(pick.id) + 0.1, from: '决定', ...(end ? { off: { at: end.at, why: '定稿了，合并成一条' } } : { lock: '这是张老师的决定' }) })
  if (end) out.push({ id: 'd-final', bot: 'all', text: `「结果解读」已定稿，用的是 ${end.branch} 版`, by: 'pi', at: end.at, order: orderOf(end.id), from: '决定', lock: '这是张老师的决定' })

  // 只记“在哪张表”，不抄系数、拐点这些数字，免得数字换了、记忆还是旧的
  const fact = (id: string, bot: BotId, text: string, e?: TraceEvent, at = e?.at.split('，')[0]) =>
    e && out.push({ id, bot, text, by: bot, at: at!, order: orderOf(e.id), from: '结果', lock: FACT })
  fact('f-lit', 'write', '42 篇文献笔记读完了，标出 6 个研究空白', s.trace.find((e) => e.id === 't-l1'))
  fact('f-data', 'stat', `数据用 ${DATASET.file}，${DATASET.firms.toLocaleString('en-US')} 家企业，${DATASET.years}（示例数据）`, s.trace.find((e) => e.id === 't-b1'))
  fact('f-t2', 'stat', '基准回归在表 2，要数字就去表里取', s.trace.find((e) => e.id === 't-b2'), '周二 10:15')
  fact('f-t3', 'stat', '倒 U 型检验在表 3，要数字就去表里取', s.trace.find((e) => e.node === 'utest' && e.kind === 'code'))
  fact('f-hand', 'main', `甲请乙补一份倒 U 型检验${s.utest === 'done' ? '，已经补好' : ''}`, s.trace.find((e) => e.title === '交接给乙'))
  const v1 = s.trace.find((e) => e.draft === 'v1' && e.kind === 'check')
  const good = draftOf(s, 'v2') && s.trace.find((e) => e.draft === 'v2' && e.kind === 'recheck')
  if (v1) out.push({ id: 'f-bad', bot: 'check', text: s.utest === 'done' ? '初稿缺的倒 U 型检验已经做完，正文还没更新' : '初稿缺倒 U 型检验，还没补', by: 'check', at: draftOf(s, 'v1')?.at ?? '周三 14:02', order: orderOf(v1.id), from: '结果', ...(good ? { off: { at: draftOf(s, 'v2')!.at, why: '正文更新了，换成新的一条' } } : { lock: FACT }) })
  if (good) fact('f-good', 'check', `「结果解读」${v1 ? '第二稿起' : ''}三条红线都过了`, good, draftOf(s, 'v2')!.at)

  // 锚点一改，按旧锚点算的结果先停用。改回来再用，光看过不算
  const bad = changedAnchor(s)
  return bad ? out.map((m) => (m.from === '结果' && !m.off && m.id !== 'f-lit' && m.id !== 'f-hand' ? { ...m, lock: undefined, off: { at: bad.confirmedAt, why: `${bad.label}改了，先停用，等重新算` } } : m)) : out
}

/** 全部记忆，含停用的。新的在上面 */
export function allMemos(s: AppState): Memo[] {
  const list: Memo[] = [...derived(s), ...s.memos.map((m) => ({ ...m, order: orderOf(m.id), off: s.memoOff[m.id] }))]
  return list.sort((a, b) => b.order - a.order)
}
/** 这个 Bot 干活前会读的记忆 */
export const memosOf = (s: AppState, bot: BotId) => allMemos(s).filter((m) => !m.off && (m.bot === bot || m.bot === 'all'))

/** 谁能教这个 Bot：只有它的主人，张老师也不行。没有主人的，谁都可以 */
export const mayTeach = (as: Role, bot: BotId) => BOTS[bot].owner === null || BOTS[bot].owner === as
/** 主人教的、批准的是私人的：只有主人和写这条的人看得到。自动记的是课题的事，大家都看得到 */
export const maySee = (as: Role, m: Memo) => m.bot === 'all' || (m.from !== '手动加的' && m.from !== '批准的') || mayTeach(as, m.bot) || m.by === as
/** 谁能改、能忘掉：只限手动加的和批准过的。加它的人和 Bot 的主人；没有主人的 Bot，张老师也可以 */
export const mayDrop = (as: Role, m: Memo) => !m.lock && !m.off && (m.from === '手动加的' || m.from === '批准的') && m.bot !== 'all' && (m.by === as || BOTS[m.bot].owner === as || (BOTS[m.bot].owner === null && as === 'pi'))
/** 忘掉的才能恢复。张老师让忘掉的，只有张老师能恢复 */
export const mayRestore = (as: Role, m: Memo) => !!m.off?.undo && (m.off.undo !== 'pi' || as === 'pi') && mayDrop(as, { ...m, off: undefined })

const same = (a: string, b: string) => { const k = (t: string) => t.trim().replace(/\s+/g, '').replace(/[。.！!；;]+$/, ''); return k(a) === k(b) }
/** 这条为什么不能记。能记就返回 null。as 为 null 表示权限已经查过，只看内容。查重只和 me 看得到的比，免得试出别人私下教过什么 */
export function whyNot(s: AppState, as: Role | null, bot: BotId, text: string, me: Role, except?: string): string | null {
  if (!/[\p{L}\p{N}]/u.test(text)) return '要记住什么？在“记住：”后面写一句。'
  if (as && !mayTeach(as, bot)) return `我归${MEMBERS[BOTS[bot].owner!].name}管，只有${MEMBERS[BOTS[bot].owner!].name}能教我。你可以发消息说一声。`
  const clash = detectAnchorConflict(text, s.anchors)
  if (clash) return `这和主样本（${clash.before}）对不上，所以没有记。锚点只有张老师能改，可以在总管那里点“${as === 'pi' ? '' : '提议'}改锚点”。`
  if (memosOf(s, bot).some((m) => m.id !== except && maySee(me, m) && same(m.text, text))) return '这一条已经记着了。'
  return null
}

const ASKING = /^(了|没|哪|什么|几|多少|过|谁|的|得|吗)/
/** “记住：……”这样说，就是要它加一条记忆。返回要记的话；只说了“记住”返回空字；不是这个意思返回 null */
export function toRemember(t: string): string | null {
  const m = t.trim().match(/^(?:请|麻烦|帮我|帮忙|你|要|以后|都)*(?:记住|记一下)([，,：:\s]*)(.*)$/s)
  if (!m || (!m[1] && ASKING.test(m[2])) || /[？?]$|[吗呢]$/.test(t.trim())) return null
  return m[2].trim()
}

/* ---------- Bot 自己总结的规律：要人批准才算数 ---------- */

/** bot：谁提的；into：批准后记给谁 */
export interface Proposal { id: string; bot: BotId; into: BotId; to: Role; text: string; why: string; at: string; order: number; answer?: { keep: boolean; text: string } }
export function proposals(s: AppState): Proposal[] {
  const out: Proposal[] = []
  const add = (id: string, e: TraceEvent | undefined, p: Pick<Proposal, 'bot' | 'into' | 'to' | 'text' | 'why' | 'at'>) => e && out.push({ id, order: orderOf(e.id) + 0.4, answer: s.memoAsk[id], ...p })
  const v2 = draftOf(s, 'v2')
  const strong = s.utterances.some((u) => u.where === '结果解读与成文' && u.slots.some((x) => x.id === 'strength' && x.value === '强'))
  if (robust(s).over) add('mem-zero', s.trace.find((e) => e.node === 'utest' && e.kind === 'code'), { bot: 'stat', into: 'stat', to: 'yi', at: '周三 16:40', text: '做泊松回归前，先去掉每年专利数都是 0 的企业', why: '这次第一遍没算出来，去掉以后才跑通。' })
  if (v2 && strong) add('mem-tone', s.trace.find((e) => e.draft === 'v2'), { bot: 'write', into: 'write', to: 'jia', at: v2.at, text: '写结果解读时，结论要鲜明', why: `这次你这样要求，${draftOf(s, 'v1') ? '两稿都' : '正文'}照着写了。` })
  const note = piNote(s)
  const v3 = draftOf(s, 'v3')
  // 把关 Bot 从批注里总结，照着做的是写作 Bot，所以记给写作 Bot
  if (note && v3 && canReplayNote(note.text, v3.branch)) add('mem-ci', s.trace.find((e) => e.draft === 'v3'), { bot: 'gate', into: 'write', to: 'pi', at: v3.at, text: '报告拐点时，同时写出 95% 区间', why: '这次批注里要求过。' })
  return out
}

/* ---------- 改记忆的动作 ---------- */

export type MemoAction =
  | { type: 'memoAdd'; as: Role; bot: BotId; text: string }
  | { type: 'memoEdit'; as: Role; id: string; text: string }
  | { type: 'memoDrop'; as: Role; id: string }
  | { type: 'memoRestore'; as: Role; id: string }
  | { type: 'memoAnswer'; as: Role; id: string; keep: boolean; text: string }
export const isMemoAction = (a: Action): a is MemoAction => a.type.startsWith('memo')

/** s 已经是副本，直接改。返回 false 表示不合法。每次改动都在过程追溯里留一行 */
export function applyMemo(s: AppState, a: MemoAction): boolean {
  const push = (bot: BotId, text: string, from: '手动加的' | '批准的') => s.memos.push({ id: `k${++s.seq}`, bot, text, by: a.as, at: s.now, from })
  // 私人的事，记录也只给主人和动手的人看
  const log = (title: string, quote: string, b: BotId) => { const owner = BOTS[b].owner; s.trace.push({ id: `t${++s.seq}`, node: 'memory', kind: 'decide', branch: 'A', by: a.as, title, detail: '', quote, at: s.now, ...(owner && { only: [...new Set([owner, a.as])] }) }) }
  const name = (b: BotId | 'all') => spaced(BOTS[b as BotId].name)
  if (a.type === 'memoAdd') {
    // 在“加一条”里也打了“记住：”，只记后面的话
    const text = toRemember(a.text) ?? a.text.trim()
    if (whyNot(s, a.as, a.bot, text, a.as)) return false
    push(a.bot, text, '手动加的')
    log(`让${name(a.bot)}记住一条`, text, a.bot)
    return true
  }
  if (a.type === 'memoAnswer') {
    const p = proposals(s).find((x) => x.id === a.id)
    if (!p || p.answer || p.to !== a.as) return false
    const text = a.text.trim() || p.text
    const known = memosOf(s, p.into).some((m) => maySee(a.as, m) && same(m.text, text))
    if (a.keep && !known && whyNot(s, null, p.into, text, a.as)) return false
    s.memoAsk[a.id] = { keep: a.keep, text }
    if (a.keep && !known) push(p.into, text, '批准的')
    log(`${a.keep ? '批准' : '没批准'}${name(p.into)}记住一条`, text, p.into)
    return true
  }
  const m = allMemos(s).find((x) => x.id === a.id)
  if (!m || m.bot === 'all') return false
  if (a.type === 'memoEdit') {
    const text = a.text.trim()
    // 改 = 加一条新的，旧的停用，不在原来那条上改字
    if (!mayDrop(a.as, m) || text === m.text || whyNot(s, null, m.bot, text, a.as, m.id)) return false
    push(m.bot, text, m.from as '手动加的')
    s.memoOff[m.id] = { at: s.now, why: '改过了，用新的一条' }
    log(`改了${name(m.bot)}的一条记忆`, text, m.bot)
    return true
  }
  if (a.type === 'memoDrop') {
    if (!mayDrop(a.as, m)) return false
    s.memoOff[m.id] = { at: s.now, why: `${MEMBERS[a.as].name}让它忘掉的`, undo: a.as }
    log(`让${name(m.bot)}忘掉一条`, m.text, m.bot)
    return true
  }
  if (!mayRestore(a.as, m) || whyNot(s, null, m.bot, m.text, a.as)) return false
  delete s.memoOff[a.id]
  log(`恢复了${name(m.bot)}的一条记忆`, m.text, m.bot)
  return true
}
