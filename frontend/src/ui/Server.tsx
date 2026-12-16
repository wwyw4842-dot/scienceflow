import { useEffect, useState, type FormEvent } from 'react'
import { MEMBERS, ROLES } from '../domain/copy'
import type { KeyRow, Role } from '../domain/types'
import { useStore } from '../store'
import { Avatar } from './bits'

/** 登录课题组服务器。密码只送给本机后端，不存 */
export function TeamLogin({ who }: { who?: Role }) {
  const { team, teamIn } = useStore()
  const [url, setUrl] = useState(team?.url ?? '')
  const [person, setPerson] = useState<Role>(who ?? 'jia')
  const [password, setPassword] = useState('')
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setBad(await teamIn(url, person, password))
    setBusy(false)
  }
  return (
    <form className="team-in" onSubmit={send}>
      <input aria-label="服务器地址" placeholder="服务器地址" autoComplete="url" spellCheck={false} required value={url} onChange={(e) => setUrl(e.target.value)} />
      <div role="radiogroup" aria-label="你是谁">{ROLES.map((r) => <button type="button" key={r} role="radio" aria-checked={r === person} onClick={() => setPerson(r)}><Avatar who={r} /><span>{MEMBERS[r].name}</span></button>)}</div>
      <input type="password" aria-label="密码" placeholder="密码" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <button className="btn pri" disabled={busy}>{busy ? '正在登录' : '登录'}</button>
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
