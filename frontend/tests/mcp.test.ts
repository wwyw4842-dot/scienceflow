import { describe, expect, it } from 'vitest'
import { BOT_IDS, SKILLS } from '../src/domain/bots'
import { BUILT_IN, MCPS, botsOfMcp, callsOf, mcpOf, mcpsOfBot, mcpsOfSkill, search, skillsOfMcp } from '../src/domain/mcp'
import { runs } from '../src/domain/runs'
import { STAGES, initialState, reduce, stateAt } from '../src/domain/state'

const stages = STAGES.map((_, i) => i)
const tools = MCPS.flatMap((m) => m.tools.map((t) => t.code))

describe('技能、Bot、MCP 互相对得上', () => {
  it('每个工具只归一个 MCP，也不和 Bot 自带的重复；名字不撞', () => {
    expect(new Set([...tools, ...BUILT_IN]).size).toBe(tools.length + BUILT_IN.length)
    const names = [...SKILLS.map((k) => k.name), ...MCPS.map((m) => m.name)]
    expect(new Set(names).size).toBe(names.length)
  })
  it('技能写的工具都存在；MCP 的每个工具都有技能在用', () => {
    for (const k of SKILLS) for (const t of k.tools) expect([...tools, ...BUILT_IN], k.name).toContain(t)
    for (const t of tools) expect(SKILLS.some((k) => k.tools.includes(t)), t).toBe(true)
  })
  it('两个方向一致：技能用了哪个 MCP，那个 MCP 就列出这个技能', () => {
    for (const k of SKILLS) for (const m of MCPS) expect(mcpsOfSkill(k).includes(m)).toBe(skillsOfMcp(m).includes(k))
    for (const b of BOT_IDS) for (const m of MCPS) expect(mcpsOfBot(b).includes(m)).toBe(botsOfMcp(m).includes(b))
  })
  it.each(stages)('第 %i 步：记录里的每次调用都认得出来源，而且那个 Bot 确实挂了这个 MCP', (i) => {
    const odd = reduce(initialState(), { type: 'say', as: 'jia', text: '写得更有文采', slots: [] })
    for (const s of [stateAt(i), odd]) for (const r of runs(s)) for (const c of r.calls) {
      const m = mcpOf(c.code)
      if (!m) expect(BUILT_IN, `${r.id} ${c.code}`).toContain(c.code)
      else expect(mcpsOfBot(c.help ?? r.bot), `${r.id} ${c.code}`).toContain(m)
    }
  })
  it('用过几次，数的是真实记录，没跑完的不算', () => {
    const stats = MCPS.find((m) => m.id === 'stats')!
    expect(callsOf(runs(stateAt(0)), stats)).toBeLessThan(callsOf(runs(stateAt(7)), stats))
    expect(callsOf(runs(stateAt(0)), MCPS.find((m) => m.id === 'messages')!)).toBe(0)
  })
})

describe('搜索', () => {
  const names = (x: { name: string }[]) => x.map((k) => k.name)
  it('搜“拐点”：对上的技能和 MCP 在前，相关的 MCP 另列', () => {
    const r = search('拐点')
    expect(names(r.skills)).toEqual(['拐点与置信区间的报告', '拐点置信区间'])
    expect(names(r.mcps)).toEqual(['统计计算'])
    expect(names(r.nearMcps)).toEqual(['规范库', '结果表'])
    expect(names(r.nearSkills)).toContain('Sasabuchi 检验')
  })
  it('能搜工具本名，不分大小写；搜不到就说没有', () => {
    expect(names(search('SEND_message').mcps)).toEqual(['消息'])
    expect(search('量子').none).toBe(true)
  })
  it('直接对上的，不会又出现在相关里', () => {
    for (const q of ['检验', '数字', '消息', '原话', 'Bot']) {
      const r = search(q)
      expect(r.nearMcps.some((m) => r.mcps.includes(m))).toBe(false)
      expect(r.nearSkills.some((k) => r.skills.includes(k))).toBe(false)
    }
  })
})
