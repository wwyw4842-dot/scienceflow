import { useEffect, useState } from 'react'
import { PI_ONLY, linkOf } from '../domain/account'
import { botOf, spaced } from '../domain/bots'
import { MEMBERS, ROLES } from '../domain/copy'
import { VIEW, homeOf } from '../domain/ideas'
import type { Role, TeamMember } from '../domain/types'
import { useStore } from '../store'
import { KeyCard } from '../ui/KeyCard'
import { GiveKeys, TeamLogin } from '../ui/Server'
import { Avatar } from '../ui/bits'

export function AccountScreen() {
  const { team, role } = useStore()
  return <Account key={JSON.stringify([team?.on, team?.group, team?.person?.id, role])} />
}

function Account() {
  const { teamMembers, profile, saveName } = useStore()
  const [draft, edit] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [rows, setRows] = useState<TeamMember[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const { s, role, notify, agent, engine, canPackage, mine, login, team, teamOut } = useStore()
  const copy = (r: Role) => navigator.clipboard.writeText(linkOf(r, location.href)).then(() => notify(r === role ? '已复制' : `已复制，发给${MEMBERS[r].name}就行`), () => notify('浏览器不让复制，请手动选中'))
  const home = homeOf(role)
  const group = team?.on && team.person?.id === role ? team.group : undefined
  useEffect(() => {
    if (!group) return
    let active = true
    void teamMembers(role, group).then(result => {
      if (!active) return
      if ('members' in result && Array.isArray(result.members)) setRows(result.members)
      else setFailed(true)
    })
    return () => { active = false }
  }, [group, role, teamMembers, attempt])
  const self = rows?.find(m => m.me)
  const display = team?.on ? profile?.display ?? self?.name ?? '我' : MEMBERS[role].name
  const label = (m: TeamMember) => m.role === 'mentor' ? '导师' : '成员'
  return (
    <div className="page">
      <div className="page-in acct-p">
        <section aria-labelledby="me-h">
          <h2 id="me-h">我</h2>
          <div className="acct-card">
            <div className="acct-row">
              <Avatar who={role} size="lg" mark={team?.on ? Array.from(display)[0] : undefined} />
              <div><b>{display}</b><span>{team?.on ? [self && label(self), /^\d+$/.test(role) && `学号 ${role}`].filter(Boolean).join(' · ') : MEMBERS[role].duty}</span></div>
              {group && draft === null && <button className="btn sec" onClick={() => { setError(''); edit(profile?.name ?? '') }}>{profile?.name ? '编辑姓名' : '填写姓名'}</button>}
            </div>
            {draft !== null && <form className="team-in" onSubmit={async e => {
              e.preventDefault()
              if (saving) return
              setSaving(true)
              const why = await saveName(draft.trim())
              setSaving(false)
              setError(why)
              if (!why) edit(null)
            }}>
              <label>姓名（同组可见）<input autoFocus autoComplete="name" value={draft} onChange={e => edit(e.target.value)} /></label>
              {error && <p role="alert" className="warn-t">{error}</p>}
              <div className="acct-link">
                <button className="btn pri">{saving ? '正在保存' : '保存'}</button>
                <button type="button" className="btn sec" onClick={() => { if (!saving) edit(null) }}>取消</button>
              </div>
            </form>}
            <dl>
              <div><dt>我的 Bot</dt><dd>{[home, ...mine.map((b) => b.id)].map((b) => <a key={b} className="link" href={`#/bot/${b}`}>{botOf(b).name}</a>)}</dd></div>
              <div><dt>新写的想法</dt><dd>{VIEW[s.ideaView]}{role === 'pi' && <a className="link" href="#/bot/gate/ideas">去改</a>}</dd></div>
            </dl>
          </div>
        </section>
        <section aria-labelledby="team-h">
          <h2 id="team-h">课题组服务器</h2>
          <div className="acct-card">
            {team?.on ? (
              <div className="key-now"><i className={team.online ? 'dot g' : 'dot a'} /><b>{team.online ? '连上了' : team.why || '正在连'}</b><span className="mut">{team.group}</span><span className="key-ops"><button className="btn sec" onClick={teamOut}>退出</button></span></div>
            ) : <><TeamLogin who={role} />{team?.why && <p className="warn-t">{team.why}</p>}</>}
          </div>
        </section>
        {team?.person?.can.includes('keys.manage') && (
          <section aria-labelledby="give-h">
            <h2 id="give-h">给大家发 key</h2>
            <GiveKeys />
          </section>
        )}
        {!team?.on && <section aria-labelledby="link-h">
          <h2 id="link-h">我的链接</h2>
          <div className="acct-card">
            <div className="acct-link"><input readOnly aria-label="我的链接" value={linkOf(role, location.href)} onFocus={(e) => e.target.select()} /><button className="btn sec" onClick={() => copy(role)}>复制</button></div>
          </div>
        </section>}
        {agent !== 'off' && (
          <section aria-labelledby="codex-h">
            <h2 id="codex-h">{engine === 'codebuddy' ? 'CodeBuddy' : 'Codex'}</h2>
            <div className="acct-card">
              <div className="key-now"><i className={agent === 'codex' ? 'dot g' : 'dot a'} /><b>{{ codex: '接上了', login: '没登录', replay: '只放录好的' }[agent]}</b>{agent === 'login' && <span className="key-ops"><button className="btn pri" onClick={login}>{engine === 'codebuddy' ? '登录 CodeBuddy' : '用 ChatGPT 登录'}</button></span>}</div>
            </div>
          </section>
        )}
        <section aria-labelledby="key-h">
          <h2 id="key-h">我的 API key</h2>
          <div className="acct-card"><KeyCard key={role} /></div>
        </section>
        {agent !== 'off' && canPackage && (
          <section aria-labelledby="pkg-h">
            <h2 id="pkg-h">下载桌面安装包</h2>
            <div className="acct-card">
              <div className="key-now">
                <b>解开双击「启动」即可在本机运行</b>
                <span className="key-ops">
                  <a className="btn pri" href="/download/mac" download>下载 macOS 版</a>
                  <a className="btn sec" href="/download/windows" download>下载 Windows 版</a>
                </span>
              </div>
            </div>
          </section>
        )}
        <section aria-labelledby="all-h">
          <h2 id="all-h">课题组成员</h2>
          {!team ? <p>正在确认登录状态…</p> : team.on ? (
            !group ? <p>请重新登录课题组</p> :
            failed ? <p role="alert">无法加载成员，请检查登录状态或网络。<button className="btn sec" onClick={() => { setFailed(false); retry(n => n + 1) }}>重试</button></p> :
            !rows ? <p>正在加载成员…</p> :
            !rows.length ? <p>暂无启用的成员</p> :
            <ul className="acct-card">
              {rows.map((row, i) => {
                const m = row.me ? { ...row, name: display } : row
                return (
                  <li key={i}>
                    <div className="acct-row">
                      <span className="av man lg" aria-hidden="true">{Array.from(m.name)[0]}</span>
                      <div><b>{m.name}{m.me && <i>你</i>}</b><span>{label(m)}{m.owner && `，${spaced(botOf(homeOf(m.owner)).name)}归${m.me ? '你' : m.name}管`}</span></div>
                    </div>
                    {m.role === 'mentor' && <div className="acct-ask"><span>只有{m.me ? '你' : m.name}能定</span><ul>{PI_ONLY.map(t => <li key={t}>{t}</li>)}</ul></div>}
                  </li>
                )
              })}
            </ul>
          ) : <ul className="acct-card">
            {ROLES.map((r) => (
              <li key={r}>
                <div className="acct-row">
                  <Avatar who={r} size="lg" /><div><b>{MEMBERS[r].name}{r === role && <i>你</i>}</b><span>{MEMBERS[r].duty}，{spaced(botOf(homeOf(r)).name)}归{r === role ? '你' : MEMBERS[r].name}管</span></div>
                  {role === 'pi' && r !== 'pi' && !team?.on && <button className="btn sec" onClick={() => copy(r)}>复制{MEMBERS[r].name}的链接</button>}
                </div>
                {r === 'pi' && <div className="acct-ask"><span>只有{r === role ? '你' : MEMBERS[r].name}能定</span><ul>{PI_ONLY.map((t) => <li key={t}>{t}</li>)}</ul></div>}
              </li>
            ))}
          </ul>}
        </section>
      </div>
    </div>
  )
}
