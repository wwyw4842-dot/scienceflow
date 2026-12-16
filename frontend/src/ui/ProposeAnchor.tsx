import { useState } from 'react'
import { MEMBERS } from '../domain/copy'
import { anchorCost } from '../domain/state'
import type { Anchor } from '../domain/types'
import { YI_SAMPLE_REASON } from '../replay/fakeAi'
import { useStore } from '../store'
import { Avatar, Dialog } from './bits'

export interface Wish { id: Anchor['id']; value?: string; reason?: string }

/** 在总管这里改锚点。甲、乙是提议，由张老师批准；张老师先看清哪几步要重算，确认后才生效 */
export function ProposeAnchor({ wish, onClose }: { wish: Wish; onClose: (sent: boolean) => void }) {
  const { s, role, act, notify } = useStore()
  const pi = role === 'pi'
  const [id, setId] = useState(wish.id)
  const a = s.anchors.find((x) => x.id === id)!
  const demo = !pi && !wish.reason && id === 'sample' && a.value.startsWith('2011')
  // 没动过就跟着所选的锚点走；动过以后，以人写的为准
  const [typed, setTyped] = useState<{ value?: string; reason?: string }>({ value: wish.value, reason: wish.reason })
  const value = typed.value ?? (demo ? '2015–2022 制造业' : a.value)
  const reason = typed.reason ?? (demo ? YI_SAMPLE_REASON : '')
  const pending = s.cards.filter((c) => c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === id)
  const changed = !!value.trim() && value.trim() !== a.value
  const { back, steps: hit } = anchorCost(s, id, value)
  return (
    <Dialog title={pi ? '改锚点' : '提议改锚点'} onClose={() => onClose(false)}>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (!changed) return notify('先写下要改成什么')
        if (act(pi ? { type: 'changeAnchor', as: role, anchor: id, value, reason } : { type: 'proposeAnchor', as: role, anchor: id, value, reason })) { onClose(true); notify(pi ? '锚点改好了，已经通知用到它的人' : '已发给张老师，批准之前锚点不变') }
      }}>
        <label className="f-l" htmlFor="an-i">改哪一个</label>
        <select id="an-i" value={id} onChange={(e) => { setId(e.target.value as Anchor['id']); setTyped({ reason: typed.reason }) }}>{s.anchors.map((x) => <option key={x.id} value={x.id}>{x.label}：{x.value}</option>)}</select>
        {pending.map((c) => <p key={c.id} className="mut">{c.from === role ? '你' : MEMBERS[c.from].name}已提议改为“{c.change!.after}”，等{pi ? '你' : '张老师'}决定。</p>)}
        <label className="f-l" htmlFor="an-v">改为</label>
        <input id="an-v" value={value} onChange={(e) => setTyped({ ...typed, value: e.target.value })} />
        <label className="f-l" htmlFor="an-r">理由，可以不写</label>
        <textarea id="an-r" rows={2} value={reason} onChange={(e) => setTyped({ ...typed, reason: e.target.value })} />
        {pi && changed && (
          <div className="hit" role="status">
            {back ? <p>这是原来的锚点。改回来以后，旧结果就不用标了。</p> : hit.length ? (
              <>
                <b>确认以后，这 {hit.length} 步要重算：</b>
                <ul>{hit.map((n) => <li key={n.id}><Avatar who={n.owner} size="sm" />{n.title}</li>)}</ul>
                <p>旧结果照样能用，旁边标上“按旧锚点算的”。可以改回来。</p>
              </>
            ) : <p>还没有步骤用到它，不影响现有结果。</p>}
          </div>
        )}
        <div className="dialog-a"><button type="button" className="btn sec" onClick={() => onClose(false)}>取消</button><button className="btn pri">{pi ? '确认修改' : '发给张老师'}</button></div>
      </form>
    </Dialog>
  )
}
