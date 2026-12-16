import { useState } from 'react'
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
import { SKILLS, isCore, nameWhyNot, skillsOf } from '../domain/bots'
import { mcpsOfBot } from '../domain/mcp'
import type { BotId, CoreBot, OwnBot } from '../domain/types'
import { useStore } from '../store'
import { McpChip, SkillChip, type Open } from './Chips'
import { Icon } from './Icon'
import { MemoryList, Permissions } from './Memory'
import { Markdown } from './bits'

const SOUL: Record<CoreBot, string> = { main: mainSoul, write: writeSoul, stat: statSoul, check: checkSoul, gate: gateSoul }
const FLOW: Record<CoreBot, string> = { main: mainFlow, write: writeFlow, stat: statFlow, check: checkFlow, gate: gateFlow }

const FILES = ['soul.md', 'workflow.md', 'memory.md', 'permissions.md'] as const

/** 技能和 MCP 是大家共用的，各有自己的页面。这里只列出相关的，点了跳过去 */
function Related({ id, onOpen }: { id: BotId; onOpen: (o: Open) => void }) {
  const [all, setAll] = useState(false)
  const skills = skillsOf(id)
  const few = all ? skills : skills.slice(0, 4)
  return (
    <dl className="rel">
      <div><dt>会的技能</dt><dd className="lks">{few.map((k) => <SkillChip key={k.id} k={k} onOpen={onOpen} />)}{skills.length > 4 && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '收起' : `还有 ${skills.length - 4} 个`}</button>}</dd></div>
      <div><dt>用到的 MCP</dt><dd className="lks">{mcpsOfBot(id).map((m) => <McpChip key={m.id} m={m} onOpen={onOpen} />)}</dd></div>
    </dl>
  )
}

/** 自己建的 Bot：名字、那句话、说明书都能改 */
function OwnFile({ b }: { b: OwnBot }) {
  const { mine, setBot, dropBot, notify, go, lib } = useStore()
  const [name, setName] = useState(b.name)
  const [job, setJob] = useState(b.job)
  const [soul, setSoul] = useState(b.soul ?? '')
  const [sure, setSure] = useState(false)
  const [tab, setTab] = useState<'memory' | 'permissions'>('memory')
  const skills = lib?.skills.filter((k) => k.bot === b.id) ?? []
  const save = async () => {
    const no = nameWhyNot(name, mine, b.id) || (job.trim() ? '' : '写一句它干什么')
    if (no) return notify(no)
    // 说明书第一行就是那句话。两处都动了，以那句话为准
    const x = { ...(name.trim() !== b.name && { name: name.trim() }), ...(job.trim() !== b.job ? { job: job.trim() } : soul !== (b.soul ?? '') ? { soul } : {}) }
    if (!Object.keys(x).length || (await setBot({ id: b.id, ...x }))) notify('存好了')
  }
  return (
    <div className="files own-f">
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label className="f-l" htmlFor="own-n">名字</label><input id="own-n" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        <label className="f-l" htmlFor="own-j">一句话，它干什么</label><input id="own-j" maxLength={200} value={job} onChange={(e) => setJob(e.target.value)} />
        {b.soul !== undefined && <><label className="f-l" htmlFor="own-s">说明书</label><textarea id="own-s" rows={10} value={soul} onChange={(e) => setSoul(e.target.value)} /></>}
        <div className="own-a"><button className="btn pri">保存</button>{sure ? <><button type="button" className="btn sec" onClick={() => { dropBot(b.id); go('bot/main') }}>确定删掉</button><button type="button" className="link" onClick={() => setSure(false)}>不删</button></> : <button type="button" className="link" onClick={() => setSure(true)}>删掉这个 Bot</button>}</div>
      </form>
      {skills.length > 0 && <dl className="rel"><div><dt>会的技能</dt><dd className="lks">{skills.map((k) => <button key={k.name} className="lk" onClick={() => go('library/made')}>{k.name}</button>)}</dd></div></dl>}
      <div className="file-tabs" role="group" aria-label="文件">{(['memory', 'permissions'] as const).map((f) => <button key={f} className={f === tab ? 'on' : ''} aria-pressed={f === tab} onClick={() => setTab(f)}><Icon name="file" small />{f}.md</button>)}</div>
      {tab === 'memory' ? <MemoryList id={b.id} /> : <Permissions id={b.id} />}
    </div>
  )
}

/** Bot 自己的档案：它是谁、怎么干活、记得什么、能做什么 */
export function BotFiles({ id, onOpen }: { id: BotId; onOpen?: (o: Open) => void }) {
  const { go } = useStore()
  const [file, setFile] = useState<(typeof FILES)[number]>('soul.md')
  const open = onOpen ?? ((o: Open) => go(`library/${o.t}/${o.id}`))
  const byName = (name: string) => {
    const k = SKILLS.find((x) => x.name === name)
    if (k) open({ t: 'skill', id: k.id })
  }
  const mine = useStore().mine.find((b) => b.id === id)
  if (!isCore(id)) return mine ? <OwnFile key={mine.name + mine.job + mine.soul} b={mine} /> : null
  return (
    <div className="files">
      <Related id={id} onOpen={open} />
      <div className="file-tabs" role="group" aria-label="文件">
        {FILES.map((f) => <button key={f} className={f === file ? 'on' : ''} aria-pressed={f === file} onClick={() => setFile(f)}><Icon name="file" small />{f}</button>)}
      </div>
      {file === 'memory.md' ? <MemoryList id={id} /> : file === 'permissions.md' ? <Permissions id={id} /> : <Markdown text={file === 'soul.md' ? SOUL[id] : FLOW[id]} onSkill={byName} />}
    </div>
  )
}
