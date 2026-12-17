import { useEffect, useRef, useState, type ReactNode } from 'react'
import { botOf, BOT_IDS, isCore, spaced } from '../domain/bots'
import { MEMBERS, PROJECT } from '../domain/copy'
import { unreadTotal } from '../domain/feed'
import { asks } from '../domain/asks'
import { botLine } from '../domain/runs'
import { OLD, STAGES, changedAnchor, interpretStatus, stageOf } from '../domain/state'
import { lookup } from '../domain/stats'
import type { BotId, OwnId } from '../domain/types'
import { chatHref, chatsOf, newThread, seenKey, threadIn, type Talking } from '../domain/chats'
import { sayIt } from '../domain/asks'
import { JIA_WORDS, detectSlots } from '../replay/fakeAi'
import { useOption } from './AskCard'
import { DataPicker, Result } from '../screens/Result'
import { isOver } from '../domain/live'
import { talkKey, useLive, useRuns, useStore, type Panel } from '../store'
import { Fold, Glide, Later, useNew, useStay } from './motion'
import { Icon, type IconName } from './Icon'
import { BotFace } from './Face'
import { LiveBar } from './Live'
import { Menu, at, type At } from './Menu'
import { NewBot } from './NewBot'
import { AccountMenu } from './AccountMenu'
import { useModal } from './bits'

/** 一个 Bot。正看着它，下面就列出跟它的几个对话，最近的在上面 */
function BotRow({ b }: { b: BotId }) {
  const { s, role, route, asking, go, dropBot } = useStore()
  const here = route.page === 'bot' && (route.id ?? 'main') === b
  const live = useLive()
  const doing = live.findLast((x) => x.r.bot === b && !isOver(x.r, x.t))?.r
  const runs = useRuns()
  const [menu, setMenu] = useState<At | null>(null)
  const own = !isCore(b)
  const born = useNew()
  // 在做就写在做什么，刚做完就写结果，没活就写它干什么
  const real = runs.findLast((r) => r.bot === b && r.began && r.status === 'run')
  const told = runs.findLast((r) => r.bot === b)
  const line: ReturnType<typeof botLine> = asking.some((x) => x.key.startsWith(`${b}/`)) ? { text: '正在想', tone: 'run' }
    : real ? { text: `正在做：${real.task}`, tone: 'run' }
    : live.length && (b === 'main' || doing) ? { text: doing ? `正在做：${doing.task}` : '正在安排', tone: doing ? 'run' : 'ok' }
    : own ? { text: botOf(b).job, tone: 'ok' }
    : b !== 'main' || told?.began ? botLine(runs, b)
    : { text: s.drafts.length ? interpretStatus(s).label : botOf(b).job, tone: asks(s, role).some((a) => a.main) ? 'warn' : 'ok' }
  // 别的对话做完了没看的
  const list = chatsOf(s, b, role, runs)
  const hasSubs = list.some((c) => !c.empty || asking.some((x) => x.key === talkKey(b, c.id)))
  const unseen = !here && list.some((c) => c.done > (s.seen[role]?.[seenKey(b, c.id)] ?? 0)) && !line.tone.startsWith('run')
  const [open, setOpen] = useState(here)
  useEffect(() => { setOpen(here) }, [here, route.sub])
  return (
    <div className={`bot-w${born}`}>
      <div className={`bot-l${here ? ' on' : ''}`}>
        <a
          href={`#/bot/${b}`}
          className={`bot-row${here ? ' on' : ''}${real || doing ? ' busy' : ''}`}
          aria-current={here ? 'page' : undefined}
          title={botOf(b).name}
          onClick={(e) => { if (here && !route.sub) { e.preventDefault(); setOpen(!open) } else if (here && !open) setOpen(true) }}
          onContextMenu={own ? (e) => setMenu(at(e)) : undefined}
        >
          <BotFace bot={b} />
          <span className="bot-b"><b>{botOf(b).name}{botOf(b).owner && botOf(b).owner !== role && <i>{MEMBERS[botOf(b).owner!].name}的</i>}</b><span>{line.text}</span></span>
          {line.tone === 'warn' && <span className="pip" title="需要留意" />}
          {line.tone === 'run' && <span className="spin sm" title="进行中" />}
          {unseen && <span className="pip new" title="做完了，还没看" />}
        </a>
        {(here || hasSubs) && (
          <button
            type="button"
            className="chev"
            aria-expanded={open}
            aria-label={`${open ? '收起' : '展开'}${botOf(b).name}的对话`}
            title={open ? '收起子对话' : '展开子对话'}
            onClick={() => setOpen(!open)}
          >
            <Icon name="down" small />
          </button>
        )}
      </div>
      {(here || hasSubs) && <Fold open={open}><Chats b={b} /></Fold>}
      {menu && <Menu where={menu} onClose={() => setMenu(null)} items={[{ label: '改名字和那句话', run: () => go(`bot/${b}/files`) }, { label: '删掉', sure: '确定删掉', run: () => { dropBot(b as OwnId); if (here) go('bot/main') } }]} />}
    </div>
  )
}

/** 跟这个 Bot 的几个对话。空的不列，最后一行是“新对话” */
function Chats({ b }: { b: BotId }) {
  const { s, role, route, act, go, asking, dropChat } = useStore()
  const runs = useRuns()
  const now = threadIn(route.sub)
  const list = chatsOf(s, b, role, runs)
  const [menu, setMenu] = useState<{ where: At; c: Talking } | null>(null)
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null)
  const empty = list.find((c) => c.id === now)?.empty ?? true
  const sending = (c: string) => asking.some((x) => x.key === talkKey(b, c))
  const save = () => { if (edit?.name.trim()) act({ type: 'chatName', as: role, bot: b, id: edit.id, name: edit.name }, true); setEdit(null) }
  return (
    <ul className="subs" aria-label={`跟${spaced(botOf(b).name)}的对话`}>
      {list.filter((c) => !c.empty || sending(c.id)).map((c) => (
        <li key={c.id}>
          {edit?.id === c.id ? <form onSubmit={(e) => { e.preventDefault(); save() }}><input aria-label="对话的名字" autoFocus maxLength={30} value={edit.name} onFocus={(e) => e.target.select()} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onBlur={save} onKeyDown={(e) => e.key === 'Escape' && setEdit(null)} /></form> : (
            <>
              <a href={`#/${chatHref(b, c.id)}`} className={c.id === now ? 'on' : ''} aria-current={c.id === now ? 'page' : undefined} onContextMenu={(e) => setMenu({ where: at(e), c })}>
                <span>{c.name}</span>
                {c.busy || sending(c.id) ? <span className="spin sm" title="正在做" /> : c.id !== now && c.done > (s.seen[role]?.[seenKey(b, c.id)] ?? 0) && <span className="pip new" title="做完了，还没看" />}
              </a>
              <button type="button" className="more-b" title="改名或删掉" aria-label={`${c.name}：改名或删掉`} onClick={(e) => { e.stopPropagation(); setMenu({ where: at(e), c }) }}><Icon name="more" small /></button>
            </>
          )}
        </li>
      ))}
      <li><a href={empty ? `#/${chatHref(b, now)}` : `#/${chatHref(b, 'new')}`} className={empty ? 'on add' : 'add'} onClick={(e) => { if (!empty) { e.preventDefault(); go(chatHref(b, newThread())) } }}><Icon name="pen" small /><span>新对话</span></a></li>
      {menu && <Menu where={menu.where} onClose={() => setMenu(null)} items={[
        { label: '改名', run: () => setEdit({ id: menu.c.id, name: menu.c.name }) },
        ...(b === 'main' && !menu.c.id ? [] : [{ label: '删掉', sure: '确定删掉', run: () => { dropChat(b, menu.c.id); if (menu.c.id === now) go(chatHref(b)) } }]),
      ]} />}
    </ul>
  )
}

function Side({ open, onClose }: { open: boolean; onClose: () => void }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => { if (open) box.current?.querySelector<HTMLElement>('a')?.focus() }, [open])
  const { s, role, route, jump, setRole, agent, engine, events, mine: own, go, team } = useStore()
  const run = useOption()
  const [making, setMaking] = useState(false)
  const mine = BOT_IDS.filter((b) => b === 'main' || botOf(b).owner === role)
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
      <div className="brand"><span className="mark" aria-hidden="true">S</span><div><b>ScienceFlow</b><span>{PROJECT.name}</span></div>{team?.on && !team.online && <a className="st bad" href="#/me">没连上服务器</a>}{agent === 'login' ? <a className="st" href="#/me">没登录</a> : <em className={agent === 'codex' ? 'st ok' : agent === 'off' && events.length ? 'st bad' : 'st'}>{agent === 'codex' ? (engine === 'codebuddy' ? '已接 CodeBuddy' : '已接 Codex') : agent === 'off' && events.length ? '断开了' : '演示版'}</em>}</div>
      <Glide sel=".bot-l.on, .nav a.on" />
      <Later><nav aria-label="Bot">
        <div className="cap">我的 Bot<button className="icon-btn" aria-label="建一个 Bot" title="建一个 Bot" onClick={() => setMaking(true)}><Icon name="plus" small /></button></div>
        {[...mine, ...own.map((b) => b.id)].map((b) => <BotRow key={b} b={b} />)}
        <div className="cap">课题组的 Bot</div>{rest.map((b) => <BotRow key={b} b={b} />)}
      </nav></Later>
      <nav className="nav" aria-label="页面">
        {nav.map((x) => (
          <a key={x.page} href={`#/${x.page}`} className={route.page === x.page ? 'on' : ''} aria-current={route.page === x.page ? 'page' : undefined} title={x.text}>
            <Icon name={x.icon} /><span className="nav-t">{x.text}</span>{!!x.n && <span className="n" key={x.n}>{x.n}<span className="sr"> 条未读</span></span>}
          </a>
        ))}
        {team?.on && (
          <a href="?research" title="科研项目" aria-label="科研项目" style={{ color: 'var(--blue-ink)', background: 'var(--blue-soft)', fontWeight: 600 }}>
            <Icon name="layers" /><span className="nav-t">科研项目 ↗</span>
          </a>
        )}
      </nav>
      {!team?.on && <details className="demo">
        <summary title="演示控制"><span className="nav-t">演示控制</span><Icon name="down" small /></summary>
        <label htmlFor="stage">跳到哪一步</label>
        <select id="stage" value={stageOf(s)} onChange={(e) => jump(+e.target.value)}>{STAGES.map((x, i) => <option key={x.name} value={i}>{i + 1}. {x.name}</option>)}</select>
        <button className="btn sec" onClick={() => { if (role !== 'jia') setRole('jia', 'bot/main'); else go('bot/main'); run(sayIt(JIA_WORDS, detectSlots(JIA_WORDS))) }}>放一遍录好的</button>
        <button className="btn sec" onClick={() => { jump(0); setRole('jia', 'bot/main') }}>从头开始</button>
      </details>}
      {making && <NewBot onClose={() => setMaking(false)} />}
    </aside>
  )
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
      <p className="mut">来自{hit.artifact.name}（{hit.artifact.hash}），{hit.artifact.by}，Analyst 计算</p>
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

function Toast({ text }: { text: string | null }) {
  const { here, shut } = useStay(!!text, 180)
  const last = useRef('')
  if (text) last.current = text
  return here ? <div className={!text && shut ? 'toast shut' : 'toast'} key={last.current}>{last.current}</div> : null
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
      <div className="toast-w" role="status" aria-live="polite"><Toast text={toast} /></div>
    </div>
  )
}
