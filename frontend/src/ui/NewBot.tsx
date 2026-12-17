import { useState } from 'react'
import { COLORS, TEMPLATES, nameWhyNot } from '../domain/bots'
import type { ModuleId } from '../domain/types'
import { useStore } from '../store'
import { ModuleFields } from './BotFiles'
import { Ghost } from './Face'
import { Dialog } from './bits'

/** 建一个自己的 Bot：名字，一句话，能力模块与写权限。回车就建好，马上能聊 */
export function NewBot({ job: said = '', onClose }: { job?: string; onClose: () => void }) {
  const { mine, makeBot, go } = useStore()
  const [name, setName] = useState('')
  const [job, setJob] = useState(said)
  const [modules, setModules] = useState<ModuleId[]>(['memory', 'norms', 'notes', 'tables'])
  const [canWriteDraft, setCanWriteDraft] = useState(true)
  const [canSaveTable, setCanSaveTable] = useState(false)
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const color = TEMPLATES.find((t) => t.name === name.trim())?.color ?? COLORS[mine.length % COLORS.length]
  const make = async () => {
    const no = nameWhyNot(name, mine) || (job.trim() ? '' : '写一句它干什么')
    if (no || busy) return setBad(no)
    setBusy(true)
    const r = await makeBot({ name: name.trim(), job: job.trim(), color, modules, canWriteDraft, canSaveTable })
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
          {TEMPLATES.map((t, i) => (
            <button
              key={t.name}
              style={{ '--i': i } as React.CSSProperties}
              type="button"
              className={name === t.name ? 'on' : ''}
              aria-pressed={name === t.name}
              onClick={() => {
                setName(t.name)
                setJob(t.job)
                setModules(t.modules)
                setCanWriteDraft(t.canWriteDraft)
                setCanSaveTable(t.canSaveTable)
                setBad('')
              }}
            >
              <i style={{ background: t.color }} /><b>{t.name}</b><span>{t.job}</span>
            </button>
          ))}
        </div>
        <div className="new-mods">
          <ModuleFields
            modules={modules}
            onModules={setModules}
            canWriteDraft={canWriteDraft}
            onWriteDraft={setCanWriteDraft}
            canSaveTable={canSaveTable}
            onSaveTable={setCanSaveTable}
          />
        </div>
        <div className="dialog-a">{bad && <p className="warn-t" role="alert">{bad}</p>}<button className="btn pri" disabled={busy}>{busy ? '正在建…' : '建好'}</button></div>
      </form>
    </Dialog>
  )
}
