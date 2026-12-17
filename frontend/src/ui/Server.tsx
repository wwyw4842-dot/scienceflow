import { useEffect, useState, type FormEvent } from 'react'
import { MEMBERS } from '../domain/copy'
import type { KeyRow, Role } from '../domain/types'
import { useStore } from '../store'
import { Avatar } from './bits'

/** 登录课题组服务器。密码只送给本机后端，不存 */
export function TeamLogin({ who }: { who?: Role }) {
  const { team, checkGroup, teamIn } = useStore()
  const [group, setGroup] = useState(team?.group ?? '')
  const [ready, setReady] = useState(!!team?.group)
  const [register, setRegister] = useState(false)
  const [person, setPerson] = useState<string>(who ?? '')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [invite, setInvite] = useState('')
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const reset = () => {
    setBad('')
    setName('')
    setPassword('')
    setInvite('')
  }
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setBad('')
    if (!ready) {
      const result = await checkGroup(group.trim())
      if ('error' in result) setBad(result.error)
      else { setGroup(result.group); setReady(true) }
    } else {
      setBad(await teamIn(group, person.trim(), password, register ? invite.trim() : undefined, register && name.trim() ? name.trim() : undefined))
    }
    setBusy(false)
  }
  return (
    <form className="team-in" onSubmit={send}>
      {!ready ? <>
        <label>课题组 ID<input placeholder="输入管理员提供的 ID" autoComplete="off" spellCheck={false} required value={group} onChange={(e) => setGroup(e.target.value)} /></label>
        <button className="btn pri" disabled={busy}>{busy ? '正在核对' : '下一步'}</button>
      </> : <>
        <div className="team-choice"><span>课题组 · {group}</span><button className="link" type="button" disabled={busy} onClick={() => { reset(); setReady(false); setPerson(''); setRegister(false) }}>切换课题组</button></div>
        {register && <label>邀请码<input type="password" autoComplete="off" placeholder="一次性邀请码" required value={invite} onChange={(e) => setInvite(e.target.value)} /></label>}
        <label>学号<input autoComplete="username" placeholder={register ? '数字学号，保留前导零' : '学号或原有账号'} required value={person} onChange={(e) => setPerson(e.target.value)} /></label>
        {register && <label>姓名（同组可见）<input autoComplete="name" placeholder="选填，也可登录后补充" value={name} onChange={e => setName(e.target.value)} /></label>}
        <label>密码<input type="password" placeholder={register ? '设置至少 8 位密码' : '输入密码'} autoComplete={register ? 'new-password' : 'current-password'} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="btn pri" disabled={busy}>{busy ? '请稍候' : register ? '注册并登录' : '登录'}</button>
        <button className="link" type="button" disabled={busy} onClick={() => { reset(); setRegister(!register); setPerson('') }}>{register ? '已有账号？去登录' : '有邀请码？注册新账号'}</button>
      </>}
      {bad && <p className="warn-t" role="alert">{bad}</p>}
    </form>
  )
}

/** 张老师给每个人发 key。发出去以后谁都看不到整个，只有最后四位 */
export function GiveKeys() {
  const { notify, teamKeys } = useStore()
  const [rows, setRows] = useState<KeyRow[]>([])
  const [bad, setBad] = useState('')
  const [edit, setEdit] = useState<{ person: Role; key: string } | null>(null)
  const load = () => teamKeys().then((x) => ('keys' in x ? setRows(x.keys) : setBad(x.error)))
  useEffect(() => void load(), []) // 只在打开时看一次，发完再看
  /** key 空着就是收回 */
  const send = async (person: Role, key?: string) => {
    const x = await teamKeys(person, key)
    setBad('error' in x ? x.error : '')
    if ('error' in x) return
    setEdit(null)
    notify(key ? `发给${MEMBERS[person].name}了` : `${MEMBERS[person].name}的收回了`)
    void load()
  }
  return (
    <ul className="acct-card">
      {rows.map((x) => (
        <li key={x.person}>
          <div className="key-now">
            <Avatar who={x.person} /><b>{MEMBERS[x.person].name}</b><span className="mut">{x.set ? `最后四位 ${x.tail}` : '还没发'}</span>
            {edit?.person !== x.person && <span className="key-ops">{x.set && <button className="btn sec" onClick={() => void send(x.person)}>收回</button>}<button className="btn sec" onClick={() => setEdit({ person: x.person, key: '' })}>{x.set ? '换一个' : '发 key'}</button></span>}
          </div>
          {edit?.person === x.person && (
            <form className="acct-link" onSubmit={(e) => { e.preventDefault(); void send(edit.person, edit.key) }}>
              <input type="password" aria-label={`给${MEMBERS[x.person].name}的 key`} placeholder="粘贴 key，sk- 开头" autoComplete="off" autoFocus value={edit.key} onChange={(e) => setEdit({ ...edit, key: e.target.value })} />
              <button className="btn pri" disabled={!edit.key.trim()}>发出去</button><button type="button" className="btn sec" onClick={() => setEdit(null)}>取消</button>
            </form>
          )}
        </li>
      ))}
      {bad && <li className="warn-t" role="alert">{bad}</li>}
    </ul>
  )
}
