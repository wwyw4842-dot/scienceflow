import { useEffect, useState, type ReactNode } from 'react'
import { BOTS, BOT_IDS } from '../domain/bots'
import { MEMBERS, PROJECT, ROLES } from '../domain/copy'
import { unreadTotal } from '../domain/feed'
import { botLine } from '../domain/runs'
import { PROGRESS, STAGES, changedAnchor, nextStep, stageOf } from '../domain/state'
import { lookup } from '../domain/stats'
import type { BotId } from '../domain/types'
import { DataPicker, Result } from '../screens/Result'
import { useStore } from '../store'
import { Icon, type IconName } from './Icon'
import { Avatar } from './bits'

function Side({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s, role, route, jump, setRole } = useStore()
  const mine = BOT_IDS.filter((b) => b === 'main' || BOTS[b].owner === role)
  const rest = BOT_IDS.filter((b) => !mine.includes(b))
  const unread = unreadTotal(s, role)
  const nav: { page: string; icon: IconName; text: string; n?: number }[] = [
    { page: 'msg', icon: 'chat', text: '消息', n: unread },
    { page: 'trace', icon: 'branch', text: '过程追溯' },
    { page: 'library', icon: 'book', text: '流程配方' },
    { page: 'map', icon: 'map', text: '研究地图' },
  ]
  const turn = nextStep(s)
  const row = (b: BotId) => {
    const on = route.page === 'bot' && (route.id ?? 'main') === b
    const line = b === 'main' ? { text: turn ? (turn.role === role ? `等你：${turn.text}` : `等${MEMBERS[turn.role].name}：${turn.text}`) : changedAnchor(s) ? '先停下了' : '已定稿', tone: turn?.role === role ? 'ask' : 'ok' } : botLine(s, b)
    return (
      <a key={b} href={`#/bot/${b}`} className={on ? 'bot-row on' : 'bot-row'} aria-current={on ? 'page' : undefined}>
        <Avatar who={b} />
        <span className="bot-b"><b>{BOTS[b].name}{BOTS[b].owner && BOTS[b].owner !== role && <i>{MEMBERS[BOTS[b].owner!].name}的</i>}</b><span>{line.text}</span></span>
        {(line.tone === 'ask' || line.tone === 'warn') && <span className="pip" title="需要留意" />}
        {line.tone === 'run' && <span className="spin sm" title="进行中" />}
      </a>
    )
  }
  return (
    <aside className={open ? 'side open' : 'side'} id="side" onClick={(e) => (e.target as Element).closest('a') && onClose()}>
      <div className="brand"><span className="mark" aria-hidden="true">S</span><div><b>ScienceFlow</b><span>{PROJECT.name}</span></div></div>
      <nav aria-label="Bot">
        <div className="cap">我的 Bot</div>{mine.map(row)}
        <div className="cap">课题组的 Bot</div>{rest.map(row)}
      </nav>
      <nav className="nav" aria-label="页面">
        {nav.map((x) => (
          <a key={x.page} href={`#/${x.page}`} className={route.page === x.page ? 'on' : ''} aria-current={route.page === x.page ? 'page' : undefined}>
            <Icon name={x.icon} />{x.text}{!!x.n && <span className="n">{x.n}<span className="sr"> 条未读</span></span>}
          </a>
        ))}
      </nav>
      <details className="demo">
        <summary>演示控制<Icon name="down" small /></summary>
        <label htmlFor="stage">跳到哪一步</label>
        <select id="stage" value={stageOf(s)} onChange={(e) => jump(+e.target.value)}>{STAGES.map((x, i) => <option key={x.name} value={i}>{i + 1}. {x.name}</option>)}</select>
        <button className="btn sec" onClick={() => { jump(0); setRole('jia', 'bot/main') }}>从头开始</button>
        <p>离线版：对话和结果都是录好的，数字是示例数据，没有接真的模型。</p>
      </details>
    </aside>
  )
}

/** 1–5 的进度编号 */
export function Steps({ at }: { at: number }) {
  return <ol className="steps" aria-label="进度">{PROGRESS.map((t, i) => <li key={t} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}><i>{i < at ? '✓' : i + 1}</i>{t}</li>)}</ol>
}

function SourcePop() {
  const { source, showSource, setPanel } = useStore()
  const hit = source && lookup(source.ref)
  if (!source || !hit) return null
  const left = Math.min(Math.max(source.x - 130, 12), innerWidth - 272)
  const below = source.y + 170 < innerHeight
  return (
    <div className="pop" role="dialog" aria-label="数字来源" style={{ left, top: below ? source.y + 8 : source.y - 180 }}>
      <div className="pop-h"><b>{hit.field.value}</b><button className="icon-btn" aria-label="关闭" onClick={() => showSource(null)}><Icon name="close" small /></button></div>
      <p>{hit.field.label}</p>
      <p className="mut">来自{hit.artifact.name}（{hit.artifact.hash}），{hit.artifact.by}，统计 Bot 计算</p>
      <button className="link" onClick={() => { showSource(null); setPanel({ t: 'table', id: hit.id }) }}>打开{hit.artifact.name}</button>
    </div>
  )
}

function Drawer() {
  const { panel, setPanel } = useStore()
  useEffect(() => {
    if (!panel) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPanel(null)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [panel, setPanel])
  if (!panel) return null
  return (
    <>
      <div className="scrim always" onClick={() => setPanel(null)} />
      <aside className="drawer" role="dialog" aria-label={panel.t === 'table' ? '完整的表' : '换一份数据'}>
        <button className="icon-btn drawer-x" aria-label="关闭" onClick={() => setPanel(null)}><Icon name="close" /></button>
        {panel.t === 'table' ? <Result id={panel.id} /> : <DataPicker />}
      </aside>
    </>
  )
}

/** 锚点改过之后，录制结果不能再当证据，所以停下来说清楚 */
function Paused() {
  const { s, role } = useStore()
  const a = changedAnchor(s)
  return a ? <div className="paused" role="status"><Icon name="warn" small />{a.label}改成了{a.value}，旧结果不能再用，后面的步骤先停下。{role !== 'pi' && '张老师可以改回来。'}</div> : null
}

export function Shell({ title, sub, icon, extra, children }: { title: string; sub?: string; icon?: ReactNode; extra?: ReactNode; children: ReactNode }) {
  const { role, setRole, toast } = useStore()
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    if (!menu) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [menu])
  return (
    <div className="app">
      <Side open={menu} onClose={() => setMenu(false)} />
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu" aria-label="打开菜单" aria-expanded={menu} aria-controls="side" onClick={() => setMenu(true)}><Icon name="menu" /></button>
          {icon}
          <div className="top-t"><h1>{title}</h1>{sub && <span>{sub}</span>}</div>
          {extra}
          <div className="seg who" role="group" aria-label="切换角色">
            {ROLES.map((r) => <button key={r} className={r === role ? 'on' : ''} aria-pressed={r === role} onClick={() => setRole(r)}><Avatar who={r} size="sm" /><span>{MEMBERS[r].name}</span></button>)}
          </div>
        </header>
        <Paused />
        <section className="stage">{children}</section>
      </main>
      <Drawer />
      <SourcePop />
      <div className="toast-w" role="status" aria-live="polite">{toast && <div className="toast">{toast}</div>}</div>
    </div>
  )
}
