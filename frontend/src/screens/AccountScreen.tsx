import { PI_ONLY, linkOf } from '../domain/account'
import { botOf, spaced } from '../domain/bots'
import { MEMBERS, ROLES } from '../domain/copy'
import { VIEW, homeOf } from '../domain/ideas'
import type { Role } from '../domain/types'
import { useStore } from '../store'
import { KeyCard } from '../ui/KeyCard'
import { GiveKeys, TeamLogin } from '../ui/Server'
import { Avatar } from '../ui/bits'

/** 账号和成员：我是谁、用哪条链接打开、三个人各管什么 */
export function AccountScreen() {
  const { s, role, notify, agent, engine, canPackage, mine, login, team, teamOut } = useStore()
  const copy = (r: Role) => navigator.clipboard.writeText(linkOf(r, location.href)).then(() => notify(r === role ? '已复制' : `已复制，发给${MEMBERS[r].name}就行`), () => notify('浏览器不让复制，请手动选中'))
  const home = homeOf(role)
  return (
    <div className="page">
      <div className="page-in acct-p">
        <section aria-labelledby="me-h">
          <h2 id="me-h">我</h2>
          <div className="acct-card">
            <div className="acct-row"><Avatar who={role} size="lg" /><div><b>{MEMBERS[role].name}</b><span>{MEMBERS[role].duty}</span></div></div>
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
              <div className="key-now"><i className={team.online ? 'dot g' : 'dot a'} /><b>{team.online ? '连上了' : team.why || '正在连'}</b><span className="mut">{team.url}</span><span className="key-ops"><button className="btn sec" onClick={teamOut}>退出</button></span></div>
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
          <ul className="acct-card">
            {ROLES.map((r) => (
              <li key={r}>
                <div className="acct-row">
                  <Avatar who={r} size="lg" /><div><b>{MEMBERS[r].name}{r === role && <i>你</i>}</b><span>{MEMBERS[r].duty}，{spaced(botOf(homeOf(r)).name)}归{r === role ? '你' : MEMBERS[r].name}管</span></div>
                  {role === 'pi' && r !== 'pi' && !team?.on && <button className="btn sec" onClick={() => copy(r)}>复制{MEMBERS[r].name}的链接</button>}
                </div>
                {r === 'pi' && <div className="acct-ask"><span>只有{r === role ? '你' : MEMBERS[r].name}能定</span><ul>{PI_ONLY.map((t) => <li key={t}>{t}</li>)}</ul></div>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
