import { useState } from 'react'
import { asks } from '../domain/asks'
import { GRANTS, RIGHTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { partyName } from '../domain/feed'
import { allMemos, mayDrop, mayEdit, mayTeach, type Memo } from '../domain/memory'
import type { BotId, GrantId, Role } from '../domain/types'
import { useStore } from '../store'
import { SmallAsk } from './AskCard'
import { Icon } from './Icon'

const who = (m: Memo, me: Role) => {
  const n = m.by === me ? '你' : spaced(partyName(m.by))
  return { 锚点: `${n}定的锚点`, 原话: `${n}的原话`, 决定: `${n}的决定`, 结果: `${n}核对过的结果`, 手动加的: `${n}加的`, 批准的: `${n}批准的` }[m.from]
}

/** memory.md：一条记一件事，新的在上面 */
export function MemoryList({ id }: { id: BotId }) {
  const { s, role, act, notify } = useStore()
  const [text, setText] = useState('')
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  const all = allMemos(s).filter((m) => m.bot === id || m.bot === 'all')
  const own = all.filter((m) => !m.off && m.bot === id)
  const shared = all.filter((m) => !m.off && m.bot === 'all')
  const gone = all.filter((m) => m.off)
  const teach = mayTeach(role, id)
  const wants = asks(s, role).filter((a) => a.from === id && a.id.startsWith('mem-'))
  const add = () => {
    if (act({ type: 'memoAdd', as: role, bot: id, text }, true)) { setText(''); notify('记住了') }
    else notify('这一条已经记着了')
  }
  const row = (m: Memo) => (
    <li key={m.id} className={m.off ? 'memo off' : 'memo'}>
      {edit?.id === m.id ? (
        <form className="memo-f" onSubmit={(e) => { e.preventDefault(); if (act({ type: 'memoEdit', as: role, id: m.id, text: edit.text }, true)) notify('改好了，旧的一条留在下面'); setEdit(null) }}>
          <input aria-label="改这一条" autoFocus maxLength={80} value={edit.text} onChange={(e) => setEdit({ id: m.id, text: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && setEdit(null)} />
          <button className="btn pri" disabled={!edit.text.trim()}>保存</button>
        </form>
      ) : <p className="words">{m.text}</p>}
      <div className="memo-m">
        <span>{m.at}，{who(m, role)}{m.off && `。${m.off.why}`}</span>
        {m.lock && <span className="memo-l" title={m.lock}><Icon name="lock" small /><span className="sr">{m.lock}</span></span>}
        {mayEdit(role, m) && <button className="link" onClick={() => setEdit({ id: m.id, text: m.text })}>改</button>}
        {mayDrop(role, m) && <button className="link" onClick={() => act({ type: 'memoDrop', as: role, id: m.id }) && notify('忘掉了，在下面能恢复')}>忘掉</button>}
        {m.off?.undo && mayDrop(role, { ...m, off: undefined }) && <button className="link" onClick={() => act({ type: 'memoRestore', as: role, id: m.id }) && notify('恢复了')}>恢复</button>}
      </div>
    </li>
  )
  return (
    <div className="memos">
      {wants.map((a) => <SmallAsk key={a.id} ask={a} />)}
      {teach ? (
        <form className="memo-f" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add() }}>
          <input aria-label="加一条记忆" maxLength={80} placeholder="加一条，比如：表格都放到附录" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn pri" disabled={!text.trim()}>记住</button>
        </form>
      ) : <p className="mut">它归别人管，你只能看。</p>}
      <h2>只有它记得的</h2>
      {own.length ? <ul>{own.map(row)}</ul> : <p className="mut">还没有。</p>}
      <h2>全组的 Bot 都记得的</h2>
      <ul>{shared.map(row)}</ul>
      <p className="mut memo-n"><Icon name="lock" small />带锁的现在不能动：锚点只有张老师能改，原话要等定稿，结果变了会自动换。</p>
      {gone.length > 0 && <details className="memo-g"><summary>不再用的 {gone.length} 条<Icon name="down" small /></summary><ul>{gone.map(row)}</ul></details>}
    </div>
  )
}

/** permissions.md：什么自己做，什么要先问，给过哪些长期许可 */
export function Permissions({ id }: { id: BotId }) {
  const { s, role, act, notify } = useStore()
  const r = RIGHTS[id]
  const given = (Object.keys(s.grants) as GrantId[]).filter((g) => GRANTS[g].bot === id)
  return (
    <div className="md">
      <h2>自己就能做</h2>
      <ul>{r.free.map((x) => <li key={x}>{x}</li>)}</ul>
      <h2>做之前要批准</h2>
      {r.ask.length ? <ul>{r.ask.map((x) => <li key={x.what}>{x.what}，要<b>{x.who}</b>批准</li>)}</ul> : <p>没有。它只检查，不动别人的东西。</p>}
      <h2>不能做</h2>
      <ul>{r.never.map((x) => <li key={x}>{x}</li>)}</ul>
      <h2>给过的长期许可</h2>
      {given.length === 0 && <p className="mut">还没有。批准的时候选了“以后都……”，就会记在这里。</p>}
      {given.map((g) => (
        <div key={g} className="grant"><span>{GRANTS[g].text}<em>{MEMBERS[s.grants[g]!.by].name}，{s.grants[g]!.at} 给的</em></span>
          {(role === GRANTS[g].by || role === 'pi') && <button className="btn sec" onClick={() => act({ type: 'revoke', as: role, id: g }) && notify('收回了，以后会先问')}>收回</button>}
        </div>
      ))}
    </div>
  )
}
