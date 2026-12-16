import { describe, expect, it } from 'vitest'
import { BOT_IDS } from '../src/domain/bots'
import { groups, isOver, planAt, spread, stepsAt, subsOf, talkOf, ticksOf } from '../src/domain/live'
import { crewOf, runs, runsFor } from '../src/domain/runs'
import { STAGES, stateAt } from '../src/domain/state'
import { num } from '../src/domain/stats'

const stages = STAGES.map((_, i) => i)
const run = (i: number, id: string) => runs(stateAt(i)).find((r) => r.id === id)!

describe('调度过程', () => {
  it.each(stages)('第 %i 步：每趟活都从“在想”放到全部做完，不会倒退，也没有漏掉的', (i) => {
    for (const r of runs(stateAt(i))) {
      const n = ticksOf(r)
      expect(planAt(r, 0), r.id).toBeNull()
      expect(planAt(r, 1), r.id).toBeTruthy()
      expect(stepsAt(r, 1).every((x) => x === 'wait'), r.id).toBe(true)
      expect(stepsAt(r, n - 1).every((x) => x === 'done'), r.id).toBe(true)
      const level = { wait: 0, run: 1, done: 2 }
      for (let t = 1; t < n; t++) stepsAt(r, t).forEach((x, k) => expect(level[x], r.id).toBeGreaterThanOrEqual(level[stepsAt(r, t - 1)[k]]))
      expect([isOver(r, n - 2), isOver(r, n - 1)]).toEqual([false, true])
    }
  })
  it('子 Agent 同时开工，先后交活；组长自己的活等它们都交了才做', () => {
    const r = run(1, 'r-w-v1')
    const crew = groups(r.calls).find((g) => g.crew)!.list.map((x) => x.i)
    const all = Array.from({ length: ticksOf(r) }, (_, t) => stepsAt(r, t))
    expect(all.some((x) => crew.every((k) => x[k] === 'run'))).toBe(true)
    expect(all.some((x) => crew.some((k) => x[k] === 'done') && crew.some((k) => x[k] === 'run'))).toBe(true)
    const last = r.calls.length - 1
    for (const x of all) if (x[last] !== 'wait') expect(crew.every((k) => x[k] === 'done')).toBe(true)
  })
  it('几趟活一趟接一趟，前一趟没完，后一趟不开始', () => {
    const list = ['r-say', 'r-w-v1', 'r-c-v1'].map((p) => runs(stateAt(1)).find((r) => r.id.startsWith(p))!)
    const total = list.reduce((n, r) => n + ticksOf(r), 0)
    for (let t = 0; t < total; t++) spread(list, t).forEach((x, k, at) => { if (k && x >= 0) expect(isOver(list[k - 1], at[k - 1])).toBe(true) })
    expect(spread(list, total - 1).every((x, k) => isOver(list[k], x))).toBe(true)
  })
})

describe('副聊天', () => {
  it.each(stages)('第 %i 步：派了几个子 Agent，就有几个副聊天，编号不重复', (i) => {
    for (const r of runs(stateAt(i))) {
      const list = subsOf(r)
      expect(list.length, r.id).toBe(crewOf(r))
      expect(new Set(list.map((x) => x.key)).size).toBe(list.length)
      expect(new Set(list.map((x) => x.name)).size, r.id).toBe(list.length)
    }
  })
  it('没派出去之前不出现，派出去才弹出来', () => {
    const r = run(1, 'r-w-v1')
    expect(subsOf(r, 1)).toEqual([])
    const n = Array.from({ length: ticksOf(r) }, (_, t) => subsOf(r, t).length)
    expect(Math.max(...n)).toBe(3)
    expect(subsOf(r, ticksOf(r) - 1).every((x) => x.state === 'done')).toBe(true)
  })
  it('先是组长交代，最后组长验收；问过的、没做成的都在里面', () => {
    for (const b of BOT_IDS) for (const r of runs(stateAt(9)).filter((x) => x.bot === b)) for (const x of subsOf(r)) {
      const t = talkOf(x)
      expect(t[0].who).toBe('lead')
      expect(t[0].text).toContain('这样算做好')
      expect(t.at(-1)).toMatchObject({ who: 'lead' })
      expect(t.filter((l) => l.call)).toHaveLength(1)
    }
    const all = runs(stateAt(9)).flatMap((r) => subsOf(r)).map((x) => talkOf(x).map((l) => l.text).join('\n'))
    expect(all.filter((t) => t.includes('没算出来'))).toHaveLength(1)
    expect(all.filter((t) => t.includes('算不算空白'))).toHaveLength(1)
  })
  it('还没跑完的，不会说已经交活', () => {
    const list = subsOf(run(0, 'r-robust'))
    expect(list.map((x) => x.state)).toEqual(['done', 'run', 'run', 'wait'])
    for (const x of list.slice(1)) expect(talkOf(x).some((l) => l.call || l.text.includes('收下'))).toBe(false)
  })
  it('乙没批准回传前，甲在副聊天里也看不到结果', () => {
    const text = JSON.stringify(runsFor(stateAt(4), 'jia').flatMap((r) => subsOf(r)).map((x) => talkOf(x)))
    for (const r of ['t3.turning', 't3.p', 't3.ciLow'] as const) expect(text).not.toContain(num(r))
  })
})
