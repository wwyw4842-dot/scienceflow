import { connected, subscribe, submit, type Snapshot } from '../api'
import { installStats } from './domain/stats'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ROLES } from './domain/copy'
import { SCHEMA, changedAnchor, initialState, reduce, stateAt, type Action } from './domain/state'
import type { AppState, NumRef, Role } from './domain/types'

const KEY = 'scienceflow-prototype'

export interface Job { title: string; by: Role }
export interface Route { page: 'map' | 'node' | 'trace' | 'inbox' | 'library'; id?: string; sub?: string }

interface Store {
  s: AppState
  role: Role
  route: Route
  job: Job | null
  toast: string | null
  source: { ref: NumRef; x: number; y: number } | null
  act: (a: Action) => Promise<boolean>
  /** 回放一段录制：先显示进度，再落状态 */
  play: (job: Job, ms: number, a: Action | Action[], then?: () => void) => void
  go: (to: string) => void
  setRole: (r: Role, to?: string) => void
  jump: (stage: number) => void
  notify: (text: string) => void
  showSource: (v: Store['source']) => void
}

const Ctx = createContext<Store | null>(null)
export const useStore = () => useContext(Ctx)!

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
const readRole = (): Role => {
  const r = new URLSearchParams(location.search).get('as') as Role
  return ROLES.includes(r) ? r : 'jia'
}
const readRoute = (): Route => {
  const [page, id, sub] = location.hash.replace(/^#\/?/, '').split('/')
  return ['map', 'node', 'trace', 'inbox', 'library'].includes(page) ? { page: page as Route['page'], id: id || undefined, sub } : { page: 'map', id: 'interpret' }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(() => connected ? initialState() : load())
  const [role, setRoleState] = useState(readRole)
  const [route, setRoute] = useState(readRoute)
  const [job, setJob] = useState<Job | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [source, showSource] = useState<Store['source']>(null)
  const live = useRef(s)
  const version = useRef(-1)
  const [ready, setReady] = useState(!connected)
  const receive = useCallback((snapshot: Snapshot) => {
    setToast((t) => t === '连接中断，正在重连…' ? null : t)
    if (snapshot.version <= version.current) return
    showSource(null)
    installStats(snapshot.state.analysis)
    version.current = snapshot.version
    setS(snapshot.state)
    setReady(true)
  }, [])
  const timer = useRef(0)
  const toastTimer = useRef(0)

  const commit = useCallback((next: AppState) => {
    live.current = next
    setS(next)
    save(next)
  }, [])

  useEffect(() => {
    const onHash = () => {
      setRoute(readRoute())
      showSource(null)
    }
    // 同一浏览器开三个窗口时，状态互相同步
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY) return
      const next = load()
      live.current = next
      setS(next)
    }
    addEventListener('hashchange', onHash)
    if (!connected) addEventListener('storage', onStorage)
    const close = connected ? subscribe(receive, () => setToast('连接中断，正在重连…')) : null
    return () => {
      close?.()
      removeEventListener('hashchange', onHash)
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

  const renderedVersion = version.current
  const remote = useCallback(async (action: Action | { type: 'jump'; stage: number }) => {
    try {
      receive(await submit(role, renderedVersion, action))
      return true
    } catch (error) {
      notify(error instanceof Error ? error.message : '提交失败，请重试')
      return false
    }
  }, [role, receive, notify, renderedVersion])

  const act = useCallback(async (a: Action) => {
    if (connected) return remote(a)
    // 以存档为准：别的窗口可能刚写过，而同步事件还没到
    const now = read() ?? live.current
    const next = reduce(now, a)
    if (next === now) {
      commit(now)
      notify(changedAnchor(now) ? '锚点已改，没有对应录制，这一步先暂停' : '这一步现在做不了，可能已经在别的窗口处理过')
      return false
    }
    commit(next)
    return true
  }, [commit, notify, remote])

  const play = useCallback<Store['play']>((j, ms, a, then) => {
    clearTimeout(timer.current)
    if (connected) {
      setJob(j)
      void (async () => {
        for (const action of [a].flat()) if (!await act(action)) return
        then?.()
      })().finally(() => setJob(null))
      return
    }
    const { epoch } = read() ?? live.current
    setJob(j)
    timer.current = window.setTimeout(async () => {
      setJob(null)
      if ((read() ?? live.current).epoch !== epoch) return notify('演示进度已在别的窗口改动，这次回放取消了')
      for (const action of [a].flat()) if (!await act(action)) return
      then?.()
    }, ms)
  }, [act, notify])

  const go = useCallback((to: string) => {
    location.hash = '/' + to
  }, [])

  const setRole = useCallback((r: Role, to?: string) => {
    const url = new URL(location.href)
    url.searchParams.set('as', r)
    // 待办卡片是按角色分的，换角色时不沿用上一个人的卡片
    const now = readRoute()
    const hash = to ?? (now.page === 'inbox' ? 'inbox' : [now.page, now.id, now.sub].filter(Boolean).join('/'))
    url.hash = '/' + hash
    history.replaceState(null, '', url)
    setRoleState(r)
    setRoute(readRoute())
    showSource(null)
  }, [])

  const jump = useCallback((stage: number) => {
    clearTimeout(timer.current)
    setJob(null)
    showSource(null)
    if (connected) { void remote({ type: 'jump', stage }); return }
    commit({ ...stateAt(stage), epoch: Date.now() })
  }, [commit, remote])

  const value = useMemo(
    () => ({ s, role, route, job, toast, source, act, play, go, setRole, jump, notify, showSource }),
    [s, role, route, job, toast, source, act, play, go, setRole, jump, notify],
  )
  if (!ready) return <p role="status">{toast ?? '正在读取课题…'}</p>
  return <Ctx.Provider key={connected ? s.epoch : 0} value={value}>{children}</Ctx.Provider>
}
