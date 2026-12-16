/**
 * 消息：张老师派的任务、同学说的话、别人的 Bot 发来的结果、检查 Bot 的建议。
 * 会话按“对方是谁”来分，和聊天软件一样。卡片和检查结果从状态推导，不另存。
 */
import { asks, type Ask } from './asks'
import { BOTS, isBot, spaced } from './bots'
import { MEMBERS, REDLINES } from './copy'
import { proposals } from './memory'
import { closeTip, orderOf, runs } from './runs'
import { draftOf, jiaWords, piNote } from './state'
import { num } from './stats'
import type { AppState, Card, Message, Party, Role } from './types'

export interface Post {
  id: string
  order: number
  from: Party
  to: Party
  at: string
  text: string
  quote?: { by: Role; text: string }
  kind: 'msg' | 'task' | 'suggest' | 'work' | 'idea'
  /** 公开的想法 */
  idea?: string
  task?: Message['task']
  /** 任务在地图上的哪一步 */
  nodeId?: string
  /** 还没回的问题，直接在消息里回 */
  ask?: Ask
  /** 已经处理的结果 */
  result?: string
  /** 人点了发送，字是总管写的 */
  ghost?: boolean
}
export interface Thread { key: Party; posts: Post[]; unread: number; waiting: boolean; last?: Post }

const cardText = (s: AppState, c: Card): { from: Party; text: string; quote?: Post['quote'] } | null => {
  const words = jiaWords(s)
  switch (c.kind) {
    case 'review':
      return { from: c.from, text: `${c.title}，请你复核。` }
    case 'handoff':
      return { from: 'jia', text: `请你补一份倒 U 型检验，结果要有拐点和置信区间。${c.note ? `\n${c.note}` : ''}`, quote: words && { by: 'jia', text: words.text } }
    case 'handoffReturn':
      return { from: 'stat', text: `倒 U 型检验做完了，结果支持。拐点 ${num('t3.turning')}，95% 区间 ${num('t3.ciLow')} 至 ${num('t3.ciHigh')}。` }
    case 'abReview':
      return { from: 'write', text: '第二稿写好了，甲请你复核。' }
    case 'abConflict':
      return { from: 'gate', text: '甲和乙对语气意见不同，我把两版摆好了，请您选一版。' }
    case 'applyNote': {
      const note = piNote(s)
      return { from: 'pi', text: `用 ${c.title.includes('A 版') ? 'A' : 'B'} 版。照下面这句改一下。`, quote: note && { by: 'pi', text: note.text } }
    }
    case 'signoff':
      return { from: 'gate', text: `「结果解读」可以定稿了，请您看一眼。${c.body.includes('没有录制') ? '您的批注还没有改进正文里。' : ''}` }
    case 'anchor':
      return { from: c.from, text: c.type === 'conflict' ? `我这句话里的年份和主样本对不上。主样本现在是 ${c.change!.before}。` : `我想把${s.anchors.find((x) => x.id === c.change!.anchor)!.label}从 ${c.change!.before}，改成 ${c.change!.after}。`, quote: { by: c.from, text: c.change!.reason } }
    case 'stale':
      return c.change ? { from: 'pi', text: `${c.title}，旧结果先别用。` } : { from: 'stat', text: `${c.title}，你看看要不要重跑。` }
  }
}

export function posts(s: AppState): Post[] {
  const open = new Map((['pi', 'jia', 'yi'] as Role[]).flatMap((r) => asks(s, r).filter((a) => a.card).map((a) => [a.card!, a] as const)))
  const out: Post[] = s.messages.map((m) => ({ id: m.id, order: orderOf(m.id), from: m.from, to: m.to, at: m.at, text: m.text, kind: m.task ? 'task' : 'msg', task: m.task, nodeId: m.nodeId }))
  for (const c of s.cards) {
    // 张老师自己改锚点也留一张记录，但不用发给自己
    if (c.status === 'draft' || c.from === c.to) continue
    const t = cardText(s, c)
    if (t) out.push({ id: c.id, order: orderOf(c.id) + 0.5, to: c.to, at: c.at, kind: isBot(t.from) ? 'work' : 'msg', ...t, ask: open.get(c.id), ghost: !isBot(t.from), result: c.status === 'done' ? c.result : undefined })
  }
  for (const r of runs(s)) {
    // 只是告诉一声的，不出按钮，看过就算
    if (r.id === 'r-w-v1' || (r.id === 'r-w-v2' && !draftOf(s, 'v1'))) out.push({ id: 'nt-gave', order: r.order + 0.05, from: 'write', to: 'yi', at: r.at, kind: 'work', text: '甲要求语气鲜明，所以这次没用「默认保守学术语气」。告诉你一声，不用回。' })
  }
  // 公开了的想法：另外两个人各收到一条。没公开的，这里一点都不出现
  for (const i of s.ideas) {
    if (!i.open) continue
    const others = (['pi', 'jia', 'yi'] as Role[]).filter((r) => r !== i.by)
    const quote = { by: i.by, text: i.text }
    for (const to of others) out.push({ id: `${i.id}-${to}`, order: i.open.seq, from: i.by, to, at: i.open.at, kind: 'idea', idea: i.id, text: `我有个想法：“${i.text}”` })
    i.replies.forEach((r, k) => out.push({ id: `${i.id}-r${k}`, order: r.seq, from: r.by, to: i.by, at: r.at, kind: 'msg', text: r.kind === 'like' ? '支持你这个想法。' : r.text, quote }))
    if (i.tried) for (const to of ['jia', 'yi'] as Role[]) out.push({ id: `${i.id}-t-${to}`, order: i.tried.seq, from: 'pi', to, at: i.tried.at, kind: 'msg', text: `${to === i.by ? '你' : MEMBERS[i.by].name}这个想法，我们试试看。地图上已经是正式的一步。`, quote })
  }
  // Bot 想记一条规律，要人批准
  for (const p of proposals(s)) out.push({ id: p.id, order: p.order, from: p.bot, to: p.to, at: p.at, kind: 'suggest', text: `我想${p.into === p.bot ? '' : `让${spaced(BOTS[p.into].name)}`}记住一条：“${p.text}”。${p.why}`, ask: asks(s, p.to).find((a) => a.id === p.id), result: p.answer && (!p.answer.keep ? '没批准，不记' : p.answer.text === p.text ? '批准了，已经记住' : `改成“${p.answer.text}”，已经记住`) })
  // 检查 Bot 的建议
  for (const r of runs(s)) {
    if (r.bot !== 'check' || r.out?.t !== 'checks') continue
    const d = draftOf(s, r.out.id)!
    const bad = d.checks.filter((c) => !c.ok)
    if (bad.length) {
      const ask = asks(s, 'jia').find((a) => a.id === 'need-test')
      out.push({ id: `sg-${d.id}`, order: r.order, from: 'check', to: 'jia', at: r.at, kind: 'suggest', text: `初稿没过「${bad.map((c) => REDLINES[c.id].name).join('、')}」。建议补一份倒 U 型检验。`, ask, result: s.drafts.length > 1 ? '检验补好了' : s.cards.some((c) => c.kind === 'handoff' && c.status !== 'draft') ? '已请乙补检验' : undefined })
    } else if (d.id === 'v2') {
      out.push({ id: 'sg-v2', order: r.order, from: 'check', to: 'yi', at: r.at, kind: 'suggest', text: `第二稿三条红线都过了。建议复核时留意：${closeTip()}`, result: s.phase === 'passed' ? undefined : '你已经复核过' })
    }
  }
  return out.sort((a, b) => a.order - b.order)
}

export function threads(s: AppState, role: Role): Thread[] {
  const map = new Map<Party, Post[]>()
  const put = (k: Party, p: Post) => map.set(k, [...(map.get(k) ?? []), p])
  for (const r of ['pi', 'jia', 'yi'] as Role[]) if (r !== role) map.set(r, [])
  for (const p of posts(s)) {
    // 和总管的对话只在总管那里，其余都按对方归到会话里
    if (p.to === role && p.from !== 'main') put(p.from, p)
    else if (p.from === role && p.to !== 'main') put(p.to, p)
  }
  return [...map].map(([key, list]) => {
    const seen = s.seen[role][key] ?? 0
    return { key, posts: list, unread: list.filter((p) => p.from === key && p.order > seen && !p.result && p.task !== 'done' && !(isBot(key) && p.kind === 'msg')).length, waiting: list.some((p) => p.to === role && (p.ask || p.task === 'open')), last: list.at(-1) }
  }).sort((a, b) => (b.last?.order ?? -1) - (a.last?.order ?? -1))
}
export const unreadTotal = (s: AppState, role: Role) => threads(s, role).reduce((n, t) => n + t.unread, 0)
export const partyName = (p: Party) => (isBot(p) ? BOTS[p].name : MEMBERS[p].name)
/** 在别人眼里，Bot 要带上主人 */
export const partyFull = (p: Party, me: Role) => (isBot(p) && BOTS[p].owner && BOTS[p].owner !== me ? `${MEMBERS[BOTS[p].owner!].name}的${BOTS[p].name}` : partyName(p))
