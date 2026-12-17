import { useEffect, useRef, useState } from 'react'
import { ALL_MODULES, botOf, OWN_RIGHTS, RIGHTS, STOPS, isCore, spaced } from '../domain/bots'
import { partyName } from '../domain/feed'
import { allMemos, mayDrop, mayRestore, maySee, mayTeach, toRemember, whyNot, type Memo } from '../domain/memory'
import type { BotId, Role } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'

const who = (m: Memo, me: Role) => {
  const n = m.by === me ? '你' : spaced(partyName(m.by))
  return { 锚点: `${n}定的锚点`, 原话: `${n}的原话`, 决定: `${n}的决定`, 结果: `${n}核对过的结果`, 手动加的: `${n}加的`, 'Bot 总结的': 'Bot 自己总结的' }[m.from]
}

/** memory.md：一条记一件事，新的在上面 */
export function MemoryList({ id }: { id: BotId }) {
  const { s, role, act, notify } = useStore()
  const [text, setText] = useState('')
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  /** 按钮消失后，焦点放到哪里 */
  const [back, setBack] = useState<string | null>(null)
  useEffect(() => {
    if (!back) return
    const el = box.current?.querySelector<HTMLElement>(`[data-memo="${back}"] button`) ?? box.current?.querySelector<HTMLElement>('h2')
    el?.focus()
    setBack(null)
  }, [back])
  const all = allMemos(s).filter((m) => (m.bot === id || m.bot === 'all') && maySee(role, m))
  const own = all.filter((m) => !m.off && m.bot === id)
  const shared = all.filter((m) => !m.off && m.bot === 'all')
  const gone = all.filter((m) => m.off)
  const add = () => {
    const no = whyNot(s, role, id, toRemember(text) ?? text, role)
    if (no) return notify(no)
    if (act({ type: 'memoAdd', as: role, bot: id, text })) { setText(''); notify('记住了') }
  }
  const save = (m: Memo) => {
    const next = edit!.text.trim()
    const no = next === m.text ? null : whyNot(s, null, id, next, role, m.id)
    if (no) return notify(no)
    if (next !== m.text && act({ type: 'memoEdit', as: role, id: m.id, text: next })) notify('改好了，旧的一条留在下面')
    stop(m.id)
  }
  const stop = (mid: string) => { setEdit(null); setBack(mid) }
  const restore = (m: Memo) => {
    const no = whyNot(s, null, id, m.text, role)
    if (no) return notify(no)
    if (act({ type: 'memoRestore', as: role, id: m.id })) { notify('恢复了'); setBack(m.id) }
  }
  const row = (m: Memo) => {
    const editing = edit?.id === m.id && mayDrop(role, m)
    return (
      <li key={m.id} className={m.off ? 'memo off' : 'memo'} data-memo={m.id}>
        {editing ? (
          <form className="memo-f" onSubmit={(e) => { e.preventDefault(); save(m) }}>
            <input aria-label="改这一条" autoFocus maxLength={80} value={edit.text} onChange={(e) => setEdit({ id: m.id, text: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && stop(m.id)} />
            <button className="btn pri" disabled={!edit.text.trim()}>保存</button>
            <button type="button" className="btn sec" onClick={() => stop(m.id)}>取消</button>
          </form>
        ) : <p className="words">{m.text}</p>}
        <div className="memo-m">
          <span>{m.at}，{who(m, role)}{m.off && `。${m.off.why}`}</span>
          {m.aside && !m.off && <span className="warn-t">{m.aside}</span>}
          {m.lock && <span className="memo-l" title={m.lock}><Icon name="lock" small /><span className="sr">{m.lock}</span></span>}
          {!editing && mayDrop(role, m) && <><button className="link" onClick={() => setEdit({ id: m.id, text: m.text })}>改</button><button className="link" onClick={() => { if (act({ type: 'memoDrop', as: role, id: m.id })) { notify('忘掉了，在下面能恢复'); setBack('-') } }}>忘掉</button></>}
          {mayRestore(role, m) && <button className="link" onClick={() => restore(m)}>恢复</button>}
        </div>
      </li>
    )
  }
  return (
    <div className="memos" ref={box}>
      {mayTeach(role, id) ? (
        <form className="memo-f" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add() }}>
          <input aria-label="加一条记忆" maxLength={80} placeholder="加一条，比如：表格都放到附录" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn pri" disabled={!text.trim()}>记住</button>
        </form>
      ) : null}
      {mayTeach(role, id) && botOf(id).owner && <p className="lock-n"><Icon name="lock" small />只有你看得到</p>}
      {!botOf(id).owner && <p className="lock-n eye"><Icon name="eye" small />大家都看得到</p>}
      <h2 tabIndex={-1}>只有它记得的</h2>
      {own.length ? <ul>{own.map(row)}</ul> : <p className="mut">还没有。</p>}
      <h2>全组的 Bot 都记得的</h2>
      <ul>{shared.map(row)}</ul>
      {gone.length > 0 && <details className="memo-g"><summary>不再用的 {gone.length} 条<Icon name="down" small /></summary><ul>{gone.map(row)}</ul></details>}
    </div>
  )
}

/** 按当前 Bot 真实封装配置推导权限与挂载模块 */
export function permissionsOf(id: BotId) {
  const cur = botOf(id)
  const base = isCore(id) ? RIGHTS[id] : OWN_RIGHTS
  const mods = ALL_MODULES.filter((m) => cur.modules.includes(m.id)).map((m) => `${m.name}：${m.desc}`)
  const hasTables = cur.modules.includes('tables')
  const maySaveTable = cur.canSaveTable && hasTables
  const tableWrite = maySaveTable
    ? '允许存统计结果表（旧表自动保留，不覆盖）'
    : cur.canSaveTable && !hasTables
      ? '已勾选存表权限，但未挂载「结果表与溯源」模块，当前无法存表'
      : hasTables
        ? '只读统计结果表，不能直接存表'
        : '未挂载「结果表与溯源」模块，不能读写统计结果表'
  const writes: string[] = [
    cur.canWriteDraft ? '允许写论文正文（旧稿自动保留，不覆盖）' : '只读论文正文，不能直接改写正文',
    tableWrite,
  ]
  const free = base.free.filter((t) => cur.canWriteDraft || !/^写稿、改稿/.test(t))
  const never = [
    ...base.never,
    ...(!cur.canWriteDraft && !base.never.some((x) => x.includes('正文')) ? ['直接改写论文正文（未开启写正文权限）'] : []),
    ...(!maySaveTable && !base.never.some((x) => x.includes('结果表')) ? ['直接写入统计结果表（未开启存表权限或未挂载结果表模块）'] : []),
  ]
  return { mods, writes, free, stops: STOPS, never }
}

/** permissions.md：挂载模块、写入权限、什么自己做、什么先问一句、什么不做 */
export function Permissions({ id }: { id: BotId }) {
  const p = permissionsOf(id)
  const list = (title: string, x: string[]) => <><h2>{title}</h2><ul>{x.map((t) => <li key={t}>{t}</li>)}</ul></>
  return (
    <div className="md">
      {list('已挂载能力模块', p.mods.length ? p.mods : ['未挂载任何业务模块'])}
      {list('写入权限', p.writes)}
      {list('自己就能做', p.free)}
      {list('先问你一句', p.stops)}
      {list('不能做', p.never)}
    </div>
  )
}
