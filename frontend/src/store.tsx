import * as api from '../api'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { whoIn } from './domain/account'
import { DEFAULT_MODULES, isCore, setOwnBots } from './domain/bots'
import { MEMBERS } from './domain/copy'
import { fold, when, type Ev } from './domain/fold'
import { publicMemory } from './domain/memory'
import { homeOf } from './domain/ideas'
import { held, spread, ticksOf } from './domain/live'
import { RESULT, carry, nowOf, paperOf, type Part } from './domain/paper'
import { ahead, blank, counts, outgoing, ownSeq, step, take, type Shared, type Waiting } from './domain/sync'
import { orderOf, runs, type Run } from './domain/runs'
import { AUTO, SCHEMA, autoStep, isStopped, initialState, reduce, stateAt, type Action, type AutoStep } from './domain/state'
import { setLiveArtifacts, type ArtifactDef } from './domain/stats'
import type { AppState, ArtifactId, BotId, KeyRow, NumRef, OwnBot, OwnId, PresetOverride, Role, Show, TeamFile } from './domain/types'
import { gap, lengthOf, reel } from './replay/reel'

const KEY = 'scienceflow-prototype'
/** 没开后端时，自己建的 Bot 与预置覆盖存在这里 */
const BOTS_KEY = 'scienceflow-bots'
const PRESETS_KEY = 'sf-presets-v1'

/** after：做完以后的状态，只在本机内存里；ids：这次会干的几趟活；tick：放到第几拍。ids 为空就只显示一句话。auto：总管自己接着做的，没人点 */
export interface Job { title: string; after: AppState | null; ids: string[]; tick: number; auto?: AutoStep }
const TICK = 240
const PAGES = ['bot', 'msg', 'trace', 'library', 'map', 'me'] as const
export interface Route { page: (typeof PAGES)[number]; id?: string; sub?: string }
/** 右侧抽屉：完整的表，或者选数据 */
export type Panel = { t: 'table'; id: ArtifactId } | { t: 'data' } | null

interface Store {
  s: AppState
  role: Role
  route: Route
  job: Job | null
  toast: string | null
  source: { ref: NumRef; x: number; y: number } | null
  panel: Panel
  setPanel: (p: Panel) => void
  /** quiet：做不了也不提示，用于“已读”这类自动动作 */
  act: (a: Action, quiet?: boolean) => boolean
  /** 回放一段录制：先显示进度，再落状态 */
  play: (title: string, a: Action[], then?: () => void) => void
  /** 不看过程，直接看结果 */
  skip: () => void
  /** 后端开着没有。codex 才真跑，其余照旧放录制 */
  agent: api.Agent
  engine: api.Engine
  canPackage: boolean
  checkAgent: () => void
  /** 后端推来的事件，只在内存里，换人就清空。别人私下的活后端不会推过来 */
  events: Ev[]
  /** 录好的引言，放过的，和放到一半的 */
  reels: { show: Show; events: Ev[] }[]
  playing: string | null
  playReel: (bot: BotId, what: Show['what'], thread: string, say: string) => void
  /** 现在这份稿子 */
  paper: Part[]
  /** 右边正看着哪个小节、哪一稿。没写 ver 就是最新的 */
  view: View
  look: (part: string, ver?: string) => void
  /** 自己建的 Bot，没删的。known：名单拿到了没有 */
  mine: OwnBot[]
  presets: Record<string, PresetOverride>
  known: boolean
  /** 建一个，还回编号；不行就还回原因 */
  makeBot: (x: api.NewBotInput) => Promise<{ id: OwnId } | { error: string }>
  setBot: (x: api.BotPatch) => Promise<boolean>
  dropBot: (id: OwnId) => Promise<boolean>
  /** 正在往后端送的话，还没开工 */
  asking: { key: string; text: string }[]
  /** 把自己打的话交给 Codex。跟总管说的大家看得到，跟别的 Bot 说的只有自己看得到。没送到就是 false */
  tell: (bot: BotId, text: string, thread?: string) => Promise<boolean>
  dropChat: (bot: BotId, id: string) => void
  /** 张老师派的任务：让自己的 Bot 开工。没接 Codex 就只在地图上排着 */
  begin: (id: string, text: string) => void
  /** 打断、插话、让它接着做。真跑的找后端，录好的记在状态里 */
  steer: (key: string, how: api.How, words?: string) => void
  /** 自己做的技能、接的 MCP、装的插件。后端没开就是空 */
  lib: api.Library | null
  flip: (what: string, x: api.Made) => void
  allow: (id: string, yes: boolean) => void
  addMcp: (x: api.AddMcpInput) => Promise<api.Got<api.AddMcpReply>>
  /** 全组的资料，新的在前。人传的、Bot 跑出来的都在，存在后端 */
  files: TeamFile[]
  share: (list: File[]) => void
  dropFile: (id: string) => void
  load: (src: string, name: string) => Promise<File | null>
  /** 这个对话在哪几个文件夹里干活。ask 弹出选择窗口 */
  folders: (bot: BotId, thread: string, x?: { how: 'ask' } | { how: 'drop'; path: string }) => Promise<string[] | null>
  login: () => void
  go: (to: string) => void
  /** 课题组服务器。空着是还没问到本机后端 */
  team: api.Team | null
  checkGroup: typeof api.checkGroup
  teamIn: (group: string, person: string, password: string, invite?: string, name?: string) => Promise<string>
  profile: api.Profile | null
  saveName: (name: string) => Promise<string>
  teamOut: () => void
  research: typeof api.research
  teamMembers: typeof api.teamMembers
  teamKeys: (person?: Role, key?: string) => Promise<api.Got<{ keys: KeyRow[] }>>
  /** 地址里写了是谁。没写就先选身份，这时 role 不算数 */
  signedIn: boolean
  setRole: (r: Role, to?: string) => void
  signOut: () => void
  jump: (stage: number) => void
  notify: (text: string) => void
  showSource: (v: Store['source']) => void
}

export interface View { part?: string; ver?: string }
export const talkKey = (bot: BotId, thread = '') => `${bot}/${thread}`
/** 现在几点，和别处的时间一个写法 */
export const clock = () => when(Date.now())

const Ctx = createContext<Store | null>(null)
export const useStore = () => useContext(Ctx)!

/** 正在放的几趟活，各自放到第几拍 */
export function useLive(): { r: Run; t: number }[] {
  const { job } = useStore()
  return useMemo(() => {
    if (!job?.after) return []
    const list = runs(job.after).filter((r) => job.ids.includes(r.id))
    const at = spread(list, job.tick)
    return list.map((r, i) => ({ r, t: at[i] })).filter((x) => x.t >= 0)
  }, [job])
}

/** 全部记录：录好的，加上真跑的。正在放的时候，手上那趟已经收尾的，先按收尾后的样子显示，免得看着像两趟一起做 */
export function useRuns(): Run[] {
  const { s, job, events, agent, reels, mine, presets } = useStore()
  // mine 或 presets 变了也重来一遍：名字要跟着换
  const real = useMemo(() => fold(events), [events, mine, presets])
  const tapes = useMemo(() => reels.flatMap((x) => fold(x.events).map((r) => ({ ...r, order: orderOf(x.show.id) + 0.3 }))), [reels, mine, presets])
  return useMemo(() => {
    const then = job?.after ? runs(job.after) : []
    const now = runs(s).map((r) => {
      const next = (r.status === 'run' ? then.find((x) => x.id === r.id && x.status !== 'run') : undefined) ?? r
      // 接上了真的，录好的就不装作还在跑；还没登录，只能看演示，照样能停、能插话，标明是录好的
      if (agent !== 'off' && agent !== 'codex' && next.status === 'run' && !next.began) return { ...next, recorded: true }
      if (agent === 'codex' && next.status === 'run' && !next.began) {
        return { ...next, status: 'ok' as const, recorded: true, line: '示例记录：稳健性检验（演示数据）', calls: next.calls.map((c) => ({ ...c, wait: undefined })) }
      }
      return next
    })
    const told = s.messages.filter((m) => m.after !== undefined)
    return [...now, ...tapes, ...real.filter((r) => r.began! >= s.epoch).map((r) => {
      // 跟着说的那句话走。别人说的，排在它开工前说的最后一句后面；比哪句都早的，排在第一句前面。交给别的 Bot 的，跟着总管那趟走
      const root = r.id.split('/')[0]
      const { order } = real.find((x) => x.id === root) ?? r
      const mine = s.messages.find((m) => m.run === root)
      const before = mine ?? told.findLast((m) => m.after! < order - 1e6)
      const at = before ? orderOf(before.id) + 0.3 : told.length ? orderOf(told[0].id) - 0.5 : 0
      return { ...r, ...(at && { order: at + (r.order - 1e6) * 1e-6 }), ...(agent === 'off' && r.status === 'run' && { status: 'warn' as const, line: `断开了，没等到结果：${r.task}` }) }
    })].sort((a, b) => a.order - b.order)
  }, [s, job?.after, real, tapes, agent])
}

function read(): AppState | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as AppState | null
    if (raw?.schema === SCHEMA) return raw
  } catch {
    /* 存档损坏或不能读，就用内存里的状态 */
  }
  return null
}
const load = () => read() ?? initialState()
function save(s: AppState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* 无痕模式下不能存，原型仍可用 */
  }
}
function readBots(): OwnBot[] {
  try {
    const x = JSON.parse(localStorage.getItem(BOTS_KEY) ?? '[]')
    return Array.isArray(x) ? x : []
  } catch {
    return []
  }
}
function readPresets(): Record<string, PresetOverride> {
  try {
    const x = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? '{}')
    return x && typeof x === 'object' && !Array.isArray(x) ? x : {}
  } catch {
    return {}
  }
}
const readRoute = (): Route => {
  const [page, id, ...rest] = location.hash.replace(/^#\/?/, '').split('/')
  const sub = rest.length ? rest.join('/') : undefined
  return (PAGES as readonly string[]).includes(page) ? { page: page as Route['page'], id: id || undefined, sub } : { page: 'bot', id: 'main' }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(load)
  const [who, setWho] = useState(() => whoIn(location.search))
  const role = who ?? 'jia'
  const [route, setRoute] = useState(readRoute)
  const [job, setJob] = useState<Job | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [source, showSource] = useState<Store['source']>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [local, setLocal] = useState(readBots)
  const [localPresets, setLocalPresets] = useState(readPresets)
  const live = useRef(s)
  const me = useRef(who)
  const timer = useRef(0)
  const toastTimer = useRef(0)

  const commit = useCallback((next: AppState) => {
    live.current = next
    setS(next)
    save(next)
  }, [])

  useEffect(() => {
    const onHash = () => {
      // 按“后退”会带回上一个人的地址。是谁只认最后一次选的，地址跟着改过来；退出以后什么都不带
      if (whoIn(location.search) !== me.current) {
        const url = new URL(location.href)
        if (me.current) url.searchParams.set('as', me.current)
        history.replaceState(null, '', me.current ? url : url.pathname)
      }
      setRoute(readRoute())
      showSource(null)
      setPanel(null)
    }
    // 同一浏览器开三个窗口时，状态互相同步
    const onStorage = (e: StorageEvent) => {
      if (e.key === BOTS_KEY) setLocal(readBots())
      if (e.key === PRESETS_KEY) setLocalPresets(readPresets())
      if (e.key !== KEY || joined.current?.on) return
      const next = load()
      live.current = next
      setS(next)
    }
    addEventListener('hashchange', onHash)
    addEventListener('popstate', onHash)
    addEventListener('storage', onStorage)
    return () => {
      removeEventListener('hashchange', onHash)
      removeEventListener('popstate', onHash)
      removeEventListener('storage', onStorage)
      clearTimeout(timer.current)
      clearTimeout(toastTimer.current)
    }
  }, [])

  const notify = useCallback((text: string) => {
    setToast(text)
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3600)
  }, [])

  /* ---------- 课题组服务器：连上以后，状态从大家的动作里算，不用存档 ---------- */
  const [team, setTeam] = useState<api.Team | null>(null)
  const joined = useRef<api.Team | null>(null)
  const shared = useRef<Shared>(blank())
  const waiting = useRef<Waiting[]>([])
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const redraw = useRef(0)
  const draw = useCallback(() => {
    redraw.current = 0
    const { s } = ahead(shared.current, waiting.current, me.current ?? 'jia', last.current)
    live.current = s
    setS(s)
  }, [])
  const hear = useCallback((e: Ev) => {
    const d = e.data as { id: string; refused?: string }
    const had = waiting.current.some((x) => x.id === d.id)
    waiting.current = waiting.current.filter((x) => x.id !== d.id)
    shared.current = take(shared.current, e, me.current ?? 'jia')
    if (had && d.refused) notify(d.refused)
    redraw.current ||= window.setTimeout(draw, 0)
  }, [draw, notify])
  const ask = useCallback(async () => {
    const now = await api.team()
    const was = joined.current
    if (was?.on && now.on && was.person?.id === now.person?.id && was.group === now.group) joined.current = { ...now, waiting: undefined }
    else if (was && (was.on || now.on)) return location.reload()          // 在别的窗口登录、退出了，或者过期了
    else {
      joined.current = now
      if (now.on && now.person) {
        waiting.current = now.waiting ?? []
        const url = new URL(location.href)
        url.searchParams.set('as', now.person.id)
        me.current = now.person.id
        history.replaceState(null, '', url)
        setWho(now.person.id)
        draw()
      }
    }
    setTeam((x) => (JSON.stringify(x) === JSON.stringify(joined.current) ? x : joined.current))
  }, [draw])
  useEffect(() => {
    void ask()
    const id = setInterval(() => { if (joined.current?.on && document.visibilityState === 'visible') void ask() }, 8000)
    return () => clearInterval(id)
  }, [ask])
  // 只用当前组的资料响应。轮询的本机登录快照可能仍带旧姓名。
  const [profile, setProfile] = useState<api.Profile | null>(null)
  const profileRequest = useRef(0)
  const group = team?.on && team.person?.id === role ? team.group : undefined
  const saveName = useCallback(async (name?: string) => {
    if (!group) return '请先登录课题组'
    const request = ++profileRequest.current
    const result = await api.profile(role, group, name)
    if (request !== profileRequest.current) return '登录状态已变化'
    if ('error' in result) return result.error
    if (!result.display) return '请更新课题组服务器'
    setProfile(result)
    return ''
  }, [group, role])
  useEffect(() => {
    setProfile(null)
    if (group) void saveName()
    return () => { profileRequest.current++ }
  }, [group, saveName])
  const teamIn = useCallback<Store['teamIn']>(async (group, person, password, invite, name) => {
    const r = await api.teamIn(group, person, password, invite, name)
    if ('error' in r && r.error) return String(r.error)
    const to = new URL(location.href)
    if (!('person' in r) || !r.person) return '登录未完成，请重试'
    to.searchParams.set('as', r.person.id)
    to.hash = '/bot/main'
    history.replaceState(null, '', to)
    location.reload()
    return ''
  }, [])
  const teamOut = useCallback(() => void api.teamOut(me.current ?? 'jia').then(() => { history.replaceState(null, '', location.pathname); location.reload() }), [])
  const teamKeys = useCallback<Store['teamKeys']>((person, key) => api.teamKeys(me.current ?? 'jia', person, key), [])

  const act = useCallback((a: Action, quiet = false) => {
    if (joined.current?.on) {
      const as = me.current ?? 'jia'
      let now = ahead(shared.current, waiting.current, as, last.current)
      const was = now.s
      for (const x of outgoing(now.s, a)) {
        const next = step(now, x.act, as, !!x.private, last.current)
        if (next.s === now.s) continue
        // 私下的编号记下来，以后重算还是这个号
        const one: Waiting = { ...x, id: crypto.randomUUID(), ...(x.private && { act: { ...x.act, seq: ownSeq(now, as) } as unknown as Action }) }
        now = next
        waiting.current = [...waiting.current, one]
        queue.current = queue.current.then(() => api.act(as, one)).then((r) => {
          if (!('error' in r) || !r.error) return
          waiting.current = waiting.current.filter((y) => y.id !== one.id)
          draw()
          notify(`没存上：${r.error}`)
        })
      }
      if (now.s === was) {
        if (!quiet) notify('没有变化，可能别人已经处理过了')
        return false
      }
      live.current = now.s
      setS(now.s)
      return true
    }
    // 以存档为准：别的窗口可能刚写过，而同步事件还没到
    const now = read() ?? live.current
    const next = reduce(now, a)
    // 新写的一稿记下后端的事件收到第几号，写作台靠它排先后
    if (next !== now) for (const d of next.drafts) if (!now.drafts.some((x) => x.id === d.id)) d.after = last.current
    if (next === now) {
      commit(now)
      if (!quiet) notify('没有变化，可能已经在别的窗口处理过')
      return false
    }
    commit(next)
    return true
  }, [commit, draw, notify])

  /** 手上这趟回放怎么收尾。auto：总管自己接着做的 */
  const ending = useRef<{ end: () => void; auto: boolean } | null>(null)
  const current = () => (joined.current?.on ? live.current : read() ?? live.current)
  const start = useCallback((title: string, list: Action[], then?: () => void, auto?: AutoStep) => {
    clearInterval(timer.current)
    const now = current()
    const end = () => {
      clearInterval(timer.current)
      ending.current = null
      setJob(null)
      if (current().epoch !== now.epoch) return auto ? undefined : notify('演示进度已在别的窗口改动，这次回放取消了')
      if (list.every((x) => act(x, !!auto))) then?.()
    }
    ending.current = { end, auto: !!auto }
    // 先在副本上走一遍，拿到这次会干的几趟活，再一拍一拍放出来。系统设了“减少动态效果”就不放
    const had = new Set(runs(now).map((r) => r.id))
    const after = list.reduce(reduce, now)
    const fresh = matchMedia('(prefers-reduced-motion: reduce)').matches ? [] : runs(after).filter((r) => !had.has(r.id))
    const total = fresh.reduce((n, r) => n + ticksOf(r), 0)
    let tick = 0
    setJob({ title, after: fresh.length ? after : null, ids: fresh.map((r) => r.id), tick, auto })
    timer.current = total
      ? window.setInterval(() => { if (held(fresh, tick, (k) => isStopped(live.current, k))) return; if (++tick >= total) end(); else setJob((x) => x && { ...x, tick }) }, TICK)
      : window.setTimeout(end, 1100)
  }, [act, notify])
  // 人随时能开口：上一件是人点的，先直接给结果；是总管自己接着做的，让一让，说完它再接着做
  const play = useCallback<Store['play']>((title, list, then) => {
    if (!ending.current?.auto) ending.current?.end()
    start(title, list, then)
  }, [start])
  // 缺什么总管自己接着派，谁都不用点。别的窗口先做完了，这边就收掉
  const next = autoStep(s)
  useEffect(() => {
    if (job?.auto && job.auto !== next) { clearInterval(timer.current); ending.current = null; setJob(null) }
    else if (!job && next && who) start(AUTO[next], [{ type: 'auto', step: next }], undefined, next)
  }, [job, next, who, s.epoch, start])
  /* ---------- 真跑：接本机的 Codex / CodeBuddy ---------- */
  const [agent, setAgent] = useState<api.Agent | null>(null)
  const [engine, setEngine] = useState<api.Engine>('codex')
  const [canPackage, setCanPackage] = useState(false)
  // 写明是推给谁的：换人的那一下，也不会露出上一个人私下的活
  const [got, setGot] = useState<{ who: Role | null; events: Ev[]; lib: api.Library | null; bots: OwnBot[] | null; presets: Record<string, PresetOverride>; tables: Record<string, ArtifactDef> }>({ who, events: [], lib: null, bots: null, presets: {}, tables: {} })
  const fresh = got.who === who
  const events = useMemo(() => (fresh ? got.events : []), [fresh, got.events])
  const lib = fresh ? got.lib : null
  const [asking, setAsking] = useState<{ key: string; text: string }[]>([])
  /** 事件收到第几号 */
  const last = useRef(0)
  useEffect(() => {
    setGot({ who, events: [], lib: null, bots: null, presets: {}, tables: {} })
    setLiveArtifacts({})
    setAgent(null)
    if (!who || !team || (team.on && team.person?.id !== who)) return
    const from = team.on ? team.from ?? 0 : 0
    shared.current = blank()
    let stop = () => {}
    let wait = 0
    let on = true
    last.current = 0
    const dial = async (again: boolean) => {
      const now = await api.hello(who)
      if (!on) return
      setAgent(now)
      setEngine(api.currentEngine())
      setCanPackage(api.hasLocalPackage())
      if (now !== 'off')
        stop = api.follow(who, last.current, (e) => { if (e.seq > last.current) { last.current = e.seq; if (!counts(e, team.on, from)) return; if (e.kind === 'act') return hear(e); setGot((x) => (x.who === who ? { ...x, events: [...x.events, e] } : x)) } }, () => { setAgent('off'); wait = window.setTimeout(() => void dial(true), 3000) })
      // 一开始就没开，就不再问；用着用着断了，隔几秒再问，通了从最后一号补齐
      else if (again) wait = window.setTimeout(() => void dial(true), 3000)
    }
    void dial(false)
    // 去别处登录、填 key 回来，再问一次就变
    const back = () => { if (document.visibilityState === 'visible') void api.hello(who).then((now) => { if (!on) return; setAgent((x) => (x && x !== 'off' && now !== 'off' ? now : x)); setEngine(api.currentEngine()); setCanPackage(api.hasLocalPackage()) }) }
    addEventListener('focus', back)
    addEventListener('hashchange', back)
    return () => { on = false; stop(); clearTimeout(wait); removeEventListener('focus', back); removeEventListener('hashchange', back) }
    // 只在换人、登录、退出时重连，不跟着别的状态走
  }, [who, team?.on, team?.from, team?.person?.id, !team, hear])
  const checkAgent = useCallback(() => {
    const as = me.current
    if (!as) return
    void api.hello(as).then((now) => {
      if (me.current !== as) return
      setAgent((x) => (x && x !== 'off' && now !== 'off' ? now : x))
      setEngine(api.currentEngine())
      setCanPackage(api.hasLocalPackage())
    })
  }, [])
  const on = !!agent && agent !== 'off'
  // 做完一趟活，工具箱与实跑结果表可能多了东西
  const ended = events.findLast((e) => e.kind === 'end' || (e.kind === 'step' && (e.data.mcp === 'toolbox' || e.data.mcp === 'tables')))?.seq
  const reload = useCallback(async () => {
    const as = me.current
    if (!as) return
    const [x, tables] = await Promise.all([api.library(as), api.fetchResearchTables(as)])
    if (me.current !== as) return
    setLiveArtifacts(tables)
    setGot((g) => (g.who === as ? { ...g, lib: x && 'skills' in x ? x : null, tables } : g))
  }, [])
  useEffect(() => { if (on) void reload() }, [on, who, ended, reload])
  const then = useCallback(async (x: Promise<api.Got<object>>) => { const r = await x; if ('error' in r && r.error) notify(String(r.error)); void reload() }, [notify, reload])
  const flip = useCallback<Store['flip']>((what, x) => void then(api.flip(role, what, x)), [role, then])
  const allow = useCallback<Store['allow']>((id, yes) => void then(api.allow(role, id, yes)), [role, then])
  const addMcp = useCallback<Store['addMcp']>(async (x) => {
    const r = await api.addMcp(role, x)
    if (!('error' in r)) await reload()
    return r
  }, [role, reload])

  /* ---------- 自己建的 Bot 与预置覆盖 ---------- */
  // 开了后端听后端的；没开就用存在浏览器里的。用着用着断了，名单先留着
  const bots = useMemo(() => (fresh && got.bots ? got.bots : on || !agent ? [] : local.filter((b) => b.who === who && !b.off)), [fresh, got.bots, on, agent, local, who])
  const presets = useMemo(() => (fresh && got.bots ? got.presets : on || !agent ? {} : localPresets), [fresh, got.bots, got.presets, on, agent, localPresets])
  const offline = !on && !(fresh && got.bots)
  const known = !!agent && (!on || !!(fresh && got.bots))
  // 名字、角标与挂载模块要在画之前就认得出来
  useMemo(() => setOwnBots(bots, presets), [bots, presets])
  const listed = events.findLast((e) => e.kind === 'bots')?.seq
  const takeBots = useCallback((as: Role, x: api.Got<api.BotsReply>) => { if ('bots' in x && Array.isArray(x.bots)) setGot((g) => (g.who === as ? { ...g, bots: x.bots, presets: x.presets ?? {} } : g)) }, [])
  useEffect(() => { if (on && who) void api.bots(who).then((x) => takeBots(who, 'bots' in x ? x : { bots: [] })) }, [on, who, listed, takeBots])
  const keepBots = useCallback((change: (list: OwnBot[]) => OwnBot[]) => {
    const next = change(readBots())
    try { localStorage.setItem(BOTS_KEY, JSON.stringify(next)) } catch { /* 无痕模式下不能存，这次打开还能用 */ }
    setLocal(next)
  }, [])
  const keepPresets = useCallback((change: (map: Record<string, PresetOverride>) => Record<string, PresetOverride>) => {
    const next = change(readPresets())
    try { localStorage.setItem(PRESETS_KEY, JSON.stringify(next)) } catch { /* 无痕模式下不能存，这次打开还能用 */ }
    setLocalPresets(next)
  }, [])
  const makeBot = useCallback<Store['makeBot']>(async (x) => {
    if (!offline && !on) return { error: '断开了，等一下再试' }
    if (offline) {
      const id = `b${Math.random().toString(16).slice(2, 10)}` as OwnId
      const name = x.name.trim()
      keepBots((list) => [...list, {
        ...x,
        id,
        name,
        mark: (x.mark?.trim() || [...name][0] || 'B').toUpperCase(),
        modules: x.modules ?? DEFAULT_MODULES.write,
        canWriteDraft: x.canWriteDraft ?? true,
        canSaveTable: x.canSaveTable ?? false,
        who: role,
        at: new Date().toISOString(),
      }])
      return { id }
    }
    const r = await api.makeBot(role, x)
    if ('error' in r) return r
    takeBots(role, r)
    return { id: r.id }
  }, [on, offline, role, keepBots, takeBots])
  const setBot = useCallback<Store['setBot']>(async (x) => {
    if (offline) {
      if (isCore(x.id)) {
        const coreId = x.id
        keepPresets((map) => {
          const next = { ...map }
          if (x.reset) {
            delete next[coreId]
            return next
          }
          const prev = next[coreId] ?? { id: coreId }
          const name = x.name?.trim()
          const firstMark = x.mark !== undefined ? [...x.mark.trim()][0]?.toUpperCase() : undefined
          const mark = x.mark !== undefined
            ? (firstMark || (name ? [...name][0]?.toUpperCase() : prev.mark))
            : (name ? [...name][0]?.toUpperCase() : prev.mark)
          next[coreId] = {
            ...prev,
            id: coreId,
            ...(name !== undefined && { name }),
            ...(mark !== undefined && { mark }),
            ...(x.job !== undefined && { job: x.job.trim() }),
            ...(x.soul !== undefined && { soul: x.soul }),
            ...(x.modules !== undefined && { modules: x.modules }),
            ...(x.canWriteDraft !== undefined && { canWriteDraft: x.canWriteDraft }),
            ...(x.canSaveTable !== undefined && { canSaveTable: x.canSaveTable }),
          }
          return next
        })
        return true
      }
      keepBots((list) => list.map((b) => {
        if (b.id !== x.id || b.who !== role) return b
        const name = x.name?.trim() ?? b.name
        const firstMark = x.mark !== undefined ? [...x.mark.trim()][0]?.toUpperCase() : undefined
        const mark = x.mark !== undefined ? (firstMark || [...name][0]?.toUpperCase() || 'B') : (x.name !== undefined ? [...name][0]?.toUpperCase() || b.mark : b.mark)
        return {
          ...b,
          ...(x.name !== undefined && { name }),
          ...(mark !== undefined && { mark }),
          ...(x.job !== undefined && { job: x.job.trim() }),
          ...(x.soul !== undefined && { soul: x.soul }),
          ...(x.modules !== undefined && { modules: x.modules }),
          ...(x.canWriteDraft !== undefined && { canWriteDraft: x.canWriteDraft }),
          ...(x.canSaveTable !== undefined && { canSaveTable: x.canSaveTable }),
        }
      }))
      return true
    }
    const r = await api.setBot(role, x)
    if ('error' in r) { notify(r.error); return false }
    takeBots(role, r)
    return true
  }, [offline, role, keepBots, keepPresets, takeBots, notify])
  const dropBot = useCallback<Store['dropBot']>(async (id) => {
    if (offline) {
      keepBots((list) => list.map((b) => (b.id === id && b.who === role ? { ...b, off: true } : b)))
      return true
    }
    const r = await api.dropBot(role, id)
    if ('error' in r) { notify(r.error); return false }
    takeBots(role, r)
    return true
  }, [offline, role, keepBots, takeBots, notify])

  /* ---------- 录好的引言，和右边的稿子 ---------- */
  const [tape, setTape] = useState<{ id: string; n: number } | null>(null)
  const reels = useMemo(() => s.shows.filter((x) => x.by === who).map((show) => ({ show, events: reel(show, tape?.id === show.id ? tape.n : undefined) })), [s.shows, who, tape])
  const what = s.shows.find((x) => x.id === tape?.id)?.what
  useEffect(() => {
    if (!tape || !what) return
    if (tape.n >= lengthOf(what)) return setTape(null)
    const id = setTimeout(() => setTape({ ...tape, n: tape.n + 1 }), gap(what, tape.n))
    return () => clearTimeout(id)
  }, [tape, what])
  const paper = useMemo(() => (who ? paperOf(s, who, events, reels, !!team?.on) : []), [s, who, events, reels, team?.on])
  const sheet = useRef(paper)
  sheet.current = paper
  const [view, setView] = useState<View>({})
  useEffect(() => setView({}), [who, s.epoch])
  const look = useCallback<Store['look']>((part, ver) => setView({ part, ver }), [])
  // 哪个小节有了新的一稿，右边就翻到那里
  const heads = paper.map((p) => `${p.name}\n${p.versions.length}`).join('\t')
  const seen = useRef<{ who: Role | null; heads: string[] }>({ who: null, heads: [] })
  useEffect(() => {
    const list = heads ? heads.split('\t') : []
    const had = seen.current
    const now = list.find((x) => !had.heads.includes(x))
    seen.current = { who, heads: list }
    if (now && had.who === who) setView({ part: now.split('\n')[0] })
  }, [heads, who])
  // 「结果解读」有了 Codex 写的新一稿：记进故事线，张老师才能拿它定稿
  useEffect(() => {
    for (const v of paper.find((p) => p.name === RESULT)?.versions ?? []) {
      if (!v.run || v.only || !events.some((e) => e.run === v.run && e.kind === 'end') || live.current.messages.find((m) => m.run === v.run)?.from !== who) continue
      const segs = v.paras.flatMap((x, i) => (i ? ['\n\n', ...x.segs] : x.segs))
      if (!live.current.drafts.some((d) => JSON.stringify(d.segs) === JSON.stringify(segs))) act({ type: 'keep', as: role, segs }, true)
    }
  }, [paper, events, who, role, act])
  /** 说话时带上现在的稿子，和人正看着哪个小节 */
  const now = useRef(view)
  now.current = view
  const withPaper = useCallback((open: boolean) => {
    const { draft, ids } = carry(sheet.current, open)
    return { ids, more: { ...(draft.length && { draft }), part: now.current.part ?? sheet.current.at(-1)?.name ?? '' } }
  }, [])
  const playReel = useCallback<Store['playReel']>((bot, kind, thread, say) => {
    const ids = sheet.current.filter((p) => p.name === '引言').flatMap((p) => nowOf(p).paras.map((x) => x.id))
    act({ type: 'show', as: role, bot, what: kind, thread, say, t: Date.now(), at: clock(), after: last.current, paras: kind === 'edit' ? ids : [] })
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setTape({ id: live.current.shows.at(-1)!.id, n: 1 })
  }, [act, role])
  const tell = useCallback<Store['tell']>(async (bot, text, thread = '') => {
    const ask = { key: talkKey(bot, thread), text }
    const after = last.current
    const { ids, more } = withPaper(bot === 'main')
    setAsking((x) => [...x, ask])
    const r = await api.say(role, bot, text, { ...more, ...(thread && { thread }), ...(bot === 'main' && { memory: publicMemory(live.current, bot) }) })
    setAsking((x) => x.filter((y) => y !== ask))
    if ('error' in r) { notify(`没发出去：${r.error}`); return false }
    act({ type: 'chat', as: role, bot, thread, text, after, at: clock(), run: r.run, paras: ids, reply: '' })
    if (r.warn) notify(r.warn)
    return true
  }, [act, notify, role, withPaper])
  const dropChat = useCallback<Store['dropChat']>((bot, id) => {
    act({ type: 'chatDrop', as: role, bot, id, t: Date.now() })
    if (on) void api.dropThread(role, bot, id).then((r) => 'error' in r && r.error && notify(String(r.error)))
  }, [act, notify, on, role])
  const begin = useCallback<Store['begin']>(async (id, text) => {
    const bot = homeOf(role)
    const r = agent === 'codex' ? await api.say(role, bot, text, { memory: publicMemory(live.current, bot) }, true) : null
    if (r && 'error' in r) return notify(`没派出去：${r.error}`)
    if (act({ type: 'startTask', as: role, id, run: r?.run })) notify('开工了，地图上多了一步')
  }, [act, agent, notify, role])
  const steer = useCallback<Store['steer']>(async (key, how, words = '') => {
    const at = key.lastIndexOf('-')
    if (key.startsWith('r-')) return void act(how === 'say' ? { type: 'subSay', as: role, key, text: words } : { type: how === 'stop' ? 'subStop' : 'subGo', as: role, key })
    const r = await api.steer(role, key.slice(0, at), Number(key.slice(at + 1)), how, words)
    if ('error' in r) notify(r.error)
  }, [act, notify, role])

  /* ---------- 资料、文件夹、登录 ---------- */
  const files = useMemo(() => {
    const all = new Map<string, TeamFile>()
    for (const e of events) if (e.kind === 'file') { const d = e.data as unknown as TeamFile & { off?: boolean }; if (d.off) all.delete(d.id); else all.set(d.id, { ...d, at: when(e.at), src: `/api/file/${d.id}` }) }
    return [...all.values()].reverse()
  }, [events])
  const share = useCallback<Store['share']>(async (list) => {
    if (!on) return
    for (const f of list) { const r = await api.share(role, f); if ('error' in r) return notify(`${f.name} 没存上：${r.error}`) }
    notify(`${list.length > 1 ? `${list.length} 个文件` : list[0].name} 存进全组资料了，大家都看得到`)
  }, [on, role, notify])
  const dropFile = useCallback<Store['dropFile']>((id) => void api.dropFile(role, id).then((r) => 'error' in r && r.error && notify(String(r.error))), [role, notify])
  const load_ = useCallback<Store['load']>(async (src, name) => { const f = await api.load(src, name); if (!f) notify('这个文件打不开了'); return f }, [notify])
  const folders = useCallback<Store['folders']>(async (bot, thread, x) => {
    const r = await (x ? api.setFolder(role, bot, thread, x) : api.folders(role, bot, thread))
    if ('folders' in r) return r.folders
    if (x) notify(r.error)
    return null
  }, [role, notify])
  const login = useCallback(() => void api.login(role).then((r) => notify('error' in r && r.error ? String(r.error) : '登录页在浏览器里打开了')), [role, notify])

  const skip = useCallback(() => { ending.current?.end(); setTape(null) }, [])

  const go = useCallback((to: string) => {
    location.hash = '/' + to
  }, [])

  const setRole = useCallback((r: Role, to?: string) => {
    const url = new URL(location.href)
    url.searchParams.set('as', r)
    // 会话是按人分的，换角色时不沿用上一个人的会话
    const now = readRoute()
    const hash = to ?? (now.page === 'msg' ? 'msg' : [now.page, now.id, now.sub].filter(Boolean).join('/'))
    url.hash = '/' + hash
    me.current = r
    history.replaceState(null, '', url)
    setWho(r)
    // 上一个人的提示不留给下一个人看
    setToast(null)
    setRoute(readRoute())
    showSource(null)
    setPanel(null)
  }, [])

  const signOut = useCallback(() => {
    me.current = null
    history.replaceState(null, '', location.pathname)
    setWho(null)
    setToast(null)
    setRoute(readRoute())
    showSource(null)
    setPanel(null)
  }, [])
  // 开三个窗口时，标签页上认得出哪个是谁
  useEffect(() => { document.title = who ? `${team?.on ? profile?.display ?? '我' : MEMBERS[who].name} · ScienceFlow` : 'ScienceFlow' }, [who, team?.on, profile])

  const jump = useCallback((stage: number) => {
    clearInterval(timer.current)
    ending.current = null
    setJob(null)
    showSource(null)
    setPanel(null)
    setTape(null)
    commit({ ...stateAt(stage), epoch: Date.now() })
  }, [commit])

  const value = useMemo(
    () => ({ s, role, signedIn: !!who, team, profile, saveName, research: api.research, teamMembers: api.teamMembers, checkGroup: api.checkGroup, teamIn, teamOut, teamKeys, route, job, toast, source, panel, setPanel, act, play, skip, agent: agent ?? 'off', engine, canPackage, checkAgent, events, reels, playing: tape?.id ?? null, playReel, paper, view, look, mine: bots, presets, known, makeBot, setBot, dropBot, asking, tell, dropChat, begin, steer, lib, flip, allow, addMcp, files, share, dropFile, load: load_, folders, login, go, setRole, signOut, jump, notify, showSource }),
    [s, role, who, team, profile, saveName, teamIn, teamOut, teamKeys, route, job, toast, source, panel, act, play, skip, agent, engine, canPackage, checkAgent, events, reels, tape, playReel, paper, view, look, bots, presets, known, makeBot, setBot, dropBot, asking, tell, dropChat, begin, steer, lib, flip, allow, addMcp, files, share, dropFile, load_, folders, login, go, setRole, signOut, jump, notify],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
