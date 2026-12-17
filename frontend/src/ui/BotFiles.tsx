import { useState, type ReactNode } from 'react'
import checkSoul from '../bots/check/soul.md?raw'
import checkFlow from '../bots/check/workflow.md?raw'
import gateSoul from '../bots/gate/soul.md?raw'
import gateFlow from '../bots/gate/workflow.md?raw'
import mainSoul from '../bots/main/soul.md?raw'
import mainFlow from '../bots/main/workflow.md?raw'
import statSoul from '../bots/stat/soul.md?raw'
import statFlow from '../bots/stat/workflow.md?raw'
import writeSoul from '../bots/write/soul.md?raw'
import writeFlow from '../bots/write/workflow.md?raw'
import { ALL_MODULES, SKILLS, botOf, isCore, nameWhyNot, skillsOf } from '../domain/bots'
import { mcpsOfBot } from '../domain/mcp'
import type { BotId, CoreBot, ModuleId, OwnBot } from '../domain/types'
import { useStore } from '../store'
import { McpChip, SkillChip, type Open } from './Chips'
import { Icon } from './Icon'
import { MemoryList, Permissions } from './Memory'
import { Markdown } from './bits'

const SOUL: Record<CoreBot, string> = { main: mainSoul, write: writeSoul, stat: statSoul, check: checkSoul, gate: gateSoul }
const FLOW: Record<CoreBot, string> = { main: mainFlow, write: writeFlow, stat: statFlow, check: checkFlow, gate: gateFlow }

const FILES = ['soul.md', 'workflow.md', 'memory.md', 'permissions.md', '封装配置'] as const

/** 共用的能力模块与写入权限勾选区 */
export function ModuleFields({
  modules,
  onModules,
  canWriteDraft,
  onWriteDraft,
  canSaveTable,
  onSaveTable,
}: {
  modules: ModuleId[]
  onModules: (next: ModuleId[]) => void
  canWriteDraft: boolean
  onWriteDraft: (v: boolean) => void
  canSaveTable: boolean
  onSaveTable: (v: boolean) => void
}) {
  const toggle = (m: ModuleId) => onModules(modules.includes(m) ? modules.filter((x) => x !== m) : [...modules, m])
  return (
    <>
      <span className="f-l">挂载能力模块</span>
      <div className="mod-grid" role="group" aria-label="挂载能力模块">
        {ALL_MODULES.map((m) => (
          <label key={m.id} className={`mod-chip${modules.includes(m.id) ? ' on' : ''}`} title={m.desc}>
            <input type="checkbox" checked={modules.includes(m.id)} onChange={() => toggle(m.id)} />
            <span>{m.name}</span>
          </label>
        ))}
      </div>
      <span className="f-l">写入权限</span>
      <div className="mod-perms" role="group" aria-label="写入权限">
        <label className={`mod-chip${canWriteDraft ? ' on' : ''}`}>
          <input type="checkbox" checked={canWriteDraft} onChange={(e) => onWriteDraft(e.target.checked)} />
          <span>允许写论文正文</span>
        </label>
        <label className={`mod-chip${canSaveTable ? ' on' : ''}`}>
          <input type="checkbox" checked={canSaveTable} onChange={(e) => onSaveTable(e.target.checked)} />
          <span>允许存统计结果表</span>
        </label>
      </div>
    </>
  )
}

interface ConfigValues {
  name: string
  mark: string
  job: string
  soul: string
  modules: ModuleId[]
  canWriteDraft: boolean
  canSaveTable: boolean
}

/** 预置席位与自建 Bot 共用的封装配置编辑表单 */
function BotConfigForm({
  id,
  initial,
  core,
  customized,
  onSave,
  onReset,
  extra,
}: {
  id: BotId
  initial: ConfigValues
  core: boolean
  customized?: boolean
  onSave: (v: ConfigValues) => Promise<void>
  onReset?: () => Promise<void>
  extra?: ReactNode
}) {
  const [name, setName] = useState(initial.name)
  const [mark, setMark] = useState(initial.mark)
  const [job, setJob] = useState(initial.job)
  const [soul, setSoul] = useState(initial.soul)
  const [modules, setModules] = useState<ModuleId[]>(initial.modules)
  const [canWriteDraft, setCanWriteDraft] = useState(initial.canWriteDraft)
  const [canSaveTable, setCanSaveTable] = useState(initial.canSaveTable)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (busy) return
    setBusy(true)
    await onSave({ name, mark, job, soul, modules, canWriteDraft, canSaveTable })
    setBusy(false)
  }

  return (
    <form className="own-f" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <div className="cfg-row">
        <div>
          <label className="f-l" htmlFor={`cfg-n-${id}`}>名字</label>
          <input id={`cfg-n-${id}`} maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="f-l" htmlFor={`cfg-m-${id}`}>角标</label>
          <input id={`cfg-m-${id}`} className="cfg-mark" maxLength={2} placeholder={[...name.trim()][0]?.toUpperCase() || 'B'} value={mark} onChange={(e) => setMark(e.target.value)} />
        </div>
      </div>
      <label className="f-l" htmlFor={`cfg-j-${id}`}>一句话，它干什么</label>
      <input id={`cfg-j-${id}`} maxLength={200} value={job} onChange={(e) => setJob(e.target.value)} />
      <ModuleFields
        modules={modules}
        onModules={setModules}
        canWriteDraft={canWriteDraft}
        onWriteDraft={setCanWriteDraft}
        canSaveTable={canSaveTable}
        onSaveTable={setCanSaveTable}
      />
      <label className="f-l" htmlFor={`cfg-s-${id}`}>soul.md 说明书</label>
      <textarea id={`cfg-s-${id}`} rows={10} value={soul} onChange={(e) => setSoul(e.target.value)} />
      <div className="own-a">
        <button className="btn pri" disabled={busy}>保存</button>
        {core && customized && onReset && (
          <button type="button" className="btn sec" disabled={busy} onClick={() => { setBusy(true); void onReset().finally(() => setBusy(false)) }}>恢复出厂默认</button>
        )}
        {extra}
      </div>
    </form>
  )
}

/** 取第一个完整 Unicode 字符作为角标，避免截断 emoji 代理对 */
export const firstMark = (s: string) => ([...s.trim()][0] ?? '').toUpperCase()

/** 技能和 MCP 是大家共用的，各有自己的页面。这里只列出相关的，点了跳过去 */
function Related({ id, onOpen }: { id: BotId; onOpen: (o: Open) => void }) {
  const [all, setAll] = useState(false)
  const skills = skillsOf(id)
  const mcps = mcpsOfBot(id)
  const few = all ? skills : skills.slice(0, 4)
  return (
    <dl className="rel">
      {skills.length > 0 && <div><dt>会的技能</dt><dd className="lks">{few.map((k) => <SkillChip key={k.id} k={k} onOpen={onOpen} />)}{skills.length > 4 && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '收起' : `还有 ${skills.length - 4} 个`}</button>}</dd></div>}
      <div><dt>用到的 MCP</dt><dd className="lks">{mcps.length > 0 ? mcps.map((m) => <McpChip key={m.id} m={m} onOpen={onOpen} />) : <span className="mut">未挂载</span>}</dd></div>
    </dl>
  )
}

const sameList = (a: ModuleId[], b: ModuleId[]) => a.length === b.length && a.every((x) => b.includes(x))

/** 自己建的 Bot：名字、角标、职责、模块、写权限、说明书都能改 */
function OwnFile({ b, onOpen }: { b: OwnBot; onOpen: (o: Open) => void }) {
  const { mine, setBot, dropBot, notify, go, lib } = useStore()
  const [sure, setSure] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [tab, setTab] = useState<'memory' | 'permissions'>('memory')
  const cur = botOf(b.id)
  const skills = lib?.skills.filter((k) => k.bot === b.id) ?? []

  const save = async (d: ConfigValues) => {
    const no = nameWhyNot(d.name, mine, b.id) || (d.job.trim() ? '' : '写一句它干什么')
    if (no) return notify(no)
    const cleanMark = firstMark(d.mark)
    const x = {
      ...(d.name.trim() !== b.name && { name: d.name.trim() }),
      ...(cleanMark && cleanMark !== cur.mark && { mark: cleanMark }),
      ...(d.job.trim() !== b.job && { job: d.job.trim() }),
      ...(d.soul !== (b.soul ?? '') && { soul: d.soul }),
      ...(!sameList(d.modules, cur.modules) && { modules: d.modules }),
      ...(d.canWriteDraft !== cur.canWriteDraft && { canWriteDraft: d.canWriteDraft }),
      ...(d.canSaveTable !== cur.canSaveTable && { canSaveTable: d.canSaveTable }),
    }
    if (!Object.keys(x).length || (await setBot({ id: b.id, ...x }))) notify('存好了')
  }

  return (
    <div className="files">
      <Related id={b.id} onOpen={onOpen} />
      <BotConfigForm
        id={b.id}
        core={false}
        initial={{
          name: b.name,
          mark: cur.mark,
          job: b.job,
          soul: b.soul ?? '',
          modules: cur.modules,
          canWriteDraft: cur.canWriteDraft,
          canSaveTable: cur.canSaveTable,
        }}
        onSave={save}
        extra={sure
          ? <><button type="button" className="btn sec" disabled={dropping} onClick={async () => { setDropping(true); const ok = await dropBot(b.id); setDropping(false); if (ok) go('bot/main') }}>{dropping ? '正在删…' : '确定删掉'}</button><button type="button" className="link" disabled={dropping} onClick={() => setSure(false)}>不删</button></>
          : <button type="button" className="link" onClick={() => setSure(true)}>删掉这个 Bot</button>}
      />
      {skills.length > 0 && <dl className="rel"><div><dt>会的技能</dt><dd className="lks">{skills.map((k) => <button key={k.name} className="lk" onClick={() => go('library/made')}>{k.name}</button>)}</dd></div></dl>}
      <div className="file-tabs" role="group" aria-label="文件">{(['memory', 'permissions'] as const).map((f) => <button key={f} className={f === tab ? 'on' : ''} aria-pressed={f === tab} onClick={() => setTab(f)}><Icon name="file" small />{f}.md</button>)}</div>
      {tab === 'memory' ? <MemoryList id={b.id} /> : <Permissions id={b.id} />}
    </div>
  )
}

/** Bot 自己的档案：它是谁、怎么干活、记得什么、能做什么、封装配置 */
export function BotFiles({ id, onOpen }: { id: BotId; onOpen?: (o: Open) => void }) {
  const { go, mine: ownList, setBot, notify } = useStore()
  const [file, setFile] = useState<(typeof FILES)[number]>('soul.md')
  const open = onOpen ?? ((o: Open) => go(`library/${o.t}/${o.id}`))
  const byName = (name: string) => {
    const k = SKILLS.find((x) => x.name === name)
    if (k) open({ t: 'skill', id: k.id })
  }
  const own = ownList.find((b) => b.id === id)
  if (!isCore(id)) {
    if (!own) return null
    const cur = botOf(own.id)
    const key = JSON.stringify([own.name, cur.mark, own.job, own.soul ?? '', cur.modules, cur.canWriteDraft, cur.canSaveTable])
    return <OwnFile key={key} b={own} onOpen={open} />
  }

  const cur = botOf(id)
  const soulText = cur.soul ?? SOUL[id]
  const cfgKey = JSON.stringify([cur.name, cur.mark, cur.job, soulText, cur.modules, cur.canWriteDraft, cur.canSaveTable, !!cur.customized])

  const saveCore = async (d: ConfigValues) => {
    const no = nameWhyNot(d.name, ownList, id) || (d.job.trim() ? '' : '写一句它干什么') || (d.soul.trim() ? '' : '写一点说明书')
    if (no) return notify(no)
    const cleanMark = firstMark(d.mark) || firstMark(d.name) || cur.mark
    const ok = await setBot({
      id,
      name: d.name.trim(),
      mark: cleanMark,
      job: d.job.trim(),
      modules: d.modules,
      canWriteDraft: d.canWriteDraft,
      canSaveTable: d.canSaveTable,
      soul: d.soul,
    })
    if (ok) notify('存好了')
  }

  const resetCore = async () => {
    if (await setBot({ id, reset: true })) notify('已恢复出厂默认')
  }

  return (
    <div className="files">
      <Related id={id} onOpen={open} />
      <div className="file-tabs" role="group" aria-label="文件">
        {FILES.map((f) => <button key={f} className={f === file ? 'on' : ''} aria-pressed={f === file} onClick={() => setFile(f)}><Icon name="file" small />{f}</button>)}
      </div>
      {file === 'memory.md' ? <MemoryList id={id} />
        : file === 'permissions.md' ? <Permissions id={id} />
        : file === '封装配置' ? (
          <BotConfigForm
            key={cfgKey}
            id={id}
            core
            customized={cur.customized}
            initial={{
              name: cur.name,
              mark: cur.mark,
              job: cur.job,
              soul: soulText,
              modules: cur.modules,
              canWriteDraft: cur.canWriteDraft,
              canSaveTable: cur.canSaveTable,
            }}
            onSave={saveCore}
            onReset={resetCore}
          />
        )
        : <Markdown text={file === 'soul.md' ? soulText : FLOW[id]} onSkill={byName} />}
    </div>
  )
}
