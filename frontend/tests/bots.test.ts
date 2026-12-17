import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UNKNOWN, answer, isQuestion } from '../src/domain/answer'
import { asks, sayIt } from '../src/domain/asks'
import { BOTS, BOT_IDS, CATEGORIES, FLOWS, RIGHTS, SKILLS, STOPS, botOf, setOwnBots, skillsOf, usedIn } from '../src/domain/bots'
import { SNIPPET_IDS } from '../src/domain/copy'
import { posts, threads, unreadTotal } from '../src/domain/feed'
import { mcpsOfBot } from '../src/domain/mcp'
import { crewOf, fateOf, helpersOf, planOf, runs } from '../src/domain/runs'
import { STAGES, autoStep, currentDraft, initialState, lacksOf, phaseOf, reduce, stateAt, type Action } from '../src/domain/state'
import type { AppState, OwnId, Role } from '../src/domain/types'
import { JIA_WORDS, detectSlots } from '../src/replay/fakeAi'

const ROLES: Role[] = ['pi', 'jia', 'yi']
const apply = (s: AppState, list: Action[]) => list.reduce((x, a) => { const n = reduce(x, a); expect(n, a.type).not.toBe(x); return n }, s)
const stages = STAGES.map((_, i) => i)
const settle = (s: AppState): AppState => { const step = autoStep(s); return step ? settle(reduce(s, { type: 'auto', step })) : s }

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

describe('谁都不用等谁', () => {
  it.each(stages)('第 %i 步：每个人最多一件主要的事，除了锚点提议都排在它后面，编号不重复', (i) => {
    const s = stateAt(i)
    for (const r of ROLES) {
      const list = asks(s, r)
      expect(list.filter((a) => a.main).length, r).toBeLessThanOrEqual(1)
      if (list.some((a) => a.main)) expect(list.filter((a) => !a.urgent)[0].main).toBe(true)
      expect(new Set(list.map((a) => a.id)).size).toBe(list.length)
    }
  })
  it('有了第二稿，乙和张老师同时都能说，不用排先后；乙一句不说，张老师照样定稿', () => {
    const s = stateAt(3)
    expect([asks(s, 'yi')[0].id, asks(s, 'pi')[0].id]).toEqual(['peer', 'signoff'])
    expect(phaseOf(apply(s, asks(s, 'pi')[0].options[0].run('')))).toBe('final')
  })
  it('甲说一句以后，一次都不用再点，就能到第二稿', () => {
    const s = settle(apply(initialState(), sayIt(JIA_WORDS, detectSlots(JIA_WORDS)).run('')))
    expect(currentDraft(s)!.id).toBe('v2')
    expect(asks(s, 'jia').some((a) => a.main)).toBe(false)
  })
  it('乙要求改语气、老师选 A 版并写批注，批注自动照着改，也能定稿', () => {
    let s = apply(stateAt(3), asks(stateAt(3), 'yi')[0].options[1].run(''))
    s = settle(apply(s, asks(s, 'pi')[0].options[0].run('保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来')))
    expect(currentDraft(s)!.id).toBe('v3')
    expect(phaseOf(apply(s, asks(s, 'pi')[0].options[0].run('')))).toBe('final')
  })
  it('定稿卡如实列出还没过的几条，不写“都过了”', () => {
    for (const i of [1, 3, 6]) expect(asks(stateAt(i), 'pi').find((a) => a.id === 'signoff')!.lacks).toEqual(lacksOf(stateAt(i), currentDraft(stateAt(i))!))
    expect(asks(stateAt(1), 'pi')[0].lacks).toEqual(['没过「强论断必须有检验」'])
    expect(asks(stateAt(3), 'pi')[0].lacks).toEqual(['表 3 乙还没看过'])
  })
  it('写了字又点定稿：先定这一稿，再照这句另写，写的字不会丢', () => {
    const s = apply(stateAt(3), asks(stateAt(3), 'pi')[0].options[0].run('保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来'))
    expect(s.final).toBe('v2')
    expect(currentDraft(settle(s))!.id).toBe('v3')
  })
  it.each(stages)('第 %i 步：每件事，每个选项都真的能执行', (i) => {
    const s = stateAt(i)
    for (const r of ROLES) for (const a of asks(s, r)) for (const o of a.options) if (!o.open) apply(s, o.run(o.typed ? '先改第二句' : ''))
  })
  it('只有四种事先停下来问；别的都写在“自己就能做”里', () => {
    expect(STOPS).toHaveLength(4)
    for (const b of BOT_IDS) {
      expect(RIGHTS[b].free.length && RIGHTS[b].never.length, b).toBeTruthy()
      expect([...RIGHTS[b].free, ...SKILLS.map((k) => k.desc)].join(), b).not.toMatch(/批准(才|以后)|先请.*批准/)
    }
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
  it('Verifier 的记录和真实检查结果一致', () => {
    const bad = runs(stateAt(1)).find((r) => r.id === 'r-c-v1')!
    expect(bad.status).toBe('warn')
    expect(bad.calls.filter((c) => c.bad).map((c) => c.code)).toEqual(['check_claims'])
    expect(runs(stateAt(3)).find((r) => r.id === 'r-c-v2')!.calls.some((c) => c.bad)).toBe(false)
  })
  it('Gate 送稿子时，三条红线过没过照真实结果写', () => {
    const s = stateAt(3)
    const call = runs(s).find((r) => r.id === 'r-g-v2')!.calls.find((c) => c.code === 'check_ready')!
    expect(call.got.match(/过了/g)).toHaveLength(currentDraft(s)!.checks.filter((c) => c.ok).length)
    expect(runs(stateAt(1)).some((r) => r.id === 'r-g-v1')).toBe(false)
  })
  it('没有录制的原话：Writer 说明没写出来', () => {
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
    // 派活直接派，检查只提醒：不许再写“先请谁批准”“没过就不能定稿”
    expect(soul(id)).toMatch(/直接派/)
    expect(soul(id)).not.toMatch(/先请.{1,6}批准|要乙批准|不能定稿|越不过/)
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
    const list = runs(stateAt(7))
    const of = (id: string) => list.find((r) => r.id === id)!
    expect(crewOf(of('r-w-v1'))).toBe(3)
    expect(helpersOf(of('r-w-v2'))).toEqual(['stat'])
    expect(crewOf(of('r-w-B'))).toBe(0)
    expect(crewOf(of('r-c-v1'))).toBe(0)
    expect(crewOf(of('r-g-pair'))).toBe(2)
    expect(helpersOf(of('r-g-v2'))).toEqual(['check'])
    expect(of('r-utest').calls.at(-1)!.sub).toBeUndefined()
  })
  it('稳健性检验没跑完时，分得清哪个子 Agent 还在跑', () => {
    const robust = (i: number) => runs(stateAt(i)).find((r) => r.id === 'r-robust')!.calls.map((c) => !!c.wait)
    expect(robust(0)).toEqual([false, true, true, true])
    expect(robust(7)).toEqual([false, false, false, false, false])
  })
  it('两边都看得到协作：Analyst 的表被谁用了', () => {
    const s = stateAt(3)
    expect(fateOf(s, runs(s).find((r) => r.id === 'r-utest')!)).toBe('Writer 在第二稿里用了它的数字')
    expect(fateOf(stateAt(2), runs(stateAt(2)).find((r) => r.id === 'r-utest')!)).toBeNull()
  })
  it('问它怎么分工，答的是真实记录', () => {
    expect(answer('stat', '你派了几个子 Agent', stateAt(3), 'jia')).toContain('派了 3 个子 Agent')
    expect(answer('main', '大家怎么分工？', stateAt(1), 'jia')).toContain('Verifier 没派过')
    expect(answer('gate', '你怎么分工？', stateAt(0), 'jia')).toContain('还没有干过活')
  })
})

describe('派活、卡住、验收', () => {
  it.each(stages)('第 %i 步：派出去的每一步都写明怎样算做好', (i) => {
    for (const r of runs(stateAt(i))) for (const c of r.calls) if (c.sub || c.help) expect(c.need, `${r.id} ${c.tool}`).toBeTruthy()
  })
  it('有一次问组长、有一次没做成再补救的记录', () => {
    const calls = runs(stateAt(7)).flatMap((r) => r.calls)
    expect(calls.filter((c) => c.asked)).toHaveLength(1)
    expect(calls.filter((c) => c.tries).map((c) => c.tries!.length)).toEqual([1])
  })
  it('复算的子 Agent 只交自己的结果，由组长核对', () => {
    for (const id of ['r-base', 'r-utest', 'r-robust']) {
      const { calls } = runs(stateAt(7)).find((r) => r.id === id)!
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
    expect(answer('main', '你派了几个子 Agent', stateAt(3), 'jia')).toContain('Orchestrator 没派过')
  })
})

describe('统一 Bot 模块封装', () => {
  it('setOwnBots 传入 presets 覆盖与自建模块后，botOf 和 mcpsOfBot 动态生效；清空后恢复默认', () => {
    const ownId = 'b123456' as OwnId
    try {
      setOwnBots(
        [{
          id: ownId,
          name: 'ExpHelper',
          mark: 'E',
          job: '帮我做实验统计',
          who: 'yi',
          at: '2026-12-17T00:00:00Z',
          modules: ['memory', 'stats', 'tables'],
          canWriteDraft: false,
          canSaveTable: true,
        }],
        {
          write: {
            id: 'write',
            name: 'LeadWriter',
            mark: 'L',
            job: '定制主笔',
            soul: '# LeadWriter\n定制说明书',
            modules: ['memory', 'norms', 'checks'],
            canWriteDraft: true,
            canSaveTable: true,
          },
        },
      )
      expect(botOf('write')).toMatchObject({
        name: 'LeadWriter',
        mark: 'L',
        job: '定制主笔',
        soul: '# LeadWriter\n定制说明书',
        modules: ['memory', 'norms', 'checks'],
        canWriteDraft: true,
        canSaveTable: true,
        customized: true,
      })
      expect(mcpsOfBot('write').map((m) => m.id)).toEqual(['memory', 'norms', 'checks'])
      expect(botOf(ownId)).toMatchObject({
        name: 'ExpHelper',
        mark: 'E',
        modules: ['memory', 'stats', 'tables'],
        canWriteDraft: false,
        canSaveTable: true,
      })
      expect(mcpsOfBot(ownId).map((m) => m.id)).toEqual(['memory', 'stats', 'tables'])

      setOwnBots([], {})
      expect(botOf('write')).toEqual(BOTS.write)
      expect(mcpsOfBot('write').map((m) => m.id)).toEqual(['memory', 'norms', 'notes', 'tables'])
    } finally {
      setOwnBots([], {})
    }
  })
})

describe('消息', () => {
  it('有老师的任务、同学的话、别人的 Bot 和 Verifier 的建议', () => {
    const t = threads(stateAt(3), 'yi')
    const kinds = t.flatMap((x) => x.posts.filter((p) => p.to === 'yi').map((p) => `${p.from}:${p.kind}`))
    expect(kinds).toEqual(expect.arrayContaining(['pi:task', 'jia:msg', 'write:work', 'check:suggest']))
    expect(threads(stateAt(2), 'jia').find((x) => x.key === 'stat')!.last!.text).toContain('乙还没看过')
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
  it.each(stages)('第 %i 步：带问题的消息，问题和 Orchestrator 问的是同一件', (i) => {
    const s = stateAt(i)
    for (const p of posts(s)) if (p.ask) expect(asks(s, p.to as Role).map((a) => a.id)).toContain(p.ask.id)
  })
})

describe('问 Bot', () => {
  it('只说已经发生的事', () => {
    expect(answer('stat', '拐点是多少？', stateAt(1), 'jia')).toContain('还没跑')
    // 算完大家就能看，乙没看过的照实说
    for (const r of ROLES) expect(answer('stat', '拐点是多少？', stateAt(2), r)).toMatch(/1\.11.*乙还没看过/)
    expect(answer('stat', '拐点是多少？', apply(stateAt(2), [{ type: 'looked', as: 'yi' }]), 'jia')).not.toContain('还没看过')
    expect(answer('check', '哪条红线没过？', stateAt(1), 'jia')).toContain('强论断必须有检验')
    expect(answer('main', '现在到哪一步了？', stateAt(4), 'jia')).toContain('张老师还没选')
    expect(answer('gate', '两版差在哪里？', stateAt(3), 'jia')).toBe('现在只有一版。')
  })
  it('锚点改了，只说旧结果怎么标，不说停下', () => {
    const s = apply(stateAt(3), [{ type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' }])
    const t = answer('main', '现在到哪一步了？', s, 'jia')
    expect(t).toContain('按旧锚点算的')
    expect(t).not.toContain('停下')
  })
  it('答不上来就直说', () => expect(answer('write', '帮我订机票', stateAt(3), 'jia')).toContain('还不会处理'))
})

describe('复核发现过的问题，不能再出现', () => {
  const peer = () => asks(stateAt(3), 'yi').find((a) => a.id === 'peer')!
  it('乙随手写一句“可以”，只转给甲，不会被当成反对', () => {
    const s = apply(stateAt(3), peer().options[0].run('可以，写得不错'))
    expect(s.looked).toBe(true)
    expect(s.drafts.some((d) => d.id === 'B')).toBe(false)
    expect(threads(s, 'jia').find((t) => t.key === 'yi')!.posts.some((p) => p.text === '可以，写得不错')).toBe(true)
  })
  it('乙自己写的话，不会变成另写一版的理由', () => {
    const s = apply(stateAt(3), peer().options[1].run('第二句再看看'))
    expect(s.utterances.findLast((u) => u.where === '改判规范')!.text).not.toContain('第二句再看看')
  })
  it('在消息里问 Bot，问题和回答都留在那个会话里，而且不算未读', () => {
    const before = unreadTotal(stateAt(3), 'jia')
    const s = apply(stateAt(3), [{ type: 'chat', as: 'jia', bot: 'stat', text: '拐点是多少？', reply: '1.11' }])
    expect(threads(s, 'jia').find((t) => t.key === 'stat')!.posts.slice(-2).map((p) => p.text)).toEqual(['拐点是多少？', '1.11'])
    expect(unreadTotal(s, 'jia')).toBe(before)
    expect(threads(s, 'yi').flatMap((t) => t.posts).some((p) => p.text === '拐点是多少？')).toBe(false)
  })
  it('“待处理”只标给收到的人，发出去的不算', () => {
    const s = apply(initialState(), [{ type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' }])
    expect(threads(s, 'pi').find((t) => t.key === 'yi')!.waiting).toBe(true)
    expect(threads(s, 'yi').find((t) => t.key === 'pi')!.posts.some((p) => p.from === 'yi' && p.ask)).toBe(true)
    const only = apply(initialState(), [{ type: 'assign', as: 'pi', to: 'yi', text: '补一张表' }])
    expect(threads(only, 'pi').find((t) => t.key === 'yi')!.waiting).toBe(false)
  })
  it('处理过的事不再算未读；定稿以后，派的任务跟着完成', () => {
    const s = stateAt(7)
    expect(s.messages.find((m) => m.id === 'm1')!.task).toBe('done')
    expect(threads(s, 'pi').find((t) => t.key === 'gate')!.posts.filter((p) => p.result === '已定稿')).toHaveLength(1)
  })
  it('张老师写的批注，甲在消息里也收得到，一字不改', () => {
    const s = apply(stateAt(3), [{ type: 'note', as: 'pi', text: '第二句太长了，拆开' }])
    expect(threads(s, 'jia').find((t) => t.key === 'pi')!.last!.text).toBe('第二句太长了，拆开')
    expect(phaseOf(apply(s, asks(s, 'pi').find((a) => a.id === 'signoff')!.options[0].run('')))).toBe('final')
  })
  it('甲说过的每一句都有记录，后一句不会盖掉前一句', () => {
    let s = initialState()
    for (const text of ['写得更有文采', '样本改成 2015-2022 再写']) s = reduce(s, { type: 'say', as: 'jia', text, slots: [] })
    expect(runs(s).filter((r) => r.id.startsWith('r-say-'))).toHaveLength(2)
    expect(runs(s).filter((r) => r.id.startsWith('r-rule-'))).toHaveLength(2)
  })
  it('老师对锚点做的决定留在记录里', () => {
    let s = reduce(initialState(), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[0].run(''))
    expect(s.trace.at(-1)).toMatchObject({ node: 'anchors', by: 'pi', kind: 'decide' })
  })
  it('改锚点的提议排在选版本前面', () => {
    const s = reduce(stateAt(4), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    expect(asks(s, 'pi').map((a) => a.urgent ?? false).slice(0, 2)).toEqual([true, false])
  })
})
