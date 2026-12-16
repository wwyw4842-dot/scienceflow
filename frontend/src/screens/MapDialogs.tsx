import { useState } from 'react'
import { MEMBERS, ROLES, ZONE } from '../domain/copy'
import type { Anchor, Role, Zone } from '../domain/types'
import { YI_SAMPLE_REASON } from '../replay/fakeAi'
import { useStore } from '../store'
import { Avatar, Dialog, Quote } from '../ui/bits'

export function AddStepDialog({ onClose }: { onClose: () => void }) {
  const { act, role, s, go } = useStore()
  const [title, setTitle] = useState('')
  const [zone, setZone] = useState<Zone>('verify')
  return (
    <Dialog title="新增步骤" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        const id = `n${s.seq + 1}`
        if (await act({ type: 'addNode', as: role, title, zone })) { onClose(); go(`map/${id}`) }
      }}>
        <label className="f-l" htmlFor="st-name">步骤名称</label>
        <input id="st-name" autoFocus value={title} maxLength={24} onChange={(e) => setTitle(e.target.value)} placeholder="例如：异质性分析" />
        <div className="f-l">放在哪个区</div>
        <div className="radio-row">
          {(['explore', 'verify'] as const).map((z) => (
            <label key={z} className={zone === z ? 'rb on' : 'rb'}>
              <input type="radio" name="zone" checked={zone === z} onChange={() => setZone(z)} /><b>{ZONE[z].name}</b><span>{ZONE[z].note}</span>
            </label>
          ))}
        </div>
        <p className="f-n">新步骤由{role === 'pi' ? '张老师' : '你'}主责，可以拖动，也可以从圆点拉线连到别的步骤。</p>
        <div className="dialog-a"><button type="button" className="btn sec" onClick={onClose}>取消</button><button className="btn pri" disabled={!title.trim()}>新增</button></div>
      </form>
    </Dialog>
  )
}

export function RelayDialog({ nodeId, onClose }: { nodeId: string; onClose: () => void }) {
  const { s, act, role, notify } = useStore()
  const others = ROLES.filter((r) => r !== role)
  const [by, setBy] = useState<Role>(others[0])
  const [at, setAt] = useState(s.nodes.some((n) => n.id === nodeId) ? nodeId : 'interpret')
  const [text, setText] = useState('')
  return (
    <Dialog title="代录一句话" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        if (await act({ type: 'relay', as: role, by, text, nodeId: at })) { onClose(); notify(`已请${MEMBERS[by].name}确认，确认前不生效`) }
      }}>
        <p className="f-n">把组会或微信里听到的话记下来。要等说话的人自己确认，才会算作本人的原话。</p>
        <div className="f-l">谁说的</div>
        <div className="seg" role="group" aria-label="谁说的">{others.map((r) => <button type="button" key={r} className={by === r ? 'on' : ''} aria-pressed={by === r} onClick={() => setBy(r)}><Avatar who={r} size="sm" />{MEMBERS[r].name}</button>)}</div>
        <label className="f-l" htmlFor="rl-n">关于哪一步</label>
        <select id="rl-n" value={at} onChange={(e) => setAt(e.target.value)}>{s.nodes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}</select>
        <label className="f-l" htmlFor="rl-t">原话</label>
        <textarea id="rl-t" autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="照原样写，不要概括" />
        <div className="dialog-a"><button type="button" className="btn sec" onClick={onClose}>取消</button><button className="btn pri" disabled={!text.trim()}>请{MEMBERS[by].name}确认</button></div>
      </form>
    </Dialog>
  )
}

export function AnchorDialog({ id, onClose }: { id: Anchor['id']; onClose: () => void }) {
  const { s, role, act, notify } = useStore()
  const a = s.anchors.find((x) => x.id === id)!
  const pending = s.cards.find((c) => c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === id)
  const origin = id === 'sample' ? s.utterances.find((u) => u.by === 'pi' && u.where === '锚点确认') : undefined
  const demo = id === 'sample' && a.value.startsWith('2011')
  const [value, setValue] = useState(demo ? '2015–2022 制造业' : a.value)
  const [reason, setReason] = useState(demo ? YI_SAMPLE_REASON : '')
  return (
    <Dialog title={`锚点：${a.label}`} onClose={onClose}>
      <div className="anchor-now"><b>{a.value}</b><span>张老师 {a.confirmedAt}确认</span></div>
      {origin && <Quote by="pi" text={origin.text} meta={`${origin.at}，${origin.where}`} />}
      {pending ? (
        <p className="f-n">{MEMBERS[pending.from].name}已提议改为“{pending.change!.after}”，等张老师决定。</p>
      ) : role === 'pi' ? (
        <p className="f-n">锚点由您确认。甲或乙提出修改时，会有卡片送到“导师裁决”，您在那里决定。</p>
      ) : (
        <form onSubmit={async (e) => {
          e.preventDefault()
          if (await act({ type: 'proposeAnchor', as: role, anchor: id, value, reason })) { onClose(); notify('提议已发给张老师，锚点暂时不变') }
        }}>
          <p className="f-n">锚点改动会影响下游步骤，所以需要张老师决定。你可以在这里提议。</p>
          <label className="f-l" htmlFor="an-v">改为</label>
          <input id="an-v" value={value} onChange={(e) => setValue(e.target.value)} />
          <label className="f-l" htmlFor="an-r">理由，会作为你的原话附上</label>
          <textarea id="an-r" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="dialog-a"><button type="button" className="btn sec" onClick={onClose}>取消</button><button className="btn pri" disabled={!reason.trim() || !value.trim() || value.trim() === a.value}>发给张老师</button></div>
        </form>
      )}
    </Dialog>
  )
}
