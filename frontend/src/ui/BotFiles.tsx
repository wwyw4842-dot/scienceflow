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
import { SKILLS, skillsOf } from '../domain/bots'
import { mcpsOfBot } from '../domain/mcp'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { McpChip, SkillChip, type Open } from './Chips'
import { Icon } from './Icon'
import { MemoryList, Permissions } from './Memory'
import { Markdown } from './bits'

const SOUL: Record<BotId, string> = { main: mainSoul, write: writeSoul, stat: statSoul, check: checkSoul, gate: gateSoul }
const FLOW: Record<BotId, string> = { main: mainFlow, write: writeFlow, stat: statFlow, check: checkFlow, gate: gateFlow }

const FILES = ['soul.md', 'workflow.md', 'memory.md', 'permissions.md'] as const
const NOTE: Record<(typeof FILES)[number], string> = { 'soul.md': '它是谁，怎么带小组，守什么规矩。只能看，不能改。', 'workflow.md': '它怎么干活。只能看，不能改。', 'memory.md': '一条记一件事，新的在上面。它每次干活前都会先看。', 'permissions.md': '什么自己做，什么要先问。' }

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

/** Bot 自己的档案：它是谁、怎么干活、记得什么、能做什么 */
export function BotFiles({ id, onOpen }: { id: BotId; onOpen?: (o: Open) => void }) {
  const { go } = useStore()
  const [file, setFile] = useState<(typeof FILES)[number]>('soul.md')
  const open = onOpen ?? ((o: Open) => go(`library/${o.t}/${o.id}`))
  const byName = (name: string) => {
    const k = SKILLS.find((x) => x.name === name)
    if (k) open({ t: 'skill', id: k.id })
  }
  return (
    <div className="files">
      <Related id={id} onOpen={open} />
      <div className="file-tabs" role="group" aria-label="文件">
        {FILES.map((f) => <button key={f} className={f === file ? 'on' : ''} aria-pressed={f === file} onClick={() => setFile(f)}><Icon name="file" small />{f}</button>)}
      </div>
      <div className="file-note">{NOTE[file]}</div>
      {file === 'memory.md' ? <MemoryList id={id} /> : file === 'permissions.md' ? <Permissions id={id} /> : <Markdown text={file === 'soul.md' ? SOUL[id] : FLOW[id]} onSkill={byName} />}
    </div>
  )
}
