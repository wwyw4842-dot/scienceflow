import { useState } from 'react'
import { BOTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { runs } from '../domain/runs'
import { nodeStatus, relayedOn, staleOf } from '../domain/state'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { Avatar, Quote } from '../ui/bits'
import { RunView } from '../ui/blocks'
import { botOf } from './MapScreen'

const ABOUT: Record<string, string> = {
  lit: '梳理已有研究，说明这篇论文补的是哪块空白。',
  idea: '数字经济可能通过缓解融资约束影响绿色创新。还在探索，不查红线。',
  baseline: '控制企业和年份，看数字经济和绿色创新的基本关系。',
  robust: '换变量、换样本、换方法，看结论是否稳定。',
  utest: '检验有没有倒 U 型关系，给出拐点和它的区间。',
  interpret: '把统计结果写成论文里的一段话。',
}
const RUNS: Record<string, (id: string) => boolean> = {
  lit: (id) => id === 'r-lit', baseline: (id) => id === 'r-base', robust: (id) => id === 'r-robust', utest: (id) => id === 'r-utest', interpret: (id) => /^r-([wc]|rule)-/.test(id),
}

/** 地图右侧：这一步是什么、谁负责、Bot 做了什么 */
export function StepPanel() {
  const { s, role, route, act, go } = useStore()
  const n = s.nodes.find((x) => x.id === route.id) ?? s.nodes.find((x) => x.id === 'interpret')!
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  const st = nodeStatus(s, n)
  const mine = n.owner === role || role === 'pi'
  const done = runs(s).filter((r) => RUNS[n.id]?.(r.id)).reverse()
  const naming = edit?.id === n.id ? edit.text : null
  return (
    <aside className="insp" aria-label={n.title}>
      {naming === null ? (
        <h2>{n.title}{mine && <button className="icon-btn" aria-label="改名" onClick={() => setEdit({ id: n.id, text: n.title })}><Icon name="pen" small /></button>}</h2>
      ) : (
        <form className="rename" onSubmit={(e) => { e.preventDefault(); if (naming.trim() === n.title || act({ type: 'renameNode', as: role, id: n.id, title: naming })) setEdit(null) }}>
          <input aria-label="步骤名称" autoFocus value={naming} maxLength={24} onChange={(e) => setEdit({ id: n.id, text: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && setEdit(null)} />
          <button className="btn pri" disabled={!naming.trim()}>保存</button>
        </form>
      )}
      <p className={st.tone === 'warn' ? 'warn-t' : 'mut'}>{st.label}，{st.desc}</p>
      <p>{ABOUT[n.id] ?? '新加的步骤，还没有记录。'}</p>
      <div className="who-row"><Avatar who={n.owner} size="sm" />{n.owner === role ? '你' : MEMBERS[n.owner].name}负责<Avatar who={botOf(n.id)} size="sm" />{spaced(BOTS[botOf(n.id)].name)}干活</div>
      {relayedOn(s, n.id).map((u) => <Quote key={u.id} by={u.by} text={u.text} meta={`${MEMBERS[u.relayedBy!].name}代记，本人确认过`} />)}
      {n.owner === role && staleOf(s, n.id) === 'rerun' && s.stale[n.id] === 'rerun' && <button className="btn sec" onClick={() => act({ type: 'settleStale', as: role, id: n.id })}>改好了，不用重做</button>}
      {done.length > 0 && <><h3>Bot 做过的事</h3>{done.map((r) => <RunView key={r.id} r={r} full />)}</>}
      {n.id === 'interpret' && <button className="btn pri" onClick={() => go('bot/main')}>去和总管聊这一步</button>}
      {n.custom && mine && <button className="btn sec danger" onClick={() => { if (act({ type: 'removeNode', as: role, id: n.id })) go('map/interpret') }}><Icon name="trash" small />删除步骤</button>}
    </aside>
  )
}
