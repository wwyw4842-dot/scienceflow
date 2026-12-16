/**
 * 聊天页上的一行行，和左边列的对话。都从消息和记录推导，不另存。
 * 每个 Bot 能开几个对话。编号空着的是第一个：总管的第一个对话是大家共同的故事线，别的 Bot 的还有它以前做过的事。
 */
import { MEMBERS } from './copy'
import { orderOf, type Run } from './runs'
import { shortTitle } from './state'
import type { AppState, BotId, Party, Role } from './types'

export type Line = { id: string; order: number } & ({ t: 'said'; by: Party; text: string; at: string; about?: string } | { t: 'did'; by: Role; text: string; at: string } | { t: 'run'; r: Run })

/** 总管的第一个对话：课题组三个人看到的是同一条故事线 */
function story(s: AppState): Line[] {
  const out: Line[] = []
  for (const u of s.utterances)
    if (['结果解读与成文', '改判规范', '批注'].includes(u.where) || u.where.endsWith('变更提议'))
      out.push({ id: u.id, order: orderOf(u.id), t: 'said', by: u.by, text: u.text, at: u.at, about: u.where.endsWith('变更提议') ? `提议改${u.where.replace('变更提议', '')}，理由是` : u.where === '批注' ? '写了批注' : undefined })
  for (const e of s.trace)
    if (['interpret', 'anchors'].includes(e.node) && e.by && (e.kind === 'decide' || e.kind === 'final'))
      out.push({ id: e.id, order: orderOf(e.id), t: 'did', by: e.by, text: e.title.replace(/^(张老师|乙)/, '') + (e.quote ? `：“${e.quote}”` : ''), at: e.at })
  return out
}
const root = (r: Run) => !r.id.includes('/')

export function linesOf(s: AppState, bot: BotId, thread: string, me: Role, list: Run[]): Line[] {
  const main = bot === 'main'
  // 我在别的对话里说的，留在那个对话里。别人在自己的对话里派的公开的活，在第一个对话里看得到
  const here = (r: Run) => (root(r) && r.thread && r.who === me ? r.thread === thread : !thread)
  const mine = list.filter((r) => here(r) && (main ? !r.only || r.bot === 'main' : r.bot === bot) && (!main || orderOf('c10') < r.order))
  const ids = new Set(mine.map((r) => r.id))
  // 交给别的 Bot 的那一趟，收在上面一趟里，不单列
  const top = mine.filter((r) => root(r) || !ids.has(r.id.split('/')[0]))
  const said = s.messages.filter((m) => (m.thread ?? '') === thread && ((m.from === me && m.to === bot) || (m.from === bot && m.to === me)))
  const told = new Set(said.map((m) => m.run))
  const cut = s.chats.find((c) => c.bot === bot && c.by === me && c.id === thread)?.cut
  return [
    ...(main && !thread ? story(s) : []),
    ...said.map((m): Line => ({ id: m.id, order: orderOf(m.id), t: 'said', by: m.from, text: m.text, at: m.at })),
    // 这个窗口里没有存下的话：别人说的、录好的、换了浏览器的
    ...top.flatMap((r): Line[] => (r.words && root(r) && !told.has(r.id) ? [{ id: `${r.id}-w`, order: r.order - 1e-7, t: 'said', by: r.who ?? r.by, text: r.words, at: r.at }] : [])),
    ...top.map((r): Line => ({ id: r.id, order: r.order, t: 'run', r })),
  ].filter((l) => !cut || (l.t === 'run' && l.r.began ? l.r.began >= cut.t : l.order > cut.seq)).sort((a, b) => a.order - b.order)
}

/** done：做完了几件，比看过的多就是有没看的 */
export interface Talking { id: string; name: string; last: number; busy: boolean; done: number; empty: boolean }
/** 我跟这个 Bot 的对话，最近的在上面 */
export function chatsOf(s: AppState, bot: BotId, me: Role, list: Run[]): Talking[] {
  const own = s.chats.filter((c) => c.bot === bot && c.by === me)
  const ids = new Set(['', ...own.map((c) => c.id), ...list.filter((r) => root(r) && r.bot === bot && r.who === me).map((r) => r.thread ?? '')])
  for (const c of own) if (c.off) ids.delete(c.id)
  return [...ids].map((id): Talking => {
    const lines = linesOf(s, bot, id, me, list)
    const words = lines.find((l) => l.t === 'said' && l.by === me)
    return {
      id, empty: !lines.length, last: lines.at(-1)?.order ?? 0,
      name: own.find((c) => c.id === id)?.name ?? (words?.t === 'said' ? shortTitle(words.text) : bot === 'main' ? '课题进度' : '以前做的'),
      busy: lines.some((l) => l.t === 'run' && !!l.r.began && l.r.status === 'run'),
      done: lines.filter((l) => l.t === 'run' && !!l.r.began && l.r.status !== 'run').length,
    }
  }).sort((a, b) => b.last - a.last)
}
export const seenKey = (bot: BotId, id: string) => `chat:${bot}/${id}`
export const nameOf = (r: Role, me: Role) => (r === me ? '你' : MEMBERS[r].name)
/** 路由里是哪个对话：c- 开头的才是 */
export const threadIn = (sub?: string) => (sub?.startsWith('c-') ? sub.slice(2) : '')
export const chatHref = (bot: BotId, id = '') => `bot/${bot}${id && `/c-${id}`}`
/** 新对话的编号：只有字母和数字 */
export const newThread = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
