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
import { CATEGORIES, SKILLS, skillsOf } from '../domain/bots'
import { MCPS, mcpsOfBot, mcpsOfSkill } from '../domain/mcp'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'
import { MemoryList, Permissions } from './Memory'
import { Markdown } from './bits'

const SOUL: Record<BotId, string> = { main: mainSoul, write: writeSoul, stat: statSoul, check: checkSoul, gate: gateSoul }
const FLOW: Record<BotId, string> = { main: mainFlow, write: writeFlow, stat: statFlow, check: checkFlow, gate: gateFlow }

const skillsMd = (id: BotId) =>
  `# 会的技能\n\n${CATEGORIES.map((c) => {
    const list = skillsOf(id).filter((k) => k.cat === c.id)
    return list.length ? `## ${c.name}\n${list.map((k) => `- [[${k.name}]]：${k.desc}${mcpsOfSkill(k).length ? `用到 ${mcpsOfSkill(k).map((m) => `[[${m.name}]]`).join('、')}。` : ''}`).join('\n')}\n` : ''
  }).filter(Boolean).join('\n')}`

/** 用到的 MCP，从它会的技能推导 */
const mcpMd = (id: BotId) =>
  `# 用到的 MCP\n\n${mcpsOfBot(id).map((m) => {
    const list = skillsOf(id).filter((k) => mcpsOfSkill(k).includes(m))
    return `## [[${m.name}]]\n- ${m.desc}\n- ${list.length ? `哪些技能在用：${list.map((k) => `[[${k.name}]]`).join('、')}` : '每次干活前都会先看'}\n`
  }).join('\n')}`

/** 从卡片或档案里点开一样东西 */
export interface Open { t: 'skill' | 'mcp'; id: string }

const FILES = ['soul.md', 'workflow.md', 'skills.md', 'mcp.md', 'memory.md', 'permissions.md'] as const
const NOTE: Record<(typeof FILES)[number], string> = { 'soul.md': '它是谁，怎么带小组，守什么规矩。只能看，不能改。', 'workflow.md': '它怎么干活。只能看，不能改。', 'skills.md': '它会的技能，和每个技能用到的 MCP。', 'mcp.md': '它用到的工具和数据，从技能自动整理。', 'memory.md': '一条记一件事，新的在上面。它每次干活前都会先看。', 'permissions.md': '什么自己做，什么要先问。' }

export function BotFiles({ id, onOpen }: { id: BotId; onOpen?: (o: Open) => void }) {
  const { go } = useStore()
  const [file, setFile] = useState<(typeof FILES)[number]>('soul.md')
  const open = (name: string) => {
    const k = SKILLS.find((x) => x.name === name)
    const m = MCPS.find((x) => x.name === name)
    const to: Open | null = k ? { t: 'skill', id: k.id } : m ? { t: 'mcp', id: m.id } : null
    if (to) (onOpen ?? ((o: Open) => go(`library/${o.t}/${o.id}`)))(to)
  }
  return (
    <div className="files">
      <div className="file-tabs" role="group" aria-label="文件">
        {FILES.map((f) => <button key={f} className={f === file ? 'on' : ''} aria-pressed={f === file} onClick={() => setFile(f)}><Icon name="file" small />{f}</button>)}
      </div>
      <div className="file-note">{NOTE[file]}</div>
      {file === 'memory.md' ? <MemoryList id={id} /> : file === 'permissions.md' ? <Permissions id={id} /> : <Markdown text={file === 'soul.md' ? SOUL[id] : file === 'workflow.md' ? FLOW[id] : file === 'mcp.md' ? mcpMd(id) : skillsMd(id)} onSkill={open} />}
    </div>
  )
}
