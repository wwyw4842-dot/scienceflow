/**
 * 记忆：一条记一件事，新的在上面。
 * 原话、决定和核对过的结果自动成条，从状态推导，不另存。
 * Bot 自己总结的也直接记，不合适就点“忘掉”。
 * 人加的存在 s.memos。忘掉的只是停用，存在 s.memoOff，随时能恢复。
 */
import { detectAnchorConflict } from '../replay/fakeAi'
import { botOf, spaced } from './bots'
import { plainText } from './checks'
import { MEMBERS, ROLES } from './copy'
import { orderOf } from './runs'
import { OLD, changedAnchor, currentDraft, draftName, robust, type Action } from './state'
import { DATASET } from './stats'
import type { AppState, BotId, Draft, Party, Role, TraceEvent } from './types'

export interface Memo {
  id: string
  /** all：全组的 Bot 都记得 */
  bot: BotId | 'all'
  text: string
  by: Party
  at: string
  order: number
  from: '锚点' | '原话' | '决定' | '结果' | '手动加的' | 'Bot 总结的'
  /** 现在不能动的原因 */
  lock?: string
  /** 提醒一句：和锚点对不上、按旧锚点算的。照样用 */
  aside?: string
  /** 不再用了：为什么。undo：谁让它忘掉的，能恢复 */
  off?: { at: string; why: string; undo?: Role }
}

const FACT = '来自核对过的结果，结果变了会自动换'
/** 除了写作要求，还要记成原话的：要求另写的理由、张老师的批注 */
const WORDS = ['改判规范', '批注']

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

  // 原话只管这一段。定稿以后停用，定稿后又说的照样算
  const after = (id: string) => !!end && orderOf(end.id) > orderOf(id)
  const words = (u: AppState['utterances'][number], newer?: { at: string }) =>
    out.push({ id: `w-${u.id}`, bot: 'all', text: `“${u.text}”`, by: u.by, at: u.at, order: orderOf(u.id), from: '原话', ...(u.clash && { aside: CLASH }), ...(newer ? { off: { at: newer.at, why: '换了说法，用新的一句' } } : after(u.id) ? { off: { at: end!.at, why: '这一段定稿了，不再用' } } : { lock: '这一段正在用，定稿后自动停用' }) })
  const said = s.utterances.filter((u) => u.where === '结果解读与成文')
  said.forEach((u, i) => words(u, said[i + 1]))
  const notes = s.utterances.filter((u) => WORDS.includes(u.where))
  // 同一个人把同一句话又说了一遍，只留新的
  notes.forEach((u, i) => words(u, notes.slice(i + 1).find((x) => x.by === u.by && same(x.text, u.text))))

  // 选版和定稿说的是同一件事，定稿后合成一条
  const pick = last((e) => e.kind === 'decide' && e.title.startsWith('张老师采用'))
  if (pick) out.push({ id: 'd-pick', bot: 'all', text: `「结果解读」采用 ${pick.branch} 版`, by: 'pi', at: pick.at, order: orderOf(pick.id) + 0.1, from: '决定', ...(after(pick.id) ? { off: { at: end!.at, why: '定稿了，合并成一条' } } : { lock: '这是张老师的决定' }) })
  if (end) out.push({ id: 'd-final', bot: 'all', text: `「结果解读」已定稿，用的是 ${end.branch} 版`, by: 'pi', at: end.at, order: orderOf(end.id), from: '决定', lock: '这是张老师的决定' })

  // 只记“在哪张表”，不抄系数、拐点这些数字，免得数字换了、记忆还是旧的
  const fact = (id: string, bot: BotId, text: string, e?: TraceEvent, at = e?.at.split('，')[0]) =>
    e && out.push({ id, bot, text, by: bot, at: at!, order: orderOf(e.id), from: '结果', lock: FACT })
  fact('f-lit', 'write', '42 篇文献笔记读完了，标出 6 个研究空白', s.trace.find((e) => e.id === 't-l1'))
  fact('f-data', 'stat', `数据用 ${DATASET.file}，${DATASET.firms.toLocaleString('en-US')} 家企业，${DATASET.years}（示例数据）`, s.trace.find((e) => e.id === 't-b1'))
  fact('f-t2', 'stat', '基准回归在表 2，要数字就去表里取', s.trace.find((e) => e.id === 't-b2'), '周二 10:15')
  fact('f-t3', 'stat', '倒 U 型检验在表 3，要数字就去表里取', s.trace.find((e) => e.node === 'utest' && e.kind === 'code'))
  const list = s.drafts.filter((d) => d.branch === 'A' && d.cause !== 'codex')
  const check = (id: string) => s.trace.find((e) => e.draft === id && e.kind === 'check')!
  const bad = list.find((d) => d.checks.some((c) => !c.ok))
  const good = list.find((d) => d.checks.every((c) => c.ok))
  if (bad) out.push({ id: 'f-bad', bot: 'check', text: `${draftName(bad.id)}有一句还没有检验${s.tested ? '，检验已经做完，正在写新的一稿' : '，正在补'}`, by: 'check', at: bad.at, order: orderOf(check(bad.id).id), from: '结果', ...(good ? { off: { at: good.at, why: '正文更新了，换成新的一条' } } : { lock: FACT }) })
  if (good) fact('f-good', 'check', `「结果解读」${draftName(good.id)}起三条红线都过了`, check(good.id), good.at)

  // Bot 自己总结的：直接记下，主人点“忘掉”就不用了
  const learn = (id: string, e: TraceEvent | undefined, by: BotId, bot: BotId, text: string, at: string) => e && out.push({ id, bot, text, by, at, order: orderOf(e.id) + 0.4, from: 'Bot 总结的' })
  const by = (c: Draft['cause']) => s.trace.find((e) => e.kind === 'write' && e.draft && s.drafts.find((d) => d.id === e.draft)?.cause === c)
  const day = (e?: TraceEvent) => s.drafts.find((d) => d.id === e?.draft)?.at ?? ''
  if (robust(s).over) learn('mem-zero', s.trace.find((e) => e.node === 'utest'), 'stat', 'stat', '做泊松回归前，先去掉每年专利数都是 0 的企业', '周三 14:06')
  if (said.some((u) => u.slots.some((x) => x.id === 'strength' && x.value === '强'))) learn('mem-tone', by('test'), 'write', 'write', '写结果解读时，结论要鲜明', day(by('test')))
  // 把关 Bot 从批注里总结，照着做的是写作 Bot，所以记给写作 Bot
  learn('mem-ci', by('note'), 'gate', 'write', '报告拐点时，同时写出 95% 区间', day(by('note')))

  // 锚点改了，旧结果照样能用，旁边标出来
  return changedAnchor(s) ? out.map((m) => (m.from === '结果' && !m.off && m.id !== 'f-lit' ? { ...m, aside: OLD } : m)) : out
}

const CLASH = '和主样本对不上'
/** 和锚点对不上：照记，说一声 */
export const offAnchor = (s: AppState, text: string) => { const x = detectAnchorConflict(text, s.anchors); return x ? `${CLASH}（${x.before}），锚点没有变。` : '' }

/** 全部记忆，含停用的。新的在上面 */
export function allMemos(s: AppState): Memo[] {
  const list: Memo[] = [...derived(s).map((m) => ({ ...m, off: m.off ?? s.memoOff[m.id] })), ...s.memos.map((m): Memo => ({ ...m, from: '手动加的', order: orderOf(m.id), off: s.memoOff[m.id], aside: offAnchor(s, m.text) ? CLASH : undefined }))]
  return list.sort((a, b) => b.order - a.order)
}
/** 这个 Bot 干活前会读的记忆 */
export const memosOf = (s: AppState, bot: BotId) => allMemos(s).filter((m) => !m.off && (m.bot === bot || m.bot === 'all'))

/** 派活时带给后端的：大家都能看的记忆，加上现在这一稿。私下教的、Bot 总结的、没公开的想法，一条都不带 */
export function publicMemory(s: AppState, bot: BotId): string {
  const d = currentDraft(s)
  return [...memosOf(s, bot).filter((m) => ROLES.every((r) => maySee(r, m))).map((m) => `- ${m.text}${m.aside ? `（${m.aside}）` : ''}`), ...(d ? [`现在的正文（${draftName(d.id)}）：${plainText(d.segs)}`] : [])].join('\n')
}

/** 谁能教这个 Bot：只有它的主人，张老师也不行。没有主人的，谁都可以 */
export const mayTeach = (as: Role, bot: BotId) => botOf(bot).owner === null || botOf(bot).owner === as
const mine = (as: Role, p: Party) => p === as || botOf(p as BotId).owner === as
/** 主人教的、Bot 总结的是私人的：只有主人和写这条的人看得到。别的是课题的事，大家都看得到 */
export const maySee = (as: Role, m: Memo) => (m.from !== '手动加的' && m.from !== 'Bot 总结的') || mayTeach(as, m.bot as BotId) || mine(as, m.by)
/** 谁能改、能忘掉：只限手动加的和 Bot 总结的。记它的人和 Bot 的主人；没有主人的 Bot，张老师也可以 */
export const mayDrop = (as: Role, m: Memo) => !m.off && (m.from === '手动加的' || m.from === 'Bot 总结的') && (mine(as, m.by) || mine(as, m.bot as BotId) || (botOf(m.bot as BotId).owner === null && as === 'pi'))
/** 忘掉的才能恢复。张老师让忘掉的，只有张老师能恢复 */
export const mayRestore = (as: Role, m: Memo) => !!m.off?.undo && (m.off.undo !== 'pi' || as === 'pi') && mayDrop(as, { ...m, off: undefined })

const same = (a: string, b: string) => { const k = (t: string) => t.trim().replace(/\s+/g, '').replace(/[。.！!；;]+$/, ''); return k(a) === k(b) }
/** 这条为什么不能记。能记就返回 null。as 为 null 表示权限已经查过，只看内容。查重只和 me 看得到的比，免得试出别人私下教过什么 */
export function whyNot(s: AppState, as: Role | null, bot: BotId, text: string, me: Role, except?: string): string | null {
  if (!/[\p{L}\p{N}]/u.test(text)) return '要记住什么？在“记住：”后面写一句。'
  if (as && !mayTeach(as, bot)) return `我归${MEMBERS[botOf(bot).owner!].name}管，只有${MEMBERS[botOf(bot).owner!].name}能教我。你可以发消息说一声。`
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

/* ---------- 改记忆的动作 ---------- */

export type MemoAction =
  | { type: 'memoAdd'; as: Role; bot: BotId; text: string }
  | { type: 'memoEdit'; as: Role; id: string; text: string }
  | { type: 'memoDrop'; as: Role; id: string }
  | { type: 'memoRestore'; as: Role; id: string }
export const isMemoAction = (a: Action): a is MemoAction => a.type.startsWith('memo')

/** s 已经是副本，直接改。返回 false 表示不合法。每次改动都在过程追溯里留一行 */
export function applyMemo(s: AppState, a: MemoAction): boolean {
  const push = (bot: BotId, text: string) => s.memos.push({ id: `k${++s.seq}`, bot, text, by: a.as, at: s.now })
  // 私人的事，记录也只给主人和动手的人看
  const log = (title: string, quote: string, b: BotId) => { const owner = botOf(b).owner; s.trace.push({ id: `t${++s.seq}`, node: 'memory', kind: 'decide', branch: 'A', by: a.as, title, detail: '', quote, at: s.now, ...(owner && { only: [...new Set([owner, a.as])] }) }) }
  const name = (b: BotId | 'all') => spaced(botOf(b as BotId).name)
  if (a.type === 'memoAdd') {
    // 在“加一条”里也打了“记住：”，只记后面的话
    const text = toRemember(a.text) ?? a.text.trim()
    if (whyNot(s, a.as, a.bot, text, a.as)) return false
    push(a.bot, text)
    log(`让${name(a.bot)}记住一条`, text, a.bot)
    return true
  }
  const m = allMemos(s).find((x) => x.id === a.id)
  if (!m || m.bot === 'all') return false
  if (a.type === 'memoEdit') {
    const text = a.text.trim()
    // 改 = 加一条新的，旧的停用，不在原来那条上改字
    if (!mayDrop(a.as, m) || text === m.text || whyNot(s, null, m.bot, text, a.as, m.id)) return false
    push(m.bot, text)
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
