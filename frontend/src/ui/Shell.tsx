import { useEffect, useState, type ReactNode } from 'react'
import { MEMBERS, PROJECT, ROLES } from '../domain/copy'
import { STAGES, changedAnchor, inbox, nextStep, nodeStatus, stageOf } from '../domain/state'
import { connected } from '../../api'
import { lookup } from '../domain/stats'
import type { Role } from '../domain/types'
import { useStore } from '../store'
import { Icon, type IconName } from './Icon'
import { Avatar } from './bits'

export const inboxTitle = (r: Role) => (r === 'pi' ? '导师裁决' : '待我处理')

function Side({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s, role, route, go, jump, setRole } = useStore()
  const count = inbox(s, role).length
  const nav: { page: string; to: string; icon: IconName; text: string; n?: number }[] = [
    { page: 'map', to: 'map/interpret', icon: 'map', text: '研究地图' },
    { page: 'inbox', to: 'inbox', icon: role === 'pi' ? 'scale' : 'inbox', text: inboxTitle(role), n: count },
    { page: 'trace', to: 'trace/interpret', icon: 'branch', text: '过程追溯' },
    { page: 'library', to: 'library', icon: 'layers', text: '技能与流程库' },
  ]
  const next = nextStep(s)
  const stage = stageOf(s)
  return (
    <aside className={open ? 'side open' : 'side'} id="side" onClick={(e) => (e.target as Element).closest('a, .demo-next') && onClose()}>
      <div className="proj">
        <div className="proj-app">
          <span className="proj-mark"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 9.5c1.5-5 4.5-7 8-7M2 9.5h8" /></svg></span>
          ScienceFlow
        </div>
        <div className="proj-name">{PROJECT.name}</div>
        <div className="proj-sub">{PROJECT.sub}</div>
      </div>
      <nav className="nav" aria-label="界面">
        {nav.map((x) => {
          const on = route.page === x.page || (x.page === 'map' && route.page === 'node')
          return (
            <a key={x.page} href={`#/${x.to}`} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}>
              <Icon name={x.icon} />{x.text}{!!x.n && <span className="n">{x.n}</span>}
            </a>
          )
        })}
      </nav>
      <div className="anchors">
        <div className="anchors-t"><Icon name="lock" small />课题锚点<span>4/4 已确认</span></div>
        <ul>{s.anchors.map((a) => <li key={a.id}><b>{a.label}</b>{a.value}</li>)}</ul>
      </div>
      <div className="demo">
        <label htmlFor="stage">演示进度 {stage + 1}/{STAGES.length}</label>
        <div className="demo-row">
          <select id="stage" value={stage} onChange={(e) => jump(+e.target.value)}>
            {STAGES.map((x, i) => <option key={x.name} value={i}>{i + 1}. {x.name}</option>)}
          </select>
          <button className="btn sec sm" onClick={() => { jump(0); setRole('jia', 'map/interpret') }}>重来</button>
        </div>
        {next ? (
          <button className="demo-next" onClick={() => (next.role === role ? go(next.to) : setRole(next.role, next.to))}>
            <Avatar who={next.role} size="sm" /><span>下一步：{next.text}</span><Icon name="right" small />
          </button>
        ) : changedAnchor(s) ? <div className="demo-end paused"><Icon name="clock" small />锚点已改，故事线暂停</div> : <div className="demo-end"><Icon name="check" small />故事线已走完</div>}
      </div>
      <div className="people">
        {ROLES.map((r) => (
          <div className="person" key={r}>
            <Avatar who={r} />
            <div><div className="who">{MEMBERS[r].name}{r === role && '（你）'}</div><div className="role">{MEMBERS[r].duty}</div></div>
          </div>
        ))}
      </div>
    </aside>
  )
}

function Island() {
  const { s, job, go } = useStore()
  if (job)
    return <div className="island" role="status"><Avatar who={job.by} size="sm" /><span className="txt">{job.title}<em>回放中</em></span><span className="spin" /></div>
  const robust = s.nodes.find((n) => n.id === 'robust')!
  if (nodeStatus(s, robust).tone === 'run')
    return (
      <button className="island" onClick={() => go('map/robust')}>
        <Avatar who="yi" size="sm" /><span className="txt">{robust.title}：替换被解释变量<em>1/3 已完成</em></span>
        <svg className="ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" /><circle className="arc" cx="10" cy="10" r="7.5" pathLength="3" strokeDasharray="1 2" transform="rotate(-90 10 10)" /></svg>
      </button>
    )
  return <div className="island quiet"><span className="txt">没有正在运行的任务<em>更新于{s.now}</em></span></div>
}

const MODES = [
  { name: '实时在线推理', note: '模型当场生成' },
  { name: '本地真实计算', note: '统计代码当场运行' },
  { name: '彩排录制回放', note: '模型回复使用录制内容' },
  { name: '离线规则兜底', note: '没有录制时，只给规则结果' },
]
function Truth() {
  const { s } = useStore()
  const [open, setOpen] = useState(false)
  const now = s.phase === 'unrecorded' ? 3 : 2
  return (
    <div className="truth-w">
      <button className="truth" aria-expanded={open} onClick={() => setOpen(!open)} onBlur={() => setOpen(false)}>
        <i className="dot a" /><span>{now === 3 ? '离线规则' : '离线回放'}，示例数据</span>
      </button>
      {open && (
        <div className="pop truth-pop">
          <b>结果是怎么来的</b>
          {MODES.map((m, i) => <div key={m.name} className={(i === now || (connected && i === 1)) ? 'mode on' : 'mode'}><i className={(i === now || (connected && i === 1)) ? 'dot a' : 'dot x'} />{m.name}<span>{m.note}</span></div>)}
          <p>{connected ? '统计结果由本机对模拟面板计算，两套算法交叉复算。模型离线回放。' : '这个原型不连真模型，也不跑真统计。课题、人名和数字都是示例。'}</p>
        </div>
      )}
    </div>
  )
}

function SourcePop() {
  const { source, showSource, go, s } = useStore()
  const hit = source && lookup(source.ref)
  if (!source || !hit) return null
  const left = Math.min(Math.max(source.x - 130, 12), innerWidth - 272)
  const below = source.y + 180 < innerHeight
  return (
    <div className="pop source" role="dialog" aria-label="数字来源" style={{ left, top: below ? source.y + 8 : source.y - 190 }}>
      <div className="source-h"><b>{hit.field.value}</b><button className="icon-btn" aria-label="关闭" onClick={() => showSource(null)}><Icon name="close" small /></button></div>
      <div className="source-l">{hit.field.label}</div>
      <dl><dt>来自</dt><dd>{hit.artifact.name}，{hit.artifact.title}</dd><dt>编号</dt><dd style={{ overflowWrap: 'anywhere' }}>{hit.artifact.hash}</dd><dt>运行</dt><dd>{hit.artifact.by}</dd></dl>
      {s.utest !== 'none' && <button className="btn ghost sm" onClick={() => go(`node/utest/${hit.id}`)}>打开{hit.artifact.name}</button>}
    </div>
  )
}

/** 锚点改过之后，录制结果不能再当证据，所以停下来说清楚 */
function Paused() {
  const { s, role, act } = useStore()
  const a = changedAnchor(s)
  if (!a) return null
  return (
    <div className="paused-bar" role="status">
      <Icon name="warn" />
      <span><b>{a.label}已改为{a.value}。</b>现有结果是按旧锚点录制的，不能当作新锚点的证据，后续步骤先暂停。</span>
      {role === 'pi' ? <button className="btn sec sm" onClick={() => act({ type: 'restoreAnchors', as: 'pi' })}>改回原锚点</button> : <span className="who-can">张老师可以改回原锚点</span>}
    </div>
  )
}

export function Shell({ title, crumb, children }: { title: string; crumb?: { text: string; to: string }; children: ReactNode }) {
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
          <div className="top-t">{crumb && <a className="crumb" href={`#/${crumb.to}`}>{crumb.text} /</a>}<h1>{title}</h1></div>
          <Island />
          <div className="seg" role="group" aria-label="切换角色">
            {ROLES.map((r) => (
              <button key={r} className={r === role ? 'on' : ''} aria-pressed={r === role} onClick={() => setRole(r)}>
                <Avatar who={r} size="sm" /><span>{MEMBERS[r].name}</span>
              </button>
            ))}
          </div>
          <Truth />
        </header>
        <Paused />
        <section className="stage">{children}</section>
      </main>
      <SourcePop />
      <div className="toast-w" role="status" aria-live="polite">{toast && <div className="toast">{toast}</div>}</div>
    </div>
  )
}
