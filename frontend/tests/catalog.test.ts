import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BOT_IDS } from '../src/domain/bots'
import { BUILT_IN, MCPS, mcpsOfBot, toolName } from '../src/domain/mcp'

/** 后端真正放行的工具，和界面上写的是同一份。改了一边，另一边也要改 */
const back = JSON.parse(readFileSync(join(import.meta.dirname, '../../backend/tools/catalog.json'), 'utf8'))
// 工具箱是每个 Bot 自带的，用来做技能、接 MCP、装插件，不算那 7 个
const { toolbox, ...mcps } = back.mcps

it('后端的工具清单和界面一致', () => {
  expect(mcps).toEqual(Object.fromEntries(MCPS.map((m) => [m.id, { name: m.name, tools: m.tools.map((t) => t.code) }])))
  expect(back.writes.filter((t: string) => !toolbox.tools.includes(t)).sort()).toEqual(MCPS.flatMap((m) => m.tools.filter((t) => t.writes).map((t) => t.code)).sort())
})
it('每个 Bot 能用哪些 MCP，后端和界面一致', () => {
  for (const b of BOT_IDS) {
    expect(back.bots[b], b).toContain('toolbox')
    expect(back.bots[b].filter((m: string) => m !== 'toolbox').sort(), b).toEqual(mcpsOfBot(b).map((m) => m.id).sort())
  }
})
it('后端的自带工具，界面都叫得出名字', () => {
  for (const t of [...back.built_in, ...toolbox.tools]) {
    expect(BUILT_IN, t).toContain(t)
    expect(toolName(t), t).not.toBe(t)
  }
  // 后来接进来的，没有收录，就显示本名
  expect(toolName('find_paper')).toBe('find_paper')
})
