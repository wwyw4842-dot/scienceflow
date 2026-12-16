import { botOf, isBot, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { useStore } from '../store'
import { Icon } from './Icon'

const day = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
const GROUPS = [['skills', 'skill', '技能', '做的'], ['mcps', 'mcp', 'MCP', '接的'], ['plugins', 'plugin', '插件', '装的']] as const

/** Bot 自己找来的、要在这台电脑上跑的程序，和要把私下做的技能给全组用，先点一下。只停这一件 */
export function Slips() {
  const { lib, allow } = useStore()
  return (lib?.asks ?? []).filter((a) => a.may).map((a) => (
    <div key={a.id} className="ask ok-card">
      <div className="permit-h"><span className="permit-t">要你点头</span>{day(a.at)}</div>
      <p className="words">{a.line}</p>
      <div className="ops"><button className="op rec" onClick={() => allow(a.id, true)}>可以</button><button className="op" onClick={() => allow(a.id, false)}>不要</button></div>
    </div>
  ))
}

/** Bot 自己做的技能、接的 MCP、装的插件。自带的那些在另外三个页签里 */
export function Made() {
  const { lib, role, flip } = useStore()
  if (!lib) return <p className="mut pad">后端没开。</p>
  return (
    <>
      <Slips />
      {GROUPS.map(([key, what, name, did]) => (
        <section key={key} className="cat">
          <h2>{name}<span>{lib[key].length} 个</span></h2>
          {lib[key].length === 0 && <p className="mut">还没有。</p>}
          <div className="grid">
            {lib[key].map((x) => (
              <div key={x.only + x.name} className={x.on ? 'sk' : 'sk off'}>
                <div className="made-h"><b>{x.name}</b><input type="checkbox" role="switch" className="sw" aria-label={`用${x.name}`} checked={x.on} onChange={() => flip(what, x)} /></div>
                <p>{x.when}</p>
                {(x.url || x.command || x.source) && <code>{x.url || x.source || [x.command, ...(x.args ?? [])].join(' ')}</code>}
                <em>{x.bot && isBot(x.bot) && `${spaced(botOf(x.bot).name)}替`}{x.by === role ? '你' : MEMBERS[x.by]?.name}{did}，{day(x.at)}{what === 'skill' && x.version && x.version !== '1' && `，第 ${x.version} 版`}</em>
                {x.only && <em><Icon name="lock" small />只有你看得到</em>}
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}
