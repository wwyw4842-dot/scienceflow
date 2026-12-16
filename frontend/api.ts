/**
 * 找本机后端。联网的代码只放这里，只有 store.tsx 能用它；填 key 那一处除外，见 ui/KeyCard.tsx。
 * 后端没开，或者答的不是约定的样子，都算没开，界面退回录好的那一套。
 */
import type { Ev } from './src/domain/fold'
import type { BotId, Role } from './src/domain/types'

/** off：后端没开；replay：开着，但只放录制；codex：真跑 */
export type Agent = 'off' | 'replay' | 'codex'
export type How = 'stop' | 'go' | 'say'
export interface Made { name: string; when: string; by: Role; bot: BotId | ''; at: string; only: string; on: boolean; kind?: string; url?: string; command?: string; args?: string[]; source?: string; version?: string }
/** 等人点头的条子。may：我能不能点 */
export interface Slip { id: string; what: string; line: string; by: Role; at: string; may: boolean }
export interface Library { skills: Made[]; mcps: Made[]; plugins: Made[]; asks: Slip[] }
export type Got<T> = T | { error: string }

async function call<T>(method: 'GET' | 'POST', path: string, as: Role, body?: object): Promise<Got<T>> {
  try {
    const r = await fetch(`/api/${path}?as=${as}`, { method, cache: 'no-store', ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
    const x = await r.json()
    return x && typeof x === 'object' ? x : { error: '后端没开' }
  } catch {
    return { error: '后端没开' }
  }
}

export async function hello(as: Role): Promise<Agent> {
  const x = await call<{ agent: Agent }>('GET', 'hello', as)
  return 'agent' in x && (x.agent === 'codex' || x.agent === 'replay') ? x.agent : 'off'
}
/** 派活，大家看得到。马上返回编号。memory 只放大家都能看的 */
export const say = (as: Role, bot: BotId, text: string, memory: string) => call<{ run: string; ahead: number }>('POST', 'say', as, { bot, text, memory })
/** 私下聊天，只有本人看得到。text 是空的就是没连上 */
export const chat = (as: Role, bot: BotId, text: string) => call<{ text: string | null }>('POST', 'chat', as, { bot, text })
/** n 是 0 就是整趟 */
export const steer = (as: Role, run: string, n: number, how: How, words?: string) => call<{ warn: string }>('POST', 'steer', as, { run, n, how, words })
export const library = (as: Role) => call<Library>('GET', 'library', as)
export const flip = (as: Role, what: string, x: Made) => call<object>('POST', 'library/switch', as, { what, name: x.name, only: x.only, on: !x.on })
export const allow = (as: Role, id: string, yes: boolean) => call<object>('POST', 'library/allow', as, { id, yes })

/** 一条一条收事件，断了就说一声。只在 hello 成了以后才连，不然浏览器会报错。返回关掉它的办法 */
export function follow(as: Role, after: number, on: (e: Ev) => void, lost: () => void) {
  const from = new EventSource(`/api/events?as=${as}&after=${after}`)
  from.onmessage = (m) => on(JSON.parse(m.data))
  from.onerror = () => { from.close(); lost() }
  return () => from.close()
}
