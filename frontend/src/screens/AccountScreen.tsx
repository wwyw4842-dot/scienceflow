import { asksOf, linkOf } from '../domain/account'
import { BOTS, spaced } from '../domain/bots'
import { MEMBERS, ROLES } from '../domain/copy'
import { VIEW, homeOf } from '../domain/ideas'
import type { Role } from '../domain/types'
import { useStore } from '../store'
import { Avatar } from '../ui/bits'

/** 账号和成员：我是谁、用哪条链接打开、三个人各管什么 */
export function AccountScreen() {
  const { s, role, notify } = useStore()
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
              <div><dt>我的 Bot</dt><dd><a className="link" href={`#/bot/${home}`}>{BOTS[home].name}</a><span>你们私下说的话，只有你看得到</span></dd></div>
              <div><dt>新写的想法</dt><dd>{VIEW[s.ideaView]}{role === 'pi' ? <a className="link" href="#/bot/gate/ideas">去改</a> : <span>张老师定的</span>}</dd></div>
            </dl>
          </div>
        </section>
        <section aria-labelledby="link-h">
          <h2 id="link-h">我的链接</h2>
          <div className="acct-card">
            <p>用这条链接打开，就是你的账号，不用密码。</p>
            <div className="acct-link"><input readOnly aria-label="我的链接" value={linkOf(role, location.href)} onFocus={(e) => e.target.select()} /><button className="btn sec" onClick={() => copy(role)}>复制</button></div>
            <p className="mut">演示版的链接没有口令，谁拿到都能打开。接上后端以后，每人一条带口令的链接，泄露了可以换一条。</p>
          </div>
        </section>
        <section aria-labelledby="all-h">
          <h2 id="all-h">课题组成员</h2>
          <ul className="acct-card">
            {ROLES.map((r) => (
              <li key={r}>
                <div className="acct-row">
                  <Avatar who={r} size="lg" /><div><b>{MEMBERS[r].name}{r === role && <i>你</i>}</b><span>{MEMBERS[r].duty}，{spaced(BOTS[homeOf(r)].name)}归{r === role ? '你' : MEMBERS[r].name}管</span></div>
                  {role === 'pi' && r !== 'pi' && <button className="btn sec" onClick={() => copy(r)}>复制{MEMBERS[r].name}的链接</button>}
                </div>
                <div className="acct-ask"><span>这些事要先问{r === role ? '你' : MEMBERS[r].name}</span><ul>{asksOf(r).map((t) => <li key={t}>{t}</li>)}</ul></div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
