import { useEffect, useState, type FormEvent } from 'react'
import type { Role } from '../domain/types'
import { useStore } from '../store'

/** 后端给的。永远只有最后四位，拿不到整个 key */
interface Status { set: boolean; tail?: string; at?: string; env?: boolean; checked?: boolean; /** 张老师从服务器发来的 */ team?: boolean }
type Got = Status | { error: string } | 'off'

/** 后端没开，或者答的不是我们要的，都算没开 */
async function ask(as: Role, method: 'GET' | 'PUT' | 'DELETE', key?: string): Promise<Got> {
  try {
    const r = await fetch(`/api/key?as=${as}`, { method, cache: 'no-store', ...(method !== 'GET' && { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) }) })
    const x = await r.json()
    return typeof x?.error === 'string' || typeof x?.set === 'boolean' ? x : 'off'
  } catch {
    return 'off'
  }
}

/** 我自己的 key。只在输入框里待到点“保存”，不进课题状态，不存浏览器 */
export function KeyCard() {
  const { notify, role } = useStore()
  const [now, setNow] = useState<Status | 'off' | null>(null)
  const [text, setText] = useState('')
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const [change, setChange] = useState(false)
  useEffect(() => { let on = true; void ask(role, 'GET').then((x) => on && setNow(x === 'off' || 'error' in x ? 'off' : x)); return () => { on = false } }, [role])

  const send = async (method: 'PUT' | 'DELETE', done: (x: Status) => string) => {
    setBusy(true)
    setBad('')
    const x = await ask(role, method, text)
    setBusy(false)
    if (x === 'off') return setBad('后端没开，没有保存')
    if ('error' in x) return setBad(x.error)
    setNow(x)
    setText('')
    setChange(false)
    setSure(false)
    notify(done(x))
  }
  const save = (e: FormEvent) => { e.preventDefault(); if (text.trim() && !busy) void send('PUT', (x) => (x.checked ? '存好了，这个 key 能用' : '存下了，但现在没法确认能不能用')) }

  if (!now) return <p className="mut">正在看……</p>
  if (now === 'off') return <p className="mut">后端没开，现在填不了</p>
  const typing = !now.env && (!now.set || change)
  return (
    <>
      <div className="key-now">
        <i className={now.set ? 'dot g' : 'dot x'} />
        <b>{now.set ? `已填，最后四位 ${now.tail}` : '还没填'}</b>
        {now.env && <span className="mut">来自环境变量</span>}
        {now.team && <span className="mut">张老师发的</span>}
        {now.at && <time>{new Date(now.at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</time>}
        {now.set && !now.env && !change && !sure && <span className="key-ops"><button className="btn sec" onClick={() => setChange(true)}>换一个</button><button className="btn sec" onClick={() => setSure(true)}>删掉</button></span>}
        {sure && <span className="key-ops"><button className="btn sec" disabled={busy} onClick={() => void send('DELETE', () => '删掉了')}>确定删掉</button><button className="btn sec" autoFocus onClick={() => setSure(false)}>不删</button></span>}
      </div>
      {typing && (
        <form className="acct-link" onSubmit={save}>
          <input type="password" aria-label="OpenAI 的 key" placeholder="粘贴 key，sk- 开头" autoComplete="off" spellCheck={false} autoFocus={change} value={text} onChange={(e) => { setText(e.target.value); setBad('') }} />
          <button className="btn pri" disabled={!text.trim() || busy}>{busy ? '正在确认' : '保存'}</button>
          {change && <button type="button" className="btn sec" onClick={() => { setChange(false); setText(''); setBad('') }}>取消</button>}
        </form>
      )}
      {bad && <p className="warn-t" role="alert">{bad}</p>}
    </>
  )
}
