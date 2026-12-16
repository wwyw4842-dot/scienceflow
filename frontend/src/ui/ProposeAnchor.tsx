import { useState } from 'react'
import { MEMBERS } from '../domain/copy'
import { usesAnchors } from '../domain/state'
import type { Anchor } from '../domain/types'
import { RECORDED_ANCHORS, YI_SAMPLE_REASON } from '../replay/fakeAi'
import { useStore } from '../store'
import { Avatar, Dialog } from './bits'

export interface Wish { id: Anchor['id']; value?: string; reason?: string }

/** 在总管这里改锚点。甲、乙是提议，由张老师批准；张老师先看清哪些结果会作废，确认后才生效 */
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
  const pending = s.cards.find((c) => c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === id)
  const blocked = !pi && pending
  const changed = !!value.trim() && value.trim() !== a.value
  // 改回录制时的值，而且别的锚点都没动过，旧结果就能接着用
  const back = value.trim() === RECORDED_ANCHORS[id] && s.anchors.every((x) => x.id === id || x.value === RECORDED_ANCHORS[x.id])
  const hit = usesAnchors(s)
  const ok = changed && !blocked && (pi || !!reason.trim())
  return (
    <Dialog title={pi ? '改锚点' : '提议改锚点'} onClose={() => onClose(false)}>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (!ok) return
        if (act(pi ? { type: 'changeAnchor', as: role, anchor: id, value, reason } : { type: 'proposeAnchor', as: role, anchor: id, value, reason })) { onClose(true); notify(pi ? '锚点改好了，已经通知用到它的人' : '已发给张老师，批准之前锚点不变') }
      }}>
        {!pi && <p className="mut">锚点一改，用到它的结果都要重算，所以要张老师批准。</p>}
        <label className="f-l" htmlFor="an-i">改哪一个</label>
        <select id="an-i" value={id} onChange={(e) => { setId(e.target.value as Anchor['id']); setTyped({ reason: typed.reason }) }}>{s.anchors.map((x) => <option key={x.id} value={x.id}>{x.label}：{x.value}</option>)}</select>
        {pending && <p className="mut">{MEMBERS[pending.from].name}已提议改为“{pending.change!.after}”，{pi ? '在等你决定。你直接改的话，那条提议就作废。' : '等张老师决定。'}</p>}
        {!blocked && (
          <>
            <label className="f-l" htmlFor="an-v">改为</label>
            <input id="an-v" value={value} onChange={(e) => setTyped({ ...typed, value: e.target.value })} />
            <label className="f-l" htmlFor="an-r">{pi ? '理由，可以不写' : '理由，会作为你的原话附上'}</label>
            <textarea id="an-r" rows={2} value={reason} onChange={(e) => setTyped({ ...typed, reason: e.target.value })} />
          </>
        )}
        {pi && changed && (
          <div className="hit" role="status">
            {back ? <p>这是原来的锚点。改回来以后，旧结果能接着用。</p> : hit.length ? (
              <>
                <b>确认以后，这 {hit.length} 步的结果作废，要重新算：</b>
                <ul>{hit.map((n) => <li key={n.id}><Avatar who={n.owner} size="sm" />{n.title}</li>)}</ul>
                <p>我会通知负责的人，后面的步骤先停下。可以改回来。</p>
              </>
            ) : <p>还没有步骤用到它，不影响现有结果。</p>}
          </div>
        )}
        <div className="dialog-a"><button type="button" className="btn sec" onClick={() => onClose(false)}>取消</button><button className="btn pri" disabled={!ok}>{pi ? '确认修改' : '发给张老师'}</button></div>
      </form>
    </Dialog>
  )
}
