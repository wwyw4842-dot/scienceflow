import { useState } from 'react'
import { SNIPPETS } from '../domain/copy'
import { YI_REASON } from '../replay/fakeAi'
import { useStore } from '../store'
import { Dialog } from '../ui/bits'

export function RejudgeDialog({ onClose }: { onClose: () => void }) {
  const { play, go } = useStore()
  const [reason, setReason] = useState('')
  return (
    <Dialog title="改判一条规范" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault()
        onClose()
        play({ title: '按 B 版输入重写', by: 'yi' }, 1400, { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason }, () => go('trace/interpret'))
      }}>
        <div className="swap"><b>{SNIPPETS.conservative.name}</b><span className="toggle off">建议</span>改为<span className="toggle on">挂载</span></div>
        <p className="f-n">甲的 A 版原样保留，从这一步另外分出 B 版。两版意见不同，会请张老师裁决。</p>
        <label className="f-l" htmlFor="rj">理由，会作为你的原话附在卡片上</label>
        <textarea id="rj" autoFocus rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        {!reason && <button type="button" className="btn ghost sm example" onClick={() => setReason(YI_REASON + '。')}>填入演示理由</button>}
        <div className="dialog-a"><button type="button" className="btn sec" onClick={onClose}>取消</button><button className="btn pri" disabled={!reason.trim()}>改判，并发给张老师</button></div>
      </form>
    </Dialog>
  )
}
