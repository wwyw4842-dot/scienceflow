/**
 * 连了课题组服务器以后，三台电脑怎么看到一样的东西。
 * 大家的动作在服务器上排好先后，每台电脑照同一个先后从头算一遍，算出来就一样，不用比对谁的新。
 * 私下的动作（跟 Bot 的对话、没公开的想法）只在本人电脑上，不占公开的号，编号另开一段。
 */
import { botOf } from './bots'
import { when, type Ev } from './fold'
import { homeOf, ideaWhyNot, toIdea } from './ideas'
import { mayTeach, toRemember } from './memory'
import { LATE } from './paper'
import { initialState, reduce, type Action } from './state'
import type { AppState, BotId, Role } from './types'

/** 还没等到服务器回话的动作，先照着显示 */
export interface Waiting { id: string; act: Action; private?: boolean; to?: Role }
/** n：公开的动作数到第几个；own：私下用到哪个号 */
export interface Shared { s: AppState; n: number; own: number }
export const blank = (): Shared => ({ s: initialState(), n: 0, own: 0 })

/** 第 n 个公开的动作，编号从 n 万开始；私下的从 n 万零几千开始，每人一段，谁都不会撞上 */
const STEP = 10_000
const ROOM: Record<Role, number> = { pi: 4000, jia: 6000, yi: 8000 }

/** 下一个私下的动作用哪个号 */
export const ownSeq = (x: Shared, me: Role) => Math.max(x.own + 1, x.n * STEP + (ROOM[me] ?? 2000))

/** 往前走一步。after：本机的事件排到第几号，稿子靠它排先后 */
export function step(x: Shared, a: Action | { type: 'hidden' }, me: Role, isPrivate: boolean, after: number, now?: string): Shared {
  const n = isPrivate ? x.n : x.n + 1
  if (a.type === 'hidden') return { ...x, n }
  const seq = isPrivate ? (a as { seq?: number }).seq ?? ownSeq(x, me) : n * STEP
  const from = { ...x.s, seq, ...(now && { now }) }
  // 别的窗口、别的电脑改的稿子，按到了本机的先后排
  const next = reduce(from, a.type === 'pen' || a.type === 'back' ? { ...a, after } : a)
  if (next === from) return { ...x, n }
  for (const d of next.drafts) if (!x.s.drafts.some((y) => y.id === d.id)) d.after = after
  return { s: next, n, own: isPrivate ? next.seq : x.own }
}

interface Data { id: string; who: Role; act?: Action | { type: 'hidden' }; own?: boolean; refused?: string }
/** 收到一个确定了的动作。没成的，refused 里是原因 */
export function take(x: Shared, e: Ev, me: Role): Shared {
  const d = e.data as unknown as Data
  return d.act ? step(x, d.act, me, !!d.own, e.seq, when(e.at)) : x
}
/** 现在该显示的：确定了的，加上自己刚做、还没回话的 */
export const ahead = (x: Shared, list: Waiting[], me: Role, after: number): Shared => list.reduce((y, w) => step(y, w.act, me, !!w.private, after + LATE), x)

/** 这条要不要放出来。登录以前这台电脑上的，公开的、稿子都不算，自己的对话还在。没连服务器，别人的就不放 */
export const counts = (e: Ev, on: boolean, from: number): boolean => on ? e.seq > from || e.kind === 'bots' || (!!e.to && e.kind !== 'para' && (e.kind !== 'act' || !!(e.data as unknown as Data).own)) : e.kind !== 'act' && !e.data.from

const ownerOf = (b: BotId | 'all') => (b === 'all' ? null : botOf(b).owner)
/** 一个动作给谁看。跟 Bot 的对话、教自己的 Bot、没公开的想法，都不出这台电脑 */
export function outgoing(s: AppState, a: Action): Omit<Waiting, 'id'>[] {
  const mine = [{ act: a, private: true }]
  const all = [{ act: a }]
  const idea = 'id' in a ? s.ideas.find((i) => i.id === a.id) : undefined
  const hush = (pi: boolean, as: Role): Omit<Waiting, 'id'>[] => (pi && as !== 'pi' ? [{ act: a, to: 'pi' }] : mine)
  switch (a.type) {
    case 'chat': {
      // 话里让它记住的、说出来的想法，各走各的
      const keep = toRemember(a.text)
      const thought = toIdea(a.text)
      return [
        { act: { ...a, plain: true }, private: true },
        ...(keep && mayTeach(a.as, a.bot) ? outgoing(s, { type: 'memoAdd', as: a.as, bot: a.bot, text: keep }) : []),
        ...(thought && (a.bot === 'main' || a.bot === homeOf(a.as)) && !ideaWhyNot(s, a.as, thought) ? outgoing(s, { type: 'ideaAdd', as: a.as, text: thought }) : []),
      ]
    }
    case 'chatName': case 'chatDrop': case 'show': case 'see':
      return mine
    case 'pen': case 'back':
      return a.only ? mine : all
    case 'message':
      return [{ act: a, to: a.to }]
    case 'ideaAdd':
      return s.ideaView === 'all' ? all : hush(s.ideaView === 'pi', a.as)
    case 'ideaDrop': case 'ideaKeep':
      return hush(!!idea?.pi, a.as)
    case 'ideaShare':
      // 别人那里还没有这个想法，原话一起带上
      return [{ act: { ...a, ...(idea && { idea: { text: idea.text, at: idea.at } }) } }]
    case 'memoAdd':
      return ownerOf(a.bot) ? mine : all
    case 'memoEdit': case 'memoDrop': case 'memoRestore': {
      const m = s.memos.find((x) => x.id === a.id)
      return m && ownerOf(m.bot) ? mine : all
    }
    default:
      return all
  }
}
