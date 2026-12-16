import { useState } from 'react'
import { COLORS, TEMPLATES, nameWhyNot } from '../domain/bots'
import { useStore } from '../store'
import { Ghost } from './Face'
import { Dialog } from './bits'

/** 建一个自己的 Bot：名字，一句话。回车就建好，马上能聊 */
export function NewBot({ job: said = '', onClose }: { job?: string; onClose: () => void }) {
  const { mine, makeBot, go } = useStore()
  const [name, setName] = useState('')
  const [job, setJob] = useState(said)
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const color = TEMPLATES.find((t) => t.name === name.trim())?.color ?? COLORS[mine.length % COLORS.length]
  const make = async () => {
    const no = nameWhyNot(name, mine) || (job.trim() ? '' : '写一句它干什么')
    if (no || busy) return setBad(no)
    setBusy(true)
    const r = await makeBot({ name: name.trim(), job: job.trim(), color })
    setBusy(false)
    if ('error' in r) return setBad(r.error)
    onClose()
    go(`bot/${r.id}`)
  }
  return (
    <Dialog title="建一个 Bot" onClose={onClose}>
      <form className="new-b" onSubmit={(e) => { e.preventDefault(); void make() }}>
        <div className="new-h">
          <Ghost size="xl" mood={name.trim() ? 'happy' : 'default'} mark={[...name.trim()][0] ?? '?'} style={{ '--c': color } as React.CSSProperties} />
          <div>
            <input aria-label="名字" placeholder="名字" autoFocus maxLength={20} value={name} onChange={(e) => { setName(e.target.value); setBad('') }} />
            <input aria-label="一句话，它干什么" placeholder="一句话，它干什么" maxLength={200} value={job} onChange={(e) => { setJob(e.target.value); setBad('') }} />
          </div>
        </div>
        <div className="tpl" role="group" aria-label="模板">
          {TEMPLATES.map((t, i) => <button key={t.name} style={{ '--i': i } as React.CSSProperties} type="button" className={name === t.name ? 'on' : ''} aria-pressed={name === t.name} onClick={() => { setName(t.name); setJob(t.job); setBad('') }}><i style={{ background: t.color }} /><b>{t.name}</b><span>{t.job}</span></button>)}
        </div>
        <div className="dialog-a">{bad && <p className="warn-t" role="alert">{bad}</p>}<button className="btn pri">建好</button></div>
      </form>
    </Dialog>
  )
}
