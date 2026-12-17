/**
 * MCP：Bot 的工具和数据从哪里接进来。
 * 技能写明用哪些工具，每个工具只归一个 MCP。“技能用了哪些 MCP”“MCP 被哪些技能用”都从这里推导，不另写，所以两边不会对不上。
 */
import { botOf, BOT_IDS, SKILLS, skillsOf, usedIn, type Skill } from './bots'
import type { Run } from './runs'
import type { BotId } from './types'

export type McpId = 'memory' | 'norms' | 'notes' | 'stats' | 'tables' | 'checks' | 'messages'
/** writes：会写入或发出去 */
export interface Tool { code: string; name: string; writes?: boolean }
export interface Mcp { id: McpId; name: string; desc: string; tools: Tool[]; /** 每个 Bot 都用 */ all?: boolean }

export const MCPS: Mcp[] = [
  {
    id: 'memory', name: '课题记忆', desc: '原话、锚点、批注，和每个 Bot 记得的事。', all: true,
    tools: [
      { code: 'read_memory', name: '读记忆' }, { code: 'remember', name: '记一条记忆', writes: true },
      { code: 'check_anchors', name: '核对锚点' }, { code: 'read_review', name: '读复核意见' }, { code: 'read_note', name: '读批注' }, { code: 'collect_evidence', name: '收双方的依据' },
    ],
  },
  { id: 'norms', name: '规范库', desc: '写作规范，一条一条存着，用的时候来查。', tools: [{ code: 'search_skills', name: '查规范' }] },
  { id: 'notes', name: '文献笔记', desc: '42 篇文献笔记（示例），写作时来查已有研究。', tools: [{ code: 'search_notes', name: '查笔记' }] },
  {
    id: 'stats', name: '统计计算', desc: '跑回归、做检验、复算。用固定的算法，不靠模型猜。',
    tools: [
      { code: 'probe_fields', name: '识别字段' }, { code: 'run_regression', name: '跑回归' }, { code: 'sasabuchi_test', name: '检验形状' },
      { code: 'fieller_interval', name: '算拐点区间' }, { code: 'recompute', name: '再算一遍' }, { code: 'compare_results', name: '核对两份结果' },
    ],
  },
  {
    id: 'tables', name: '结果表', desc: '存统计结果。正文里的每个数字都从这里取。',
    tools: [{ code: 'read_table', name: '读统计表' }, { code: 'trace_numbers', name: '查数字出处' }, { code: 'save_table', name: '存成表', writes: true }],
  },
  {
    id: 'checks', name: '正文检查', desc: '用代码查强论断、单位读法和原话，不由模型自己说通过。',
    tools: [{ code: 'check_claims', name: '查强论断' }, { code: 'check_units', name: '查单位读法' }, { code: 'check_words', name: '对照原话' }, { code: 'check_ready', name: '核对三条红线' }],
  },
  {
    id: 'messages', name: '消息', desc: '起草交接单、发消息、把要决定的事送到人手里。',
    tools: [{ code: 'draft_handoff', name: '写交接单' }, { code: 'send_message', name: '发消息', writes: true }, { code: 'ask_person', name: '送去给人决定', writes: true }],
  },
]
/** Bot 自带的，不经过 MCP */
const OWN: Record<string, string> = {
  detect_slots: '认要求', dispatch: '派活', collect: '收活', merge_results: '合起来', compare_inputs: '对比输入', collect_digest: '整理变化', ask_bot: '问别的 Bot', write_paragraph: '写正文', read_draft: '看稿子', note_paragraph: '贴批注', find_recording: '找录制',
  run_code: '跑代码', list_files: '看资料', save_skill: '做一个技能', make_bot: '建一个 Bot', add_mcp: '接一个 MCP', add_plugin: '装一个插件',
}
export const BUILT_IN = Object.keys(OWN)

export const mcp = (id: string) => MCPS.find((m) => m.id === id)
export const mcpOf = (code: string) => MCPS.find((m) => m.tools.some((t) => t.code === code))
/** 工具给人看的名字。后来加的没有收录，就用它的本名 */
export const toolName = (code: string) => OWN[code] ?? mcpOf(code)?.tools.find((t) => t.code === code)!.name ?? code
const uniq = <T,>(x: T[]) => [...new Set(x)]

export const mcpsOfSkill = (k: Skill): Mcp[] => MCPS.filter((m) => m.tools.some((t) => k.tools.includes(t.code)))
export const skillsOfMcp = (m: Mcp): Skill[] => SKILLS.filter((k) => mcpsOfSkill(k).includes(m))
export const botsOfSkill = (id: string): BotId[] => uniq(usedIn(id).map((u) => u.step.bot!))
export const mcpsOfBot = (b: BotId): Mcp[] => {
  const mods = botOf(b).modules
  return mods ? MCPS.filter((m) => mods.includes(m.id)) : MCPS.filter((m) => m.all || skillsOf(b).some((k) => mcpsOfSkill(k).includes(m)))
}
export const botsOfMcp = (m: Mcp): BotId[] => BOT_IDS.filter((b) => mcpsOfBot(b).includes(m))
/** 到现在真的调用过几次 */
export const callsOf = (list: Run[], m: Mcp) => list.flatMap((r) => r.calls.flatMap((c) => [c, ...(c.steps ?? [])])).filter((c) => !c.wait && mcpOf(c.code) === m).length

/** 搜一个词：直接对上的，加上和它们有关的 */
export function search(text: string) {
  const q = text.trim().toLowerCase()
  const hit = (...t: string[]) => t.some((x) => x.toLowerCase().includes(q))
  const skills = SKILLS.filter((k) => hit(k.name, k.desc))
  const mcps = MCPS.filter((m) => hit(m.name, m.desc, ...m.tools.flatMap((t) => [t.name, t.code])))
  const bots = BOT_IDS.filter((b) => hit(botOf(b).name, botOf(b).job))
  const nearMcps = MCPS.filter((m) => !mcps.includes(m) && skills.some((k) => mcpsOfSkill(k).includes(m)))
  const nearSkills = SKILLS.filter((k) => !skills.includes(k) && mcps.some((m) => mcpsOfSkill(k).includes(m)))
  return { skills, mcps, bots, nearMcps, nearSkills, none: !skills.length && !mcps.length && !bots.length }
}
