import { useState } from 'react'
import { MEMBERS } from '../domain/copy'
import type { Anchor } from '../domain/types'
import { YI_SAMPLE_REASON } from '../replay/fakeAi'
import { useStore } from '../store'
import { Dialog } from './bits'

export interface Wish { id: Anchor['id']; value?: string; reason?: string }

/** 甲、乙在总管这里提议改锚点。发出去以后由张老师批准，锚点先不变 */
export function ProposeAnchor({ wish, onClose }: { wish: Wish; onClose: (sent: boolean) => void }) {
  const { s, role, act, notify } = useStore()
  const [id, setId] = useState(wish.id)
  const a = s.anchors.find((x) => x.id === id)!
  const demo = !wish.reason && id === 'sample' && a.value.startsWith('2011')
  // 没动过就跟着所选的锚点走；动过以后，以人写的为准
  const [typed, setTyped] = useState<{ value?: string; reason?: string }>({ value: wish.value, reason: wish.reason })
  const value = typed.value ?? (demo ? '2015–2022 制造业' : a.value)
  const reason = typed.reason ?? (demo ? YI_SAMPLE_REASON : '')
  const pending = s.cards.find((c) => c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === id)
  return (
    <Dialog title="提议改锚点" onClose={() => onClose(false)}>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (act({ type: 'proposeAnchor', as: role, anchor: id, value, reason })) { onClose(true); notify('已发给张老师，批准之前锚点不变') }
      }}>
        <p className="mut">锚点一改，用到它的结果都要重算，所以要张老师批准。</p>
        <label className="f-l" htmlFor="an-i">改哪一个</label>
        <select id="an-i" value={id} onChange={(e) => { setId(e.target.value as Anchor['id']); setTyped({ reason: typed.reason }) }}>{s.anchors.map((x) => <option key={x.id} value={x.id}>{x.label}：{x.value}</option>)}</select>
        {pending ? <p className="mut">{MEMBERS[pending.from].name}已提议改为“{pending.change!.after}”，等张老师决定。</p> : (
          <>
            <label className="f-l" htmlFor="an-v">改为</label>
            <input id="an-v" value={value} onChange={(e) => setTyped({ ...typed, value: e.target.value })} />
            <label className="f-l" htmlFor="an-r">理由，会作为你的原话附上</label>
            <textarea id="an-r" rows={2} value={reason} onChange={(e) => setTyped({ ...typed, reason: e.target.value })} />
          </>
        )}
        <div className="dialog-a"><button type="button" className="btn sec" onClick={() => onClose(false)}>取消</button><button className="btn pri" disabled={!!pending || !reason.trim() || !value.trim() || value.trim() === a.value}>发给张老师</button></div>
      </form>
    </Dialog>
  )
}
