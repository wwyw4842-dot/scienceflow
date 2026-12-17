/**
 * 找本机后端。联网的代码只放这里，只有 store.tsx 能用它；填 key 那一处除外，见 ui/KeyCard.tsx。
 * 后端没开，或者答的不是约定的样子，都算没开，界面退回录好的那一套。
 */
import type { Ev } from './src/domain/fold'
import type { Action } from './src/domain/state'
import type { Waiting } from './src/domain/sync'
import type { ArtifactDef } from './src/domain/stats'
import type { BotId, KeyRow, ModuleId, OwnBot, OwnId, PresetOverride, Role, TeamMember } from './src/domain/types'

/** off：后端没开；replay：开着，但只放录制；login：要真跑，还没登录；codex：真跑（含 CodeBuddy） */
export type Agent = 'off' | 'replay' | 'login' | 'codex'
export type Engine = 'codex' | 'codebuddy'
export type How = 'stop' | 'go' | 'say'
export interface Made { name: string; when: string; by: Role; bot: BotId | ''; at: string; only: string; on: boolean; kind?: string; url?: string; command?: string; args?: string[]; source?: string; version?: string; key?: string; missingKey?: boolean }
/** 等人点头的条子。may：我能不能点 */
export interface Slip { id: string; what: string; line: string; by: Role; at: string; may: boolean }
export interface Library { skills: Made[]; mcps: Made[]; plugins: Made[]; asks: Slip[] }
/** 说一句时带的：哪个对话、现在的稿子、人正看着哪个小节。memory 只放大家都能看的 */
export interface Say { thread?: string; draft?: { n: number; text: string; part: string; id?: string }[]; part?: string; memory?: string }
export type Got<T> = T | { error: string }

function request(method: string, path: string, as: string, body?: object) {
  return fetch(`/api/${path}${path.includes('?') ? '&' : '?'}as=${encodeURIComponent(as)}`, { method, cache: 'no-store', ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
}

export const research = (user: string, group: string, body: object) =>
  request('POST', 'research?group=' + encodeURIComponent(group), user, body)

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, as: Role, body?: object): Promise<Got<T>> {
  try {
    const r = await request(method, path, as, body)
    const x = await r.json()
    return x && typeof x === 'object' ? x : { error: '后端没开' }
  } catch {
    return { error: '后端没开' }
  }
}

let lastEngine: Engine = 'codex'
let lastCanPackage = false
export const currentEngine = (): Engine => lastEngine
export const hasLocalPackage = (): boolean => lastCanPackage

export async function hello(as: Role): Promise<Agent> {
  const x = await call<{ agent: Agent; engine?: Engine; canPackage?: boolean }>('GET', 'hello', as)
  if ('agent' in x && ['codex', 'login', 'replay'].includes(x.agent)) {
    lastEngine = x.engine === 'codebuddy' ? 'codebuddy' : 'codex'
    lastCanPackage = !!x.canPackage
    return x.agent
  }
  return 'off'
}
/** 说一句就是一趟活，马上返回编号，回答和过程都在事件里。跟总管说的大家看得到，跟别的 Bot 说的只有本人看得到。open：张老师派的任务，交给哪个 Bot 都大家看得到 */
export const say = (as: Role, bot: BotId, text: string, more: Say, open = bot === 'main') => call<{ run: string; ahead: number; warn?: string }>('POST', open ? 'say' : 'chat', as, { bot, text, ...more })
/** 删对话：后端把对应的会话一起清掉 */
export const dropThread = (as: Role, bot: BotId, thread: string) => call<object>('POST', 'thread/drop', as, { bot, thread })
/** n 是 0 就是整趟 */
export const steer = (as: Role, run: string, n: number, how: How, words?: string) => call<{ warn: string }>('POST', 'steer', as, { run, n, how, words })
export const library = (as: Role) => call<Library>('GET', 'library', as)
export const flip = (as: Role, what: string, x: Made) => call<object>('POST', 'library/switch', as, { what, name: x.name, only: x.only, on: !x.on })
export const allow = (as: Role, id: string, yes: boolean) => call<object>('POST', 'library/allow', as, { id, yes })
export interface AddMcpInput { name: string; kind: 'http' | 'stdio'; url?: string; command?: string; args?: string[]; key?: string; scope: 'team' | 'self' }
export interface AddMcpReply { ok?: boolean; name?: string; warn?: string; mcp?: { name?: string; key?: string; missingKey?: boolean }; library?: Library }
export const addMcp = (as: Role, x: AddMcpInput) => call<AddMcpReply>('POST', 'tools/mcp/add', as, { who: as, ...x })
export async function fetchResearchTables(as: Role): Promise<Record<string, ArtifactDef>> {
  const x = await call<{ tables?: Record<string, ArtifactDef> }>('GET', 'research/tables', as)
  return 'tables' in x && x.tables && typeof x.tables === 'object' ? x.tables : {}
}
/** 封装的 Bot（含自建列表与预置覆盖）。改动以后都还回最新状态 */
export interface BotsReply { bots: OwnBot[]; presets?: Record<string, PresetOverride> }
export interface BotPatch { id: BotId; name?: string; mark?: string; job?: string; soul?: string; modules?: ModuleId[]; canWriteDraft?: boolean; canSaveTable?: boolean; reset?: boolean }
export interface NewBotInput { name: string; mark?: string; job: string; color?: string; modules?: ModuleId[]; canWriteDraft?: boolean; canSaveTable?: boolean }
export const bots = (as: Role) => call<BotsReply>('GET', 'bots', as)
export const makeBot = (as: Role, x: NewBotInput) => call<BotsReply & { id: OwnId }>('POST', 'bots', as, x)
export const setBot = (as: Role, x: BotPatch) => call<BotsReply>('POST', 'bots/set', as, x)
export const dropBot = (as: Role, id: BotId) => call<BotsReply>('POST', 'bots/drop', as, { id })

/* ---------- 课题组服务器 ---------- */
/** on：在这台电脑上登录了。waiting：还没送上去的动作 */
export interface Team { on: boolean; group?: string; why?: string; online?: boolean; from?: number; person?: { id: Role; name: string; can: string[] }; waiting?: { id: string; act: Action }[] }
export async function team(): Promise<Team> {
  const x = await call<Team>('GET', 'team', 'jia')
  return 'on' in x && typeof x.on === 'boolean' ? x : { on: false }
}
export const checkGroup = (group: string) => call<{ group: string }>('POST', 'team/group', 'jia', { group })
export const teamIn = (group: string, person: string, password: string, invite?: string, name?: string) =>
  call<Team>('POST', invite === undefined ? 'team/login' : 'team/register', 'jia', { group, person, password, invite, name })
export interface Profile { name: string; display: string }
export const profile = (as: Role, group: string, name?: string) =>
  call<Profile>(name === undefined ? 'GET' : 'PUT', `team/profile?group=${encodeURIComponent(group)}`, as, name === undefined ? undefined : { name })
export const teamOut = (as: Role) => call<Team>('POST', 'team/logout', as, {})
/** 张老师发 key。只写是谁就是收回，什么都不写就是看名单 */
export const teamMembers = (as: Role, group: string) => call<{ members: TeamMember[] }>('GET', `team/members?group=${encodeURIComponent(group)}`, as)
export const teamKeys = (as: Role, person?: Role, key?: string) => call<{ keys: KeyRow[] }>(!person ? 'GET' : key ? 'PUT' : 'DELETE', 'team/keys', as, person && { person, key })
/** private：只留在这台电脑上；to：只给那个人看 */
export const act = (as: Role, x: Waiting) => call<object>('POST', 'act', as, { id: x.id, act: x.act, private: !!x.private, ...(x.to && { to: x.to }) })

/** 在这台电脑上弹出 ChatGPT 的登录页 */
export const login = (as: Role) => call<object>('POST', 'login', as, {})
/** Bot 在哪几个文件夹里干活。每个对话各选各的，第一个是主的 */
export const folders = (as: Role, bot: BotId, thread: string) => call<{ folders: string[] }>('GET', `folder?bot=${bot}&thread=${thread}`, as)
/** ask：弹出系统的选择窗口，加一个；drop：去掉一个 */
export const setFolder = (as: Role, bot: BotId, thread: string, x: { how: 'ask' } | { how: 'drop'; path: string }) => call<{ folders: string[] }>('POST', 'folder', as, { bot, thread, ...x })
/** 全组的资料，名单在事件里 */
export async function share(as: Role, f: File): Promise<Got<{ id: string }>> {
  try {
    return await (await fetch(`/api/files?as=${as}&name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f })).json()
  } catch {
    return { error: '后端没开' }
  }
}
export const dropFile = (as: Role, id: string) => call<object>('POST', 'files/drop', as, { id })
/** 取一份资料的内容 */
export async function load(src: string, name: string): Promise<File | null> {
  const r = await fetch(src).catch(() => null)
  return r?.ok ? new File([await r.blob()], name) : null
}

/** 一条一条收事件，断了就说一声。只在 hello 成了以后才连，不然浏览器会报错。返回关掉它的办法 */
export function follow(as: Role, after: number, on: (e: Ev) => void, lost: () => void) {
  const from = new EventSource(`/api/events?as=${as}&after=${after}`)
  from.onmessage = (m) => on(JSON.parse(m.data))
  from.onerror = () => { from.close(); lost() }
  return () => from.close()
}
