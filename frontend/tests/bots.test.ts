import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UNKNOWN, answer, isQuestion } from '../src/domain/answer'
import { asks, type Ask } from '../src/domain/asks'
import { BOTS, BOT_IDS, CATEGORIES, FLOWS, SKILLS, skillsOf, usedIn } from '../src/domain/bots'
import { SNIPPET_IDS } from '../src/domain/copy'
import { posts, threads, unreadTotal } from '../src/domain/feed'
import { crewOf, fateOf, helpersOf, planOf, runs } from '../src/domain/runs'
import { STAGES, currentDraft, initialState, nextStep, reduce, stateAt, type Action } from '../src/domain/state'
import type { AppState, Role } from '../src/domain/types'

const ROLES: Role[] = ['pi', 'jia', 'yi']
const apply = (s: AppState, list: Action[]) => list.reduce((x, a) => { const n = reduce(x, a); expect(n, a.type).not.toBe(x); return n }, s)
const stages = STAGES.map((_, i) => i)

describe('技能都归进流程配方', () => {
  it.each(SKILLS.map((k) => [k.name, k.id]))('%s 至少用在一条配方里，并且有 Bot 负责', (_, id) => {
    expect(usedIn(id).length).toBeGreaterThan(0)
    expect(usedIn(id).every((u) => u.step.bot)).toBe(true)
  })
  it('配方里没有写错的技能名，规范和状态机里的一致', () => {
    const ids = SKILLS.map((k) => k.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const f of FLOWS) for (const x of f.steps) for (const k of x.skills) expect(ids).toContain(k)
    for (const id of SNIPPET_IDS) expect(SKILLS.some((k) => k.snippet === id)).toBe(true)
    for (const c of CATEGORIES) expect(SKILLS.some((k) => k.cat === c.id)).toBe(true)
  })
  it.each(BOT_IDS)('%s 有 soul.md 和 workflow.md，提到的技能都是它会的', (id) => {
    const read = (f: string) => readFileSync(join(import.meta.dirname, `../src/bots/${id}/${f}`), 'utf8')
    expect(read('soul.md')).toContain(`# ${BOTS[id].name}`)
    const mine = skillsOf(id).map((k) => k.name)
    const said = [...read('workflow.md').matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1])
    expect(said.length).toBeGreaterThan(0)
    for (const n of said) expect(mine).toContain(n)
    // 会的技能也都写进了 workflow.md
    for (const n of mine) expect(said.concat(id === 'stat' ? ['三线表与显著性星号', '拐点与置信区间的报告'] : [])).toContain(n)
  })
})

describe('一次只问一件事', () => {
  it.each(stages)('第 %i 步：主线只问轮到的那个人，除了要先定的锚点都排在它后面', (i) => {
    const s = stateAt(i)
    const turn = nextStep(s)?.role
    for (const r of ROLES) {
      const list = asks(s, r)
      expect(list.filter((a) => a.main)).toHaveLength(r === turn ? 1 : 0)
      if (r === turn) expect(list.filter((a) => !a.urgent)[0].main).toBe(true)
      expect(new Set(list.map((a) => a.id)).size).toBe(list.length)
    }
  })
  const walk = (pick: (a: Ask) => number, note = '') => {
    let s = initialState()
    for (let n = 0; n < 20 && nextStep(s); n++) {
      const a = asks(s, nextStep(s)!.role)[0]
      s = apply(s, a.options[pick(a)].run(note))
    }
    return s
  }
  it('每次都选第一个，能一路走到定稿', () => expect(walk(() => 0).phase).toBe('final'))
  it('乙要求改语气、老师选 A 版并写批注，也能定稿', () => {
    const s = walk((a) => (a.id === 'peer' ? 1 : 0), '保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来')
    expect(s.phase).toBe('final')
    expect(currentDraft(s)!.id).toBe('v3')
  })
  it('先标成待检验，之后仍然能补', () => {
    let s = stateAt(1)
    s = apply(s, asks(s, 'jia')[0].options[1].run(''))
    expect(asks(s, 'jia')[0].options.map((o) => o.label)).toEqual(['批准，发给乙'])
  })
  it('附言一字不改地带给乙', () => {
    const s = apply(stateAt(1), asks(stateAt(1), 'jia')[0].options[0].run('周四前给我就行！'))
    expect(asks(s, 'yi')[0].more).toContain('周四前给我就行！')
  })
  it.each(stages)('第 %i 步：排队的每件事，每个选项都真的能执行', (i) => {
    const s = stateAt(i)
    for (const r of ROLES) for (const a of asks(s, r)) for (const o of a.options) if (!o.open) apply(s, o.run(o.needs ? '先改第二句' : ''))
  })
})

describe('过程追溯', () => {
  it.each(stages)('第 %i 步：每趟活都写明查了什么、得到什么，编号不重复', (i) => {
    const list = runs(stateAt(i))
    expect(new Set(list.map((r) => r.id)).size).toBe(list.length)
    for (const r of list) {
      expect(r.calls.length, r.id).toBeGreaterThan(0)
      expect(r.at, r.id).toMatch(/^周/)
      for (const c of r.calls) expect(c.ask && c.got && c.code, r.id).toBeTruthy()
    }
    expect([...list].sort((a, b) => a.order - b.order)).toEqual(list)
  })
  it('检查 Bot 的记录和真实检查结果一致', () => {
    const bad = runs(stateAt(1)).find((r) => r.id === 'r-c-v1')!
    expect(bad.status).toBe('warn')
    expect(bad.calls.filter((c) => c.bad).map((c) => c.code)).toEqual(['check_claims'])
    expect(runs(stateAt(5)).find((r) => r.id === 'r-c-v2')!.calls.some((c) => c.bad)).toBe(false)
  })
  it('没有录制的原话：写作 Bot 说明没写出来', () => {
    const s = reduce(initialState(), { type: 'say', as: 'jia', text: '写得更有文采', slots: [] })
    expect(runs(s).find((r) => r.id.startsWith('r-rule-'))!.calls.at(-1)).toMatchObject({ bad: true })
  })
})

describe('每个 Bot 都是小组长', () => {
  const soul = (id: string) => readFileSync(join(import.meta.dirname, `../src/bots/${id}/soul.md`), 'utf8')
  it.each(BOT_IDS)('%s 的 soul.md 写明：自己做、派子 Agent、找别的 Bot、谁来收尾', (id) => {
    const part = soul(id).split('## 我怎么带小组')[1].split('\n## ')[0]
    for (const k of ['自己做', '派子 Agent', '找别的 Bot', '排队', '卡住了', '我来收尾']) expect(part).toContain(`- **${k}**：`)
    expect(part).toContain('不用你安排')
    expect(part).toContain('不能再往下派')
    expect(part).toContain('写明怎样算做好')
    expect(part).toContain('三次还不成')
    // 让别的 Bot 开新的活，要它的主人批准
    expect(soul(id)).toMatch(/开新的活，先请(它的主人|乙)批准|跑新的检验、把结果发给别人，都要乙批准/)
    expect(skillsOf(id).map((k) => k.id)).toContain('crew')
    expect(skillsOf(id).some((k) => k.id === 'askBot' || k.id === 'dispatch')).toBe(true)
  })
  it.each(stages)('第 %i 步：每趟活都说明怎么安排，人数和调用记录一致', (i) => {
    for (const r of runs(stateAt(i))) {
      const subs = r.calls.flatMap((c) => c.sub ?? [])
      expect(r.why, r.id).toMatch(/。$/)
      expect([...new Set(subs)], r.id).toEqual(Array.from({ length: crewOf(r) }, (_, k) => k + 1))
      expect(planOf(r).includes('没派子 Agent'), r.id).toBe(!crewOf(r) && !helpersOf(r).length)
      if (crewOf(r)) expect(planOf(r), r.id).toContain(`派了 ${crewOf(r)} 个子 Agent`)
      expect(helpersOf(r), r.id).not.toContain(r.bot)
      // 子 Agent 的几步连在一起，中间不夹组长自己做的
      const at = r.calls.flatMap((c, k) => (c.sub ? [k] : []))
      if (at.length) expect(at.at(-1)! - at[0] + 1, r.id).toBe(at.length)
    }
  })
  it('大活派出去，小活自己做，需要时找别的 Bot', () => {
    const list = runs(stateAt(9))
    const of = (id: string) => list.find((r) => r.id === id)!
    expect(crewOf(of('r-w-v1'))).toBe(3)
    expect(helpersOf(of('r-w-v2'))).toEqual(['stat'])
    expect(crewOf(of('r-w-B'))).toBe(0)
    expect(crewOf(of('r-c-v1'))).toBe(0)
    expect(crewOf(of('r-g-pair'))).toBe(2)
    expect(helpersOf(of('r-g-sign'))).toEqual(['check'])
    expect(of('r-utest').calls.at(-1)!.sub).toBeUndefined()
  })
  it('进度提示里说的子 Agent 数，和做完以后的记录一致', () => {
    let seen = 0
    // “更新正文”那一步不在跳转点里，单独加上
    const states = [...stages.map(stateAt), apply(stateAt(4), [{ type: 'returnHandoff', as: 'yi' }])]
    for (const s of states) for (const r of ROLES) for (const o of asks(s, r).flatMap((a) => a.options)) {
      const n = o.job?.match(/派了 (\d) 个子 Agent/)?.[1]
      if (!n) continue
      const before = new Set(runs(s).map((x) => x.id))
      const made = runs(apply(s, o.run(''))).filter((x) => !before.has(x.id) && ['write', 'stat'].includes(x.bot))
      expect(made.map(crewOf), o.label).toEqual([Number(n)])
      seen++
    }
    expect(seen).toBeGreaterThanOrEqual(3)
  })
  it('稳健性检验没跑完时，分得清哪个子 Agent 还在跑', () => {
    const robust = (i: number) => runs(stateAt(i)).find((r) => r.id === 'r-robust')!.calls.map((c) => !!c.wait)
    expect(robust(0)).toEqual([false, true, true, true])
    expect(robust(9)).toEqual([false, false, false, false, false])
  })
  it('两边都看得到协作：统计 Bot 的表被谁用了', () => {
    const s = stateAt(5)
    expect(fateOf(s, runs(s).find((r) => r.id === 'r-utest')!)).toBe('写作 Bot 在第二稿里用了它的数字')
    expect(fateOf(stateAt(4), runs(stateAt(4)).find((r) => r.id === 'r-utest')!)).toBeNull()
  })
  it('问它怎么分工，答的是真实记录', () => {
    expect(answer('stat', '你派了几个子 Agent', stateAt(5), 'jia')).toContain('派了 3 个子 Agent')
    expect(answer('main', '大家怎么分工？', stateAt(1), 'jia')).toContain('检查 Bot 没派过')
    expect(answer('gate', '你怎么分工？', stateAt(0), 'jia')).toContain('还没有干过活')
  })
})

describe('派活、卡住、验收', () => {
  it.each(stages)('第 %i 步：派出去的每一步都写明怎样算做好', (i) => {
    for (const r of runs(stateAt(i))) for (const c of r.calls) if (c.sub || c.help) expect(c.need, `${r.id} ${c.tool}`).toBeTruthy()
  })
  it('有一次问组长、有一次没做成再补救的记录', () => {
    const calls = runs(stateAt(9)).flatMap((r) => r.calls)
    expect(calls.filter((c) => c.asked)).toHaveLength(1)
    expect(calls.filter((c) => c.tries).map((c) => c.tries!.length)).toEqual([1])
  })
  it('复算的子 Agent 只交自己的结果，由组长核对', () => {
    for (const id of ['r-base', 'r-utest', 'r-robust']) {
      const { calls } = runs(stateAt(9)).find((r) => r.id === id)!
      const at = calls.findIndex((c) => c.code === 'recompute')
      expect(calls[at].got, id).not.toContain('一致')
      expect(calls[at + 1], id).toMatchObject({ code: 'compare_results' })
      expect(calls[at + 1].sub, id).toBeUndefined()
    }
  })
  it('写作要求里的“分工”“几个子样本”，不当成在问 Bot', () => {
    for (const t of ['结论写得鲜明，再分几个子样本讨论', '从专业化分工的角度来写', '按课题小组的口径写', '你写写行业分工']) {
      expect(isQuestion(t), t).toBe(false)
      expect(answer('main', t, initialState(), 'jia').startsWith(UNKNOWN), t).toBe(true)
    }
    expect(answer('main', '你派了几个子 Agent', stateAt(5), 'jia')).toContain('总管没派过')
  })
})

describe('消息', () => {
  it('有老师的任务、同学的话、别人的 Bot 和检查 Bot 的建议', () => {
    const t = threads(stateAt(5), 'yi')
    const kinds = t.flatMap((x) => x.posts.filter((p) => p.to === 'yi').map((p) => `${p.from}:${p.kind}`))
    expect(kinds).toEqual(expect.arrayContaining(['pi:task', 'jia:msg', 'write:work', 'check:suggest']))
    expect(threads(stateAt(4), 'jia').map((x) => x.key)).toContain('stat')
  })
  it('发消息、派任务，对方都能收到；只有老师能派任务', () => {
    let s = apply(initialState(), [{ type: 'message', as: 'jia', to: 'yi', text: '明天几点碰？' }, { type: 'assign', as: 'pi', to: 'yi', text: '补一张描述统计表' }])
    expect(threads(s, 'yi').find((t) => t.key === 'jia')!.last!.text).toBe('明天几点碰？')
    const task = threads(s, 'yi').find((t) => t.key === 'pi')!.last!
    expect(task).toMatchObject({ kind: 'task', task: 'open' })
    expect(reduce(s, { type: 'finishTask', as: 'jia', id: task.id })).toBe(s)
    s = apply(s, [{ type: 'finishTask', as: 'yi', id: task.id }])
    expect(threads(s, 'pi').find((t) => t.key === 'yi')!.last).toMatchObject({ task: 'done' })
    expect(reduce(s, { type: 'assign', as: 'jia', to: 'yi', text: 'x' })).toBe(s)
  })
  it('看过就不算未读，新消息再算', () => {
    let s = initialState()
    const n = unreadTotal(s, 'jia')
    const t = threads(s, 'jia').find((x) => x.key === 'pi')!
    s = apply(s, [{ type: 'see', as: 'jia', thread: 'pi', upto: t.last!.order }])
    expect(unreadTotal(s, 'jia')).toBe(n - t.unread)
    s = apply(s, [{ type: 'message', as: 'pi', to: 'jia', text: '写得怎么样了？' }])
    expect(unreadTotal(s, 'jia')).toBe(n - t.unread + 1)
  })
  it.each(stages)('第 %i 步：带问题的消息，问题和总管问的是同一件', (i) => {
    const s = stateAt(i)
    for (const p of posts(s)) if (p.ask) expect(asks(s, p.to as Role).map((a) => a.id)).toContain(p.ask.id)
  })
})

describe('问 Bot', () => {
  it('只说已经发生的事', () => {
    expect(answer('stat', '拐点是多少？', stateAt(1), 'jia')).toContain('还没跑')
    // 乙还没批准回传，甲问不到；乙自己问得到。回传以后甲也问得到
    expect(answer('stat', '拐点是多少？', stateAt(4), 'jia')).not.toContain('1.11')
    expect(answer('main', '拐点是多少？', stateAt(4), 'jia')).not.toContain('1.11')
    expect(answer('stat', '拐点是多少？', stateAt(4), 'yi')).toContain('1.11')
    expect(answer('stat', '拐点是多少？', stateAt(5), 'jia')).toContain('1.11')
    expect(answer('check', '哪条红线没过？', stateAt(1), 'jia')).toContain('强论断必须有检验')
    expect(answer('main', '现在到哪一步了？', stateAt(6), 'jia')).toContain('张老师')
    expect(answer('gate', '两版差在哪里？', stateAt(5), 'jia')).toBe('现在只有一版。')
  })
  it('答不上来就直说', () => expect(answer('write', '帮我订机票', stateAt(3), 'jia')).toContain('还不会处理'))
})

describe('复核发现过的问题，不能再出现', () => {
  const peer = () => asks(stateAt(5), 'yi').find((a) => a.id === 'peer')!
  it('乙随手写一句“可以”，只转给甲，不会被当成反对', () => {
    const s = apply(stateAt(5), peer().options[0].run('可以，写得不错'))
    expect(s.phase).toBe('signoff')
    expect(s.drafts.some((d) => d.id === 'B')).toBe(false)
    expect(threads(s, 'jia').find((t) => t.key === 'yi')!.posts.some((p) => p.text === '可以，写得不错')).toBe(true)
  })
  it('乙自己写的话，不会变成另写一版的理由', () => {
    const s = apply(stateAt(5), peer().options[1].run('第二句再看看'))
    expect(s.utterances.findLast((u) => u.where === '改判规范')!.text).not.toContain('第二句再看看')
  })
  it('在消息里问 Bot，问题和回答都留在那个会话里，而且不算未读', () => {
    const before = unreadTotal(stateAt(5), 'jia')
    const s = apply(stateAt(5), [{ type: 'chat', as: 'jia', bot: 'stat', text: '拐点是多少？', reply: '1.11' }])
    expect(threads(s, 'jia').find((t) => t.key === 'stat')!.posts.slice(-2).map((p) => p.text)).toEqual(['拐点是多少？', '1.11'])
    expect(unreadTotal(s, 'jia')).toBe(before)
    expect(threads(s, 'yi').flatMap((t) => t.posts).some((p) => p.text === '拐点是多少？')).toBe(false)
  })
  it('“待处理”只标给收到的人，发出去的不算', () => {
    const s = stateAt(3)
    expect(threads(s, 'yi').find((t) => t.key === 'jia')!.waiting).toBe(true)
    expect(threads(s, 'jia').find((t) => t.key === 'yi')!.posts.some((p) => p.from === 'jia' && p.ask)).toBe(true)
    const only = apply(initialState(), [{ type: 'assign', as: 'pi', to: 'yi', text: '补一张表' }])
    expect(threads(only, 'pi').find((t) => t.key === 'yi')!.waiting).toBe(false)
  })
  it('处理过的事不再算未读；全部做完后，谁都没有未读的任务', () => {
    const s = stateAt(9)
    for (const r of ROLES) for (const t of threads(s, r)) for (const p of t.posts) if (p.to === r && p.task && p.id === 'm1') expect(p.task).toBe('done')
    // 只剩把关 Bot 想记的那一条；回了就没有了
    expect(threads(s, 'pi').find((t) => t.key === 'gate')!.unread).toBe(1)
    const done = reduce(s, { type: 'memoAnswer', as: 'pi', id: 'mem-ci', keep: true, text: '' })
    expect(threads(done, 'pi').find((t) => t.key === 'gate')!.unread).toBe(0)
  })
  it('老师可以先不定稿，意见会发给甲，之后还能定稿', () => {
    const q = asks(stateAt(8), 'pi').find((a) => a.id === 'signoff')!
    const no = q.options.find((o) => o.needs)!
    expect(reduce(stateAt(8), no.run('')[0]).held).toBe(false)
    let s = apply(stateAt(8), no.run('第二句太长了，拆开'))
    expect(s.phase).toBe('signoff')
    expect(threads(s, 'jia').find((t) => t.key === 'pi')!.last).toMatchObject({ text: '第二句太长了，拆开', task: 'open' })
    s = apply(s, asks(s, 'pi').find((a) => a.id === 'signoff')!.options[0].run(''))
    expect(s.phase).toBe('final')
    expect(s.messages.filter((m) => m.task === 'open' && m.nodeId === 'interpret')).toEqual([])
  })
  it('甲说过的每一句都有记录，后一句不会盖掉前一句', () => {
    let s = initialState()
    for (const text of ['写得更有文采', '样本改成 2015-2022 再写']) s = reduce(s, { type: 'say', as: 'jia', text, slots: [] })
    expect(runs(s).filter((r) => r.id.startsWith('r-say-'))).toHaveLength(2)
    expect(runs(s).filter((r) => r.id.startsWith('r-rule-'))).toHaveLength(1)
  })
  it('老师对锚点做的决定留在记录里', () => {
    let s = reduce(initialState(), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[0].run(''))
    expect(s.trace.at(-1)).toMatchObject({ node: 'anchors', by: 'pi', kind: 'decide' })
  })
  it('改锚点的提议排在选版本前面', () => {
    const s = reduce(stateAt(6), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    expect(asks(s, 'pi').map((a) => a.urgent ?? false).slice(0, 2)).toEqual([true, false])
  })
})
