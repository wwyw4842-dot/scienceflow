import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { BOT_IDS } from '../src/domain/bots'
import { MCPS, mcpsOfBot } from '../src/domain/mcp'

/** 后端真正放行的工具，和界面上写的是同一份。改了一边，另一边也要改 */
const back = JSON.parse(readFileSync(join(import.meta.dirname, '../../backend/tools/catalog.json'), 'utf8'))

it('后端的工具清单和界面一致', () => {
  expect(back.mcps).toEqual(Object.fromEntries(MCPS.map((m) => [m.id, { name: m.name, tools: m.tools.map((t) => t.code) }])))
  expect([...back.writes].sort()).toEqual(MCPS.flatMap((m) => m.tools.filter((t) => t.writes).map((t) => t.code)).sort())
})
it('每个 Bot 能用哪些 MCP，后端和界面一致', () => {
  for (const b of BOT_IDS) expect([...back.bots[b]].sort(), b).toEqual(mcpsOfBot(b).map((m) => m.id).sort())
})
