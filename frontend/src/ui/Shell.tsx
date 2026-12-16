import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BOTS, BOT_IDS, spaced } from '../domain/bots'
import { MEMBERS, PROJECT } from '../domain/copy'
import { unreadTotal } from '../domain/feed'
import { asks } from '../domain/asks'
import { botLine } from '../domain/runs'
import { OLD, PROGRESS, STAGES, changedAnchor, interpretStatus, stageOf } from '../domain/state'
import { lookup } from '../domain/stats'
import type { BotId } from '../domain/types'
import { DataPicker, Result } from '../screens/Result'
import { isOver } from '../domain/live'
import { useLive, useRuns, useStore, type Panel } from '../store'
import { Icon, type IconName } from './Icon'
import { BotFace } from './Face'
import { LiveBar } from './Live'
import { subHref, useSubs } from './Subs'
import { AccountMenu } from './AccountMenu'
import { useModal } from './bits'

/** 一个 Bot：点名字进主聊天。下面能展开当前这趟活的副聊天；一开新的活，旧的就收走，在过程追溯里看 */
function BotRow({ b }: { b: BotId }) {
  const { s, role, route } = useStore()
  const { here: subs, busy } = useSubs(b)
  const here = route.page === 'bot' && (route.id ?? 'main') === b
  const sub = here && route.sub?.startsWith('sub-') ? route.sub.slice(4) : null
  // 正在看它就展开；它派活时自动弹出来，做完也留着。自己点过箭头，以自己点的为准
  const [mine, setMine] = useState<boolean | null>(null)
  useEffect(() => { if (busy) setMine(true) }, [busy])
  const open = subs.length > 0 && (mine ?? here)
  const live = useLive()
  const doing = live.findLast((x) => x.r.bot === b && !isOver(x.r, x.t))?.r
  const runs = useRuns()
  // 真跑的活：在做就写在做什么，刚做完就写结果
  const real = runs.findLast((r) => r.bot === b && r.began && r.status === 'run')
  const told = b !== 'main' || !!runs.findLast((r) => r.bot === b)?.began
  const line: ReturnType<typeof botLine> = real ? { text: `正在做：${real.task}`, tone: 'run' } : live.length && (b === 'main' || doing) ? { text: doing ? `正在做：${doing.task}` : '正在安排', tone: doing ? 'run' : 'ok' } : told ? botLine(runs, b) : { text: interpretStatus(s).label, tone: asks(s, role).some((a) => a.main) ? 'warn' : 'ok' }
  // 手上有两趟活时，分开写明各是为了什么
  const many = new Set(subs.map((x) => x.run)).size > 1
  return (
    <div className="bot-w">
      <div className={here && !sub ? 'bot-l on' : 'bot-l'}>
        <a href={`#/bot/${b}`} className="bot-row" aria-current={here && !sub ? 'page' : undefined} title={BOTS[b].name}>
          <BotFace bot={b} />
          <span className="bot-b"><b>{BOTS[b].name}{BOTS[b].owner && BOTS[b].owner !== role && <i>{MEMBERS[BOTS[b].owner!].name}的</i>}</b><span>{line.text}</span></span>
          {line.tone === 'warn' && <span className="pip" title="需要留意" />}
          {line.tone === 'run' && <span className="spin sm" title="进行中" />}
        </a>
        {subs.length > 0 && <button className="chev" aria-label={`${open ? '收起' : '展开'}${spaced(BOTS[b].name)}的副聊天`} aria-expanded={open} onClick={() => setMine(!open)}><Icon name="down" small /></button>}
      </div>
      {open && (
        <ul className="subs" aria-label={`${spaced(BOTS[b].name)}的聊天`}>
          <li><a href={`#/bot/${b}`} className={here && !sub ? 'on' : ''}><Icon name="home" small /><span>主聊天</span></a></li>
          {subs.map((x, i) => (
            <li key={x.key}>{many && subs[i - 1]?.run !== x.run && <span className="subs-c">{x.run.task}</span>}<a href={subHref(x)} className={x.key === sub ? 'on' : ''} aria-current={x.key === sub ? 'page' : undefined} title={`子 Agent ${x.n}：${x.name}，为了“${x.run.task}”`}>
              {x.state === 'run' ? <span className="spin sm" /> : <i className={x.state}>{x.state === 'done' ? '✓' : x.state === 'stop' ? '‖' : '·'}</i>}<span>{x.name}</span><time>{{ run: '正在做', wait: '等着', stop: '停下了', done: x.run.at.split(' ')[0] }[x.state]}</time>
            </a></li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Side({ open, onClose }: { open: boolean; onClose: () => void }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => { if (open) box.current?.querySelector<HTMLElement>('a')?.focus() }, [open])
  const { s, role, route, jump, setRole, agent, events } = useStore()
  const mine = BOT_IDS.filter((b) => b === 'main' || BOTS[b].owner === role)
  const rest = BOT_IDS.filter((b) => !mine.includes(b))
  const unread = unreadTotal(s, role)
  const nav: { page: string; icon: IconName; text: string; n?: number }[] = [
    { page: 'msg', icon: 'chat', text: '消息', n: unread },
    { page: 'trace', icon: 'branch', text: '过程追溯' },
    { page: 'library', icon: 'book', text: '流程配方' },
    { page: 'map', icon: 'map', text: '研究地图' },
  ]
  return (
    <aside ref={box} className={open ? 'side open' : 'side'} id="side" onClick={(e) => (e.target as Element).closest('a') && onClose()}>
      <div className="brand"><span className="mark" aria-hidden="true">S</span><div><b>ScienceFlow</b><span>{PROJECT.name}</span></div><em>{agent === 'codex' ? '已接 Codex' : events.length ? '断开了' : '演示版'}</em></div>
      <nav aria-label="Bot">
        <div className="cap">我的 Bot</div>{mine.map((b) => <BotRow key={b} b={b} />)}
        <div className="cap">课题组的 Bot</div>{rest.map((b) => <BotRow key={b} b={b} />)}
      </nav>
      <nav className="nav" aria-label="页面">
        {nav.map((x) => (
          <a key={x.page} href={`#/${x.page}`} className={route.page === x.page ? 'on' : ''} aria-current={route.page === x.page ? 'page' : undefined} title={x.text}>
            <Icon name={x.icon} /><span className="nav-t">{x.text}</span>{!!x.n && <span className="n">{x.n}<span className="sr"> 条未读</span></span>}
          </a>
        ))}
      </nav>
      <details className="demo">
        <summary title="演示控制"><span className="nav-t">演示控制</span><Icon name="down" small /></summary>
        <label htmlFor="stage">跳到哪一步</label>
        <select id="stage" value={stageOf(s)} onChange={(e) => jump(+e.target.value)}>{STAGES.map((x, i) => <option key={x.name} value={i}>{i + 1}. {x.name}</option>)}</select>
        <button className="btn sec" onClick={() => { jump(0); setRole('jia', 'bot/main') }}>从头开始</button>
        <p>这几步和数字都是录好的示例。</p>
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
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!source) return
    const off = () => showSource(null)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && off()
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element).closest('.num') && off()
    addEventListener('keydown', key)
    addEventListener('pointerdown', down)
    addEventListener('scroll', off, true)
    return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', down); removeEventListener('scroll', off, true) }
  }, [source, showSource])
  const hit = source && lookup(source.ref)
  if (!source || !hit) return null
  const left = Math.min(Math.max(source.x - 130, 12), innerWidth - 272)
  const below = source.y + 170 < innerHeight
  return (
    <div ref={box} className="pop" role="dialog" aria-label="数字来源" style={{ left, top: below ? source.y + 8 : source.y - 180 }}>
      <div className="pop-h"><b>{hit.field.value}</b><button className="icon-btn" aria-label="关闭" onClick={() => showSource(null)}><Icon name="close" small /></button></div>
      <p>{hit.field.label}</p>
      <p className="mut">来自{hit.artifact.name}（{hit.artifact.hash}），{hit.artifact.by}，统计 Bot 计算</p>
      <button className="link" onClick={() => { showSource(null); setPanel({ t: 'table', id: hit.id }) }}>打开{hit.artifact.name}</button>
    </div>
  )
}

/** 右侧抽屉。用浏览器自带的模态窗：焦点留在里面，Esc 能关，关掉后焦点回到原处 */
function Drawer({ panel }: { panel: NonNullable<Panel> }) {
  const { setPanel } = useStore()
  const ref = useModal()
  return (
    <dialog ref={ref} className="drawer" aria-label={panel.t === 'table' ? '完整的表' : '换一份数据'} onCancel={(e) => { e.preventDefault(); setPanel(null) }} onClick={(e) => e.target === ref.current && setPanel(null)}>
      <div className="drawer-in">
        <button className="icon-btn drawer-x" aria-label="关闭" onClick={() => setPanel(null)}><Icon name="close" /></button>
        {panel.t === 'table' ? <Result id={panel.id} /> : <DataPicker />}
      </div>
    </dialog>
  )
}

/** 锚点改过：旧结果照样能用，旁边标出来。张老师能一下改回来 */
function Moved() {
  const { s, role, act } = useStore()
  const a = changedAnchor(s)
  return a ? <div className="paused" role="status"><Icon name="warn" small /><span>{a.label}改成了 {a.value}，旧结果标着“{OLD}”。</span>{role === 'pi' && <button className="link" onClick={() => act({ type: 'restoreAnchors', as: role })}>改回原来的锚点</button>}</div> : null
}

export function Shell({ title, icon, extra, children }: { title: string; icon?: ReactNode; extra?: ReactNode; children: ReactNode }) {
  const { s, role, toast, panel } = useStore()
  const [menu, setMenu] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const close = () => { setMenu(false); btn.current?.focus() }
  const unread = unreadTotal(s, role)
  useEffect(() => {
    if (!menu) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false)
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [menu])
  return (
    <div className="app">
      <Side open={menu} onClose={close} />
      {menu && <div className="scrim" onClick={close} />}
      <main className="main" inert={menu}>
        <header className="topbar">
          <button ref={btn} className="icon-btn menu" aria-label={unread ? `打开菜单，${unread} 条未读` : '打开菜单'} aria-expanded={menu} aria-controls="side" onClick={() => setMenu(true)}><Icon name="menu" />{unread > 0 && <span className="pip" />}</button>
          {icon}
          <h1 className="top-t">{title}</h1>
          {extra}
          <AccountMenu />
        </header>
        <Moved />
        <section className="stage">{children}</section>
      </main>
      {panel && <Drawer panel={panel} />}
      <SourcePop />
      <LiveBar />
      <div className="toast-w" role="status" aria-live="polite">{toast && <div className="toast">{toast}</div>}</div>
    </div>
  )
}
