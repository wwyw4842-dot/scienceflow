import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { whoIn } from './domain/account'
import { MEMBERS } from './domain/copy'
import { held, spread, ticksOf } from './domain/live'
import { runs, runsFor, type Run } from './domain/runs'
import { SCHEMA, isStopped, changedAnchor, initialState, reduce, stateAt, type Action } from './domain/state'
import type { AppState, ArtifactId, NumRef, Role } from './domain/types'

const KEY = 'scienceflow-prototype'

/** after：做完以后的状态，只在本机内存里；ids：这次会干的几趟活；tick：放到第几拍。ids 为空就只显示一句话 */
export interface Job { title: string; by: Role; after: AppState | null; ids: string[]; tick: number }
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
  play: (job: Pick<Job, 'title' | 'by'>, ms: number, a: Action | Action[], then?: () => void) => void
  /** 不看过程，直接看结果 */
  skip: () => void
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

/** 正在放的几趟活，各自放到第几拍。按现在是谁在看来过滤，没批准回传的结果，中途换人看也不会露出来 */
export function useLive(): { r: Run; t: number }[] {
  const { job, role } = useStore()
  return useMemo(() => {
    if (!job?.after) return []
    const list = runsFor(job.after, role).filter((r) => job.ids.includes(r.id))
    const at = spread(list, job.tick)
    return list.map((r, i) => ({ r, t: at[i] })).filter((x) => x.t >= 0)
  }, [job, role])
}

/** 这个人看得到的记录。正在放的时候，手上那趟已经收尾的，先按收尾后的样子显示，免得看着像两趟一起做 */
export function useRuns(): Run[] {
  const { s, job, role } = useStore()
  return useMemo(() => {
    const now = runsFor(s, role)
    if (!job?.after) return now
    const then = runsFor(job.after, role)
    return now.map((r) => (r.status === 'run' ? then.find((x) => x.id === r.id && x.status !== 'run') : undefined) ?? r)
  }, [s, job?.after, role])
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
  const [page, id, sub] = location.hash.replace(/^#\/?/, '').split('/')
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
      if (!quiet) notify(changedAnchor(now) ? '锚点已改，没有对应录制，这一步先暂停' : '这一步现在做不了，可能已经在别的窗口处理过')
      return false
    }
    commit(next)
    return true
  }, [commit, notify])

  const ending = useRef<(() => void) | null>(null)
  const play = useCallback<Store['play']>((j, ms, a, then) => {
    clearInterval(timer.current)
    const now = read() ?? live.current
    const list = [a].flat()
    ending.current = () => {
      clearInterval(timer.current)
      ending.current = null
      setJob(null)
      if ((read() ?? live.current).epoch !== now.epoch) return notify('演示进度已在别的窗口改动，这次回放取消了')
      const ok = list.every((x) => act(x))
      if (ok) then?.()
    }
    // 先在副本上走一遍，拿到这次会干的几趟活，再一拍一拍放出来。系统设了“减少动态效果”就不放
    const had = new Set(runs(now).map((r) => r.id))
    const after = list.reduce(reduce, now)
    const fresh = matchMedia('(prefers-reduced-motion: reduce)').matches ? [] : runs(after).filter((r) => !had.has(r.id))
    const total = fresh.reduce((n, r) => n + ticksOf(r), 0)
    let tick = 0
    setJob({ ...j, after: fresh.length ? after : null, ids: fresh.map((r) => r.id), tick })
    timer.current = total
      ? window.setInterval(() => { if (held(fresh, tick, (k) => isStopped(live.current, k))) return; if (++tick >= total) ending.current?.(); else setJob((x) => x && { ...x, tick }) }, TICK)
      : window.setTimeout(() => ending.current?.(), ms)
  }, [act, notify])
  const skip = useCallback(() => ending.current?.(), [])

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
    () => ({ s, role, signedIn: !!who, route, job, toast, source, panel, setPanel, act, play, skip, go, setRole, signOut, jump, notify, showSource }),
    [s, role, who, route, job, toast, source, panel, act, play, skip, go, setRole, signOut, jump, notify],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
