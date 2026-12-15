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
import { CATEGORIES, SKILLS, skillsOf, usedIn } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { jiaWords, piNote } from '../domain/state'
import { DATASET } from '../domain/stats'
import type { AppState, BotId } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Markdown } from './bits'

const SOUL: Record<BotId, string> = { main: mainSoul, write: writeSoul, stat: statSoul, check: checkSoul, gate: gateSoul }
const FLOW: Record<BotId, string> = { main: mainFlow, write: writeFlow, stat: statFlow, check: checkFlow, gate: gateFlow }

const skillsMd = (id: BotId) =>
  `# 会的技能\n\n${CATEGORIES.map((c) => {
    const list = skillsOf(id).filter((k) => k.cat === c.id)
    return list.length ? `## ${c.name}\n${list.map((k) => `- [[${k.name}]]：${k.desc}`).join('\n')}\n` : ''
  }).filter(Boolean).join('\n')}`

/** 记忆来自真实发生过的事，跟着进度变 */
function memoryMd(s: AppState, id: BotId): string {
  const words = jiaWords(s)
  const note = piNote(s)
  const yi = s.utterances.findLast((u) => u.by === 'yi' && u.where === '改判规范')
  const relayed = s.utterances.filter((u) => u.relayedBy && u.confirmed)
  const said = [
    words && `- 甲，${words.at}：“${words.text}”`,
    yi && `- 乙，${yi.at}：“${yi.text}”`,
    note && `- 张老师，${note.at}：“${note.text}”`,
    ...relayed.map((u) => `- ${MEMBERS[u.by].name}，${u.at}：“${u.text}”（${MEMBERS[u.relayedBy!].name}代记，本人确认过）`),
  ].filter(Boolean)
  const anchors = `## 课题锚点\n${s.anchors.map((a) => `- **${a.label}**：${a.value}`).join('\n')}`
  const data = `## 数据和表\n- ${DATASET.file}：${DATASET.firms.toLocaleString('en-US')} 家企业，${DATASET.years}（示例数据）\n- 表 2：基准回归\n${s.utest === 'done' ? '- 表 3：倒 U 型检验\n' : ''}`
  const quotes = `## 大家说过的话\n${said.length ? said.join('\n') : '- 还没有'}`
  return `# 记得的事\n\n${id === 'stat' ? `${data}\n${anchors}` : id === 'check' ? `${quotes}\n\n${data}` : `${quotes}\n\n${anchors}`}`
}

const FILES = ['soul.md', 'workflow.md', 'skills.md', 'memory.md'] as const
const NOTE: Record<(typeof FILES)[number], string> = { 'soul.md': '它是谁，守什么规矩', 'workflow.md': '它怎么干活', 'skills.md': '它会的技能，自动整理', 'memory.md': '它记得的事，随进度更新' }

export function BotFiles({ id, onSkill }: { id: BotId; onSkill?: (skill: string) => void }) {
  const { s, go } = useStore()
  const [file, setFile] = useState<(typeof FILES)[number]>('soul.md')
  const text = file === 'soul.md' ? SOUL[id] : file === 'workflow.md' ? FLOW[id] : file === 'skills.md' ? skillsMd(id) : memoryMd(s, id)
  const open = (name: string) => {
    const k = SKILLS.find((x) => x.name === name)
    if (k) (onSkill ?? ((x: string) => go(`library/skill/${x}`)))(k.id)
  }
  return (
    <div className="files">
      <div className="file-tabs" role="group" aria-label="文件">
        {FILES.map((f) => <button key={f} className={f === file ? 'on' : ''} aria-pressed={f === file} onClick={() => setFile(f)}><Icon name="file" small />{f}</button>)}
      </div>
      <div className="file-note">{NOTE[file]}。只能看，不能改。</div>
      <Markdown text={text} onSkill={open} />
    </div>
  )
}
export const skillPlace = (id: string) => usedIn(id).map((u) => `${u.flow.name}第 ${u.n} 步`)
