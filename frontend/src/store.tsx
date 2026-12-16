import * as api from '../api'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { whoIn } from './domain/account'
import { answer } from './domain/answer'
import { MEMBERS } from './domain/copy'
import { fold, type Ev } from './domain/fold'
import { homeOf } from './domain/ideas'
import { publicMemory } from './domain/memory'
import { held, spread, ticksOf } from './domain/live'
import { orderOf, runs, type Run } from './domain/runs'
import { AUTO, SCHEMA, autoStep, isStopped, initialState, reduce, stateAt, type Action, type AutoStep } from './domain/state'
import type { AppState, ArtifactId, BotId, NumRef, Role } from './domain/types'

const KEY = 'scienceflow-prototype'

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
  /** 后端推来的事件，只在内存里，换人就清空。别人私下的活后端不会推过来 */
  events: Ev[]
  /** 正在等哪个 Bot 回话 */
  asking: BotId | null
  /** 把自己打的话交给 Codex。跟总管说的大家看得到，跟别的 Bot 说的只有自己看得到 */
  tell: (bot: BotId, text: string) => void
  /** 张老师派的任务：让自己的 Bot 开工。没接 Codex 就只在地图上排着 */
  begin: (id: string, text: string) => void
  /** 打断、插话、让它接着做。真跑的找后端，录好的记在状态里 */
  steer: (key: string, how: api.How, words?: string) => void
  /** 自己做的技能、接的 MCP、装的插件。后端没开就是空 */
  lib: api.Library | null
  flip: (what: string, x: api.Made) => void
  allow: (id: string, yes: boolean) => void
  go: (to: string) => void
  /** 地址里写了是谁。没写就先选身份，这时 role 不算数 */
  signedIn: boolean
  setRole: (r: Role, to?: string) => void
  signOut: () => void
  jump: (stage: number) => void
  notify: (text: string) => void
  showSource: (v: Store['source']) => void
}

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
  const { s, job, events, agent } = useStore()
  const real = useMemo(() => fold(events), [events])
  return useMemo(() => {
    const then = job?.after ? runs(job.after) : []
    const now = runs(s).map((r) => (r.status === 'run' ? then.find((x) => x.id === r.id && x.status !== 'run') : undefined) ?? r)
    const told = s.messages.filter((m) => m.after !== undefined)
    return [...now, ...real.filter((r) => r.began! >= s.epoch).map((r) => {
      // 排在它开工前说的最后一句话后面；比哪句都早的，排在第一句前面。交给别的 Bot 的，跟着总管那趟走
      const { order } = real.find((x) => x.id === r.id.split('/')[0]) ?? r
      const before = told.findLast((m) => m.after! < order - 1e6)
      const at = before ? orderOf(before.id) + 0.3 : told.length ? orderOf(told[0].id) - 0.5 : 0
      return { ...r, ...(at && { order: at + (r.order - 1e6) * 1e-6 }), ...(agent !== 'codex' && r.status === 'run' && { status: 'warn' as const, line: `断开了，没等到结果：${r.task}` }) }
    })].sort((a, b) => a.order - b.order)
  }, [s, job?.after, real, agent])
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
      if (e.key !== KEY) return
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

  const act = useCallback((a: Action, quiet = false) => {
    // 以存档为准：别的窗口可能刚写过，而同步事件还没到
    const now = read() ?? live.current
    const next = reduce(now, a)
    if (next === now) {
      commit(now)
      if (!quiet) notify('没有变化，可能已经在别的窗口处理过')
      return false
    }
    commit(next)
    return true
  }, [commit, notify])

  /** 手上这趟回放怎么收尾。auto：总管自己接着做的 */
  const ending = useRef<{ end: () => void; auto: boolean } | null>(null)
  const start = useCallback((title: string, list: Action[], then?: () => void, auto?: AutoStep) => {
    clearInterval(timer.current)
    const now = read() ?? live.current
    const end = () => {
      clearInterval(timer.current)
      ending.current = null
      setJob(null)
      if ((read() ?? live.current).epoch !== now.epoch) return auto ? undefined : notify('演示进度已在别的窗口改动，这次回放取消了')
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
  /* ---------- 真跑：接本机的 Codex ---------- */
  const [agent, setAgent] = useState<api.Agent>('off')
  // 写明是推给谁的：换人的那一下，也不会露出上一个人私下的活
  const [got, setGot] = useState<{ who: Role | null; events: Ev[]; lib: api.Library | null }>({ who, events: [], lib: null })
  const mine = got.who === who
  const events = useMemo(() => (mine ? got.events : []), [mine, got.events])
  const lib = mine ? got.lib : null
  const [waiting, setWaiting] = useState<{ who: Role; bot: BotId } | null>(null)
  const asking = waiting?.who === who ? waiting!.bot : null
  /** 事件收到第几号 */
  const last = useRef(0)
  useEffect(() => {
    setGot({ who, events: [], lib: null })
    if (!who) return
    let stop = () => {}
    let wait = 0
    let on = true
    last.current = 0
    const dial = async (again: boolean) => {
      const now = await api.hello(who)
      if (!on) return
      setAgent(now)
      if (now === 'codex')
        stop = api.follow(who, last.current, (e) => { if (e.seq > last.current) { last.current = e.seq; setGot((x) => (x.who === who ? { ...x, events: [...x.events, e] } : x)) } }, () => { setAgent('off'); wait = window.setTimeout(() => void dial(true), 3000) })
      // 一开始就没开，就不再问；用着用着断了，隔几秒再问，通了从最后一号补齐
      else if (again) wait = window.setTimeout(() => void dial(true), 3000)
    }
    void dial(false)
    return () => { on = false; stop(); clearTimeout(wait) }
  }, [who])
  // 做完一趟活，工具箱里可能多了东西
  const ended = events.findLast((e) => e.kind === 'end' || (e.kind === 'step' && e.data.mcp === 'toolbox'))?.seq
  const reload = useCallback(async () => {
    const as = me.current
    const x = as && (await api.library(as))
    setGot((g) => (g.who === as ? { ...g, lib: x && 'skills' in x ? x : null } : g))
  }, [])
  useEffect(() => { if (agent !== 'off') void reload() }, [agent, who, ended, reload])
  const then = useCallback(async (x: Promise<api.Got<object>>) => { const r = await x; if ('error' in r && r.error) notify(String(r.error)); void reload() }, [notify, reload])
  const flip = useCallback<Store['flip']>((what, x) => void then(api.flip(role, what, x)), [role, then])
  const allow = useCallback<Store['allow']>((id, yes) => void then(api.allow(role, id, yes)), [role, then])
  const tell = useCallback<Store['tell']>(async (bot, text) => {
    const after = last.current
    if (bot === 'main') {
      const r = await api.say(role, bot, text, publicMemory(live.current, bot))
      return void act({ type: 'chat', as: role, bot, text, after, ...('run' in r ? { reply: r.ahead ? `收到，前面还有 ${r.ahead} 趟，排上了。` : '' } : { reply: `没发出去：${r.error}` }) })
    }
    act({ type: 'chat', as: role, bot, text, reply: '', after })
    setWaiting({ who: role, bot })
    const r = await api.chat(role, bot, text)
    setWaiting(null)
    act({ type: 'heard', as: role, bot, after, text: 'error' in r ? `没回上来：${r.error}` : r.text || answer(bot, text, live.current, role) })
  }, [act, role])
  const begin = useCallback<Store['begin']>(async (id, text) => {
    const bot = homeOf(role)
    const r = agent === 'codex' ? await api.say(role, bot, text, publicMemory(live.current, bot)) : null
    if (r && 'error' in r) return notify(`没派出去：${r.error}`)
    if (act({ type: 'startTask', as: role, id, run: r?.run })) notify('开工了，地图上多了一步')
  }, [act, agent, notify, role])
  const steer = useCallback<Store['steer']>(async (key, how, words = '') => {
    const at = key.lastIndexOf('-')
    if (key.startsWith('r-')) return void act(how === 'say' ? { type: 'subSay', as: role, key, text: words } : { type: how === 'stop' ? 'subStop' : 'subGo', as: role, key })
    const r = await api.steer(role, key.slice(0, at), Number(key.slice(at + 1)), how, words)
    if ('error' in r) notify(r.error)
  }, [act, notify, role])

  const skip = useCallback(() => ending.current?.end(), [])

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
  useEffect(() => { document.title = who ? `${MEMBERS[who].name} · ScienceFlow` : 'ScienceFlow' }, [who])

  const jump = useCallback((stage: number) => {
    clearInterval(timer.current)
    ending.current = null
    setJob(null)
    showSource(null)
    setPanel(null)
    commit({ ...stateAt(stage), epoch: Date.now() })
  }, [commit])

  const value = useMemo(
    () => ({ s, role, signedIn: !!who, route, job, toast, source, panel, setPanel, act, play, skip, agent, events, asking, tell, begin, steer, lib, flip, allow, go, setRole, signOut, jump, notify, showSource }),
    [s, role, who, route, job, toast, source, panel, act, play, skip, agent, events, asking, tell, begin, steer, lib, flip, allow, go, setRole, signOut, jump, notify],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
