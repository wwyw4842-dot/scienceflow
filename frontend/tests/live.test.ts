import { describe, expect, it } from 'vitest'
import { BOT_IDS } from '../src/domain/bots'
import { groups, handsOf, held, isOver, planAt, spread, stepsAt, subsOf, talkOf, ticksOf } from '../src/domain/live'
import { crewOf, digest, runs } from '../src/domain/runs'
import { STAGES, isStopped, nodeStatus, reduce, stateAt, type Action } from '../src/domain/state'
import type { AppState } from '../src/domain/types'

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
    for (const b of BOT_IDS) for (const r of runs(stateAt(7)).filter((x) => x.bot === b)) for (const x of subsOf(r)) {
      const t = talkOf(x)
      expect(t[0].who).toBe('lead')
      expect(t[0].text).toContain('这样算做好')
      expect(t.at(-1)).toMatchObject({ who: 'lead' })
      expect(t.filter((l) => l.call)).toHaveLength(1)
    }
    const all = runs(stateAt(7)).flatMap((r) => subsOf(r)).map((x) => talkOf(x).map((l) => l.text).join('\n'))
    expect(all.filter((t) => t.includes('没算出来'))).toHaveLength(1)
    expect(all.filter((t) => t.includes('算不算空白'))).toHaveLength(1)
  })
  it('交回来的话开头就是数字，数字照样显示；列表序号才去掉', () => {
    const r = run(1, 'r-w-v1')
    expect(handsOf(r).map((x) => x.now)).toContain('42 篇笔记里有 3 条相关')
    const calls = r.calls.map((c) => (c.got === '42 篇笔记里有 3 条相关' ? { ...c, got: '1. 找到 3 条' } : c))
    expect(handsOf({ ...r, calls }).map((x) => x.now)).toContain('找到 3 条')
  })
  it('还没跑完的，不会说已经交活', () => {
    const list = subsOf(run(0, 'r-robust'))
    expect(list.map((x) => x.state)).toEqual(['done', 'run', 'run', 'wait'])
    for (const x of list.slice(1)) expect(talkOf(x).some((l) => l.call || l.text.includes('收下'))).toBe(false)
  })
})

describe('打断和引导子 Agent', () => {
  const K = 'r-robust-2'
  const one = (s: AppState, key = K) => runs(s).flatMap((r) => subsOf(r, undefined, (k) => isStopped(s, k))).find((x) => x.key === key)!
  it('乙打断：那一个停下，别的照做；说完怎么改就接着做，原话一字不改留在副聊天里', () => {
    const s = reduce(stateAt(0), { type: 'subStop', as: 'yi', key: K })
    expect([one(s).state, one(s, 'r-robust-3').state]).toEqual(['stop', 'run'])
    expect(talkOf(one(s), s.steer[K]).at(-1)!.text).toBe('停下了，等你说。')
    const n = reduce(s, { type: 'subSay', as: 'yi', key: K, text: '只去掉头尾两年！' })
    expect(one(n).state).toBe('run')
    expect(talkOf(one(n), n.steer[K]).filter((l) => l.who === 'man').map((l) => l.text)).toEqual(['先停一下。', '只去掉头尾两年！'])
    expect(n.trace.slice(-2).map((e) => e.title)).toEqual(['打断了Analyst 的子 Agent 2', '引导了Analyst 的子 Agent 2'])
  })
  it('不打断也能直接插话；和锚点对不上的也照做，附一句提醒，锚点不动', () => {
    const s = reduce(stateAt(0), { type: 'subSay', as: 'yi', key: K, text: '表头用中文' })
    expect(one(s).state).toBe('run')
    const t = reduce(reduce(stateAt(0), { type: 'subStop', as: 'yi', key: K }), { type: 'subSay', as: 'yi', key: K, text: '样本改成 2015–2022 年' })
    expect(one(t).state).toBe('run')
    expect(talkOf(one(t), t.steer[K]).some((l) => l.who === 'sub' && l.text.startsWith('收到，照做') && l.text.includes('2011–2022 制造业'))).toBe(true)
    expect(t.anchors).toEqual(stateAt(0).anchors)
  })
  it('Bot 的主人、派这趟活的人都能打断；别人不行，已经交活的不行', () => {
    const s = stateAt(0)
    for (const as of ['pi', 'jia'] as const) for (const type of ['subStop', 'subSay', 'subGo'] as const) expect(reduce(s, { type, as, key: K, text: 'x' } as Action)).toBe(s)
    expect(reduce(s, { type: 'subStop', as: 'yi', key: 'r-robust-1' })).toBe(s)
    expect(reduce(s, { type: 'subGo', as: 'yi', key: K })).toBe(s)
    // 补检验是替甲做的，统计 Bot 归乙：两个人都能停，张老师不行
    const t = stateAt(1)
    for (const as of ['jia', 'yi'] as const) expect(reduce(t, { type: 'subStop', as, key: 'r-utest-2' }).steer['r-utest-2']).toHaveLength(1)
    expect(reduce(t, { type: 'subStop', as: 'pi', key: 'r-utest-2' })).toBe(t)
  })
  it('被叫停的那组没做完，就不说“三组都跑完”；接着做以后才算，任务也才完成', () => {
    let s = reduce(stateAt(1), { type: 'subStop', as: 'yi', key: K })
    s = reduce(s, { type: 'auto', step: 'test' })
    s = reduce(s, { type: 'signoff', as: 'pi' })
    expect(runs(s).find((r) => r.id === 'r-robust')!.line).toBe('稳健性检验跑了 2 组，还有 1 组')
    expect(nodeStatus(s, s.nodes.find((n) => n.id === 'robust')!).desc).toContain('1 组被叫停')
    expect(digest(s).some((x) => x.text.includes('三组'))).toBe(false)
    expect(s.messages.find((m) => m.id === 'm2')!.task).toBe('open')
    s = reduce(s, { type: 'subGo', as: 'yi', key: K })
    expect(runs(s).find((r) => r.id === 'r-robust')!.status).toBe('ok')
    expect(s.messages.find((m) => m.id === 'm2')!.task).toBe('done')
  })
  it('补完检验、写完第二稿，稳健性检验还在跑，照样能叫停和插话；老师定稿时才交活', () => {
    const s = reduce(reduce(stateAt(1), { type: 'auto', step: 'test' }), { type: 'auto', step: 'draft' })
    expect(one(s).state).toBe('run')
    const n = reduce(reduce(s, { type: 'subStop', as: 'yi', key: K }), { type: 'subSay', as: 'yi', key: K, text: '样本改成 2015–2022 年' })
    expect(one(n).state).toBe('run')
    expect(one(reduce(n, { type: 'signoff', as: 'pi' })).state).toBe('done')
  })
  it('放过程时叫停一个：别的先交活，它交活之前整趟等着；放行后接着走完', () => {
    const r = run(1, 'r-w-v1')
    const stop = (k: string) => k === 'r-w-v1-1'
    let t = 0
    while (!held([r], t, stop) && t < 100) t++
    const at = subsOf(r, t, stop)
    expect(at.find((x) => x.key === 'r-w-v1-1')!.state).toBe('stop')
    expect(stepsAt(r, t).at(-1)).toBe('wait')
    expect(held([r], t, () => false)).toBe(false)
  })
})
