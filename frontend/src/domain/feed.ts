/**
 * 消息：张老师派的任务、同学说的话、别人的 Bot 发来的结果、检查 Bot 的建议。
 * 会话按“对方是谁”来分，和聊天软件一样。卡片和检查结果从状态推导，不另存。
 */
import { asks, type Ask } from './asks'
import { BOTS, isBot } from './bots'
import { MEMBERS, REDLINES } from './copy'
import { orderOf, runs } from './runs'
import { draftOf, jiaWords, piNote } from './state'
import { U, U_ESTIMATE, num } from './stats'
import type { AppState, Card, Message, Party, Role } from './types'

export interface Post {
  id: string
  order: number
  from: Party
  to: Party
  at: string
  text: string
  quote?: { by: Role; text: string }
  kind: 'msg' | 'task' | 'suggest' | 'work'
  task?: Message['task']
  /** 还没回的问题，直接在消息里回 */
  ask?: Ask
  /** 已经处理的结果 */
  result?: string
}
export interface Thread { key: Party; posts: Post[]; unread: number; waiting: boolean; last?: Post }

const cardText = (s: AppState, c: Card): { from: Party; text: string; quote?: Post['quote'] } | null => {
  const words = jiaWords(s)
  switch (c.kind) {
    case 'relay': {
      const u = s.utterances.find((x) => x.id === c.utteranceId)
      return u ? { from: c.from, text: '我替你记了一句话，你确认一下。', quote: { by: u.by, text: u.text } } : { from: c.from, text: c.title }
    }
    case 'override':
      return { from: 'write', text: '甲要求语气鲜明，这次没用「默认保守学术语气」。告诉你一声。' }
    case 'handoff':
      return { from: 'jia', text: `请你补一份倒 U 型检验，结果要有拐点和置信区间。${c.note ? `\n${c.note}` : ''}`, quote: words && { by: 'jia', text: words.text } }
    case 'handoffReturn':
      return { from: 'stat', text: `倒 U 型检验做完了，结果支持。拐点 ${num('t3.turning')}，95% 区间 ${num('t3.ciLow')} 至 ${num('t3.ciHigh')}。` }
    case 'abReview':
      return { from: 'jia', text: '第二稿写好了，帮我看一遍。' }
    case 'abConflict':
      return { from: 'gate', text: '甲和乙对语气意见不同，我把两版摆好了，请您选一版。' }
    case 'applyNote': {
      const note = piNote(s)
      return { from: 'pi', text: `${c.title.replace('张老师采用', '用')}。`.replace('，并留了批注', ''), quote: note && { by: 'pi', text: note.text } }
    }
    case 'signoff':
      return { from: 'gate', text: `「结果解读」可以定稿了，请您看一眼。${c.body.includes('没有录制') ? '您的批注还没有改进正文里。' : ''}` }
    case 'anchor':
      return { from: c.from, text: `想把${c.title.replace('：', '从 ').replace(' 改为 ', '，改成 ')}，可以吗？`, quote: { by: c.from, text: c.change!.reason } }
    case 'stale':
      return c.change ? { from: 'pi', text: `我更新了锚点。${c.title}，旧结果先别用。` } : { from: 'stat', text: `${c.title}，你看看要不要重跑。` }
  }
}

export function posts(s: AppState): Post[] {
  const open = new Map((['pi', 'jia', 'yi'] as Role[]).flatMap((r) => asks(s, r).filter((a) => a.card).map((a) => [a.card!, a] as const)))
  const out: Post[] = s.messages.map((m) => ({ id: m.id, order: orderOf(m.id), from: m.from, to: m.to, at: m.at, text: m.text, kind: m.task ? 'task' : 'msg', task: m.task }))
  for (const c of s.cards) {
    if (c.status === 'draft') continue
    const t = cardText(s, c)
    if (t) out.push({ id: c.id, order: orderOf(c.id) + 0.5, to: c.to, at: c.at, kind: isBot(t.from) ? 'work' : 'msg', ...t, ask: c.status === 'open' ? open.get(c.id) : undefined, result: c.status === 'done' ? c.result : undefined })
  }
  // 检查 Bot 的建议
  for (const r of runs(s)) {
    if (r.bot !== 'check' || r.out?.t !== 'checks') continue
    const d = draftOf(s, r.out.id)!
    const bad = d.checks.filter((c) => !c.ok)
    if (bad.length) {
      const ask = asks(s, 'jia').find((a) => a.id === 'need-test')
      out.push({ id: `sg-${d.id}`, order: r.order, from: 'check', to: 'jia', at: r.at, kind: 'suggest', text: `初稿没过「${bad.map((c) => REDLINES[c.id].name).join('、')}」。建议补一份倒 U 型检验，你的话不用改。`, ask, result: ask ? undefined : '已处理' })
    } else if (d.id === 'v2') {
      const gap = (U_ESTIMATE.xMax - U.turning).toFixed(2)
      out.push({ id: 'sg-v2', order: r.order, from: 'check', to: 'yi', at: r.at, kind: 'suggest', text: `第二稿三条红线都过了。提醒一句：拐点 ${num('t3.turning')} 离样本上界 ${num('t3.xMax')} 只差 ${gap}，复核时可以看看语气是不是太满。` })
    }
  }
  return out.sort((a, b) => a.order - b.order)
}

export function threads(s: AppState, role: Role): Thread[] {
  const map = new Map<Party, Post[]>()
  const put = (k: Party, p: Post) => map.set(k, [...(map.get(k) ?? []), p])
  for (const r of ['pi', 'jia', 'yi'] as Role[]) if (r !== role) map.set(r, [])
  for (const p of posts(s)) {
    // 和自己、总管的对话留在 Bot 聊天里，不进消息
    if (p.to === role && !(isBot(p.from) && p.kind === 'msg')) put(p.from, p)
    else if (p.from === role && !isBot(p.to)) put(p.to, p)
  }
  return [...map].map(([key, list]) => {
    const seen = s.seen[role][key] ?? 0
    return { key, posts: list, unread: list.filter((p) => p.from === key && p.order > seen).length, waiting: list.some((p) => p.ask || (p.task === 'open' && p.to === role)), last: list.at(-1) }
  }).sort((a, b) => (b.last?.order ?? -1) - (a.last?.order ?? -1))
}
export const unreadTotal = (s: AppState, role: Role) => threads(s, role).reduce((n, t) => n + t.unread, 0)
export const partyName = (p: Party) => (isBot(p) ? BOTS[p].name : MEMBERS[p].name)
/** 在别人眼里，Bot 要带上主人 */
export const partyFull = (p: Party, me: Role) => (isBot(p) && BOTS[p].owner && BOTS[p].owner !== me ? `${MEMBERS[BOTS[p].owner!].name}的${BOTS[p].name}` : partyName(p))
