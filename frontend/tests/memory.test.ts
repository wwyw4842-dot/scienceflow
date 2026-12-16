import { describe, expect, it } from 'vitest'
import { answer } from '../src/domain/answer'
import { asks } from '../src/domain/asks'
import { BOT_IDS, GRANTS, RIGHTS } from '../src/domain/bots'
import { posts, threads } from '../src/domain/feed'
import { allMemos, mayDrop, maySee, memosOf, proposals, toRemember, whyNot } from '../src/domain/memory'
import { plan } from '../src/domain/plan'
import { letters, queueOf } from '../src/domain/team'
import { STAGES, initialState, nextStep, reduce, stateAt, type Action } from '../src/domain/state'
import { runs, runsFor } from '../src/domain/runs'
import { num } from '../src/domain/stats'
import type { AppState, Role } from '../src/domain/types'

const ROLES: Role[] = ['pi', 'jia', 'yi']
const stages = STAGES.map((_, i) => i)
const apply = (s: AppState, ...list: Action[]) => list.reduce((x, a) => { const n = reduce(x, a); expect(n, a.type).not.toBe(x); return n }, s)
const texts = (s: AppState, bot: Parameters<typeof memosOf>[1]) => memosOf(s, bot).map((m) => m.text)

describe('记忆怎么更新', () => {
  it.each(stages)('第 %i 步：每条都写明谁、什么时候、从哪来，编号不重复，新的在上面', (i) => {
    const list = allMemos(stateAt(i))
    expect(new Set(list.map((m) => m.id)).size).toBe(list.length)
    for (const m of list) {
      expect(m.text && m.by && m.at && m.from, m.id).toBeTruthy()
      expect(m.at, m.text).toMatch(/^(周|12 月)/)
      expect(m.order, m.id).not.toBeNaN()
    }
    expect([...list].sort((a, b) => b.order - a.order)).toEqual(list)
  })
  it('新增：原话一字不改，所有 Bot 都记得', () => {
    for (const b of BOT_IDS) expect(texts(stateAt(1), b).some((t) => t.startsWith('“'))).toBe(true)
  })
  it('替换：甲换了说法，用新的一句，旧的停用但留着', () => {
    let s = initialState()
    for (const text of ['写得更有文采', '写得更短一点']) s = apply(s, { type: 'say', as: 'jia', text, slots: [] })
    expect(texts(s, 'write')).toContain('“写得更短一点”')
    expect(texts(s, 'write')).not.toContain('“写得更有文采”')
    expect(allMemos(s).find((m) => m.text === '“写得更有文采”')!.off).toMatchObject({ why: '换了说法，用新的一句' })
  })
  it('合并：定稿后，“选了哪版”和“定稿了”合成一条', () => {
    expect(texts(stateAt(8), 'gate')).toContain('「结果解读」采用 A 版')
    expect(texts(stateAt(9), 'gate').filter((t) => t.startsWith('「结果解读」') && !t.includes('红线'))).toEqual(['「结果解读」已定稿，用的是 A 版'])
  })
  it('不记：闲聊和提问不会变成记忆', () => {
    const s = apply(stateAt(5), { type: 'chat', as: 'jia', bot: 'write', text: '用了哪些规范？', reply: 'x' }, { type: 'message', as: 'jia', to: 'yi', text: '明天几点碰？' })
    expect(allMemos(s).length).toBe(allMemos(stateAt(5)).length)
  })
  it('不抄统计结果的数字，只记在哪张表', () => {
    const all = allMemos(stateAt(9)).filter((m) => m.from === '结果').map((m) => m.text).join()
    for (const r of ['t2.b', 't3.turning', 't3.p', 't3.ciLow'] as const) expect(all).not.toContain(num(r))
  })
  it('记忆之间不打架：检验做完以后，没有哪条还说“没补”', () => {
    for (const i of [4, 5, 9]) for (const b of BOT_IDS) expect(texts(stateAt(i), b).join(), `${i} ${b}`).not.toContain('还没补')
  })
  it('张老师不定稿时写的意见，也记成原话', () => {
    expect(texts(apply(stateAt(8), { type: 'hold', as: 'pi', note: '开头再直接一点' }), 'write')).toContain('“开头再直接一点”')
  })
  it('停用：锚点改了，旧结果先不用；改回来又能用', () => {
    let s = reduce(stateAt(5), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[1].run('')[0])
    expect(texts(s, 'stat').some((t) => t.includes('表 3'))).toBe(false)
    expect(texts(s, 'main')).toContain('主样本：2015–2022 制造业')
    const gone = allMemos(s).filter((m) => m.text.startsWith('主样本：') && m.off)
    // 旧的一条写的是当初定下的日子，不是提议改的日子
    expect(gone.map((m) => m.at)).toEqual(['12 月 9 日'])
    // 旧记录里读的还是当时的锚点
    const read = runs(s).find((x) => x.id === 'r-w-v1')!.calls.find((c) => c.code === 'read_memory')!
    expect(read.items!.find((x) => x.k === '主样本')!.v).toBe('2011–2022 制造业')
    s = apply(s, { type: 'restoreAnchors', as: 'pi' })
    expect(texts(s, 'stat').some((t) => t.includes('表 3'))).toBe(true)
    expect(allMemos(s).filter((m) => m.text.startsWith('主样本：')).map((m) => !!m.off).sort()).toEqual([false, true])
  })
})

describe('人来改记忆', () => {
  const add = (s: AppState, as: Role = 'jia') => apply(s, { type: 'memoAdd', as, bot: 'write', text: '表格都放到附录' })
  it('加、改、忘掉、恢复，都留着旧的', () => {
    let s = add(initialState())
    const id = s.memos[0].id
    s = apply(s, { type: 'memoEdit', as: 'jia', id, text: '大表放到附录' })
    expect(texts(s, 'write')).toContain('大表放到附录')
    expect(texts(s, 'write')).not.toContain('表格都放到附录')
    const now = s.memos[1].id
    s = apply(s, { type: 'memoDrop', as: 'jia', id: now })
    expect(texts(s, 'write')).not.toContain('大表放到附录')
    s = apply(s, { type: 'memoRestore', as: 'jia', id: now })
    expect(texts(s, 'write')).toContain('大表放到附录')
    // 改过的旧条目不能恢复，免得两条打架
    expect(reduce(s, { type: 'memoRestore', as: 'jia', id })).toBe(s)
  })
  it('同一个人把同一句话说两遍，只留新的一条；“记住：”这几个字不存', () => {
    const s = apply(stateAt(8), { type: 'hold', as: 'pi', note: '保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来' })
    expect(texts(s, 'write').filter((x) => x.includes('保留鲜明'))).toHaveLength(1)
    expect(texts(apply(initialState(), { type: 'memoAdd', as: 'jia', bot: 'write', text: '记住：图放正文' }), 'write')).toContain('图放正文')
  })
  it('一样的不重复记；只影响教的那个 Bot', () => {
    const s = add(initialState())
    expect(reduce(s, { type: 'memoAdd', as: 'jia', bot: 'write', text: ' 表格都放到附录。' })).toBe(s)
    expect(texts(s, 'stat')).not.toContain('表格都放到附录')
  })
  it('只有主人能教，张老师也不行；别人的不能加、不能忘', () => {
    const s0 = initialState()
    expect(reduce(s0, { type: 'memoAdd', as: 'yi', bot: 'write', text: 'x' })).toBe(s0)
    const s = add(s0)
    expect(reduce(s, { type: 'memoDrop', as: 'yi', id: s.memos[0].id })).toBe(s)
    expect(reduce(s, { type: 'memoDrop', as: 'pi', id: s.memos[0].id })).toBe(s)
    expect(reduce(s0, { type: 'memoAdd', as: 'pi', bot: 'write', text: 'x' })).toBe(s0)
    expect(reduce(s0, { type: 'memoAdd', as: 'yi', bot: 'main', text: 'x' })).not.toBe(s0)
  })
  it('自动记的都带锁，谁都不能手动改', () => {
    for (const i of [1, 6, 9]) for (const b of BOT_IDS) for (const m of memosOf(stateAt(i), b)) {
      expect(m.lock, m.text).toBeTruthy()
      for (const r of ROLES) expect(mayDrop(r, m), m.text).toBe(false)
    }
  })
  it('原话和批注只管这一段：定稿后停用，原话记录还在', () => {
    expect(texts(stateAt(8), 'write').filter((x) => x.startsWith('“'))).toHaveLength(3)
    expect(texts(stateAt(9), 'write').filter((x) => x.startsWith('“'))).toEqual([])
    expect(stateAt(9).utterances.some((u) => u.by === 'jia')).toBe(true)
  })
  it('改成或恢复成已有的一条，不会出现两条一样的', () => {
    let s = apply(add(initialState()), { type: 'memoAdd', as: 'jia', bot: 'write', text: '图放正文' })
    expect(reduce(s, { type: 'memoEdit', as: 'jia', id: s.memos[1].id, text: '表格都放到附录' })).toBe(s)
    const first = s.memos[0].id
    s = add(apply(s, { type: 'memoDrop', as: 'jia', id: first }))
    expect(reduce(s, { type: 'memoRestore', as: 'jia', id: first })).toBe(s)
  })
  it('只差顿号也算改过', () => {
    const s = apply(initialState(), { type: 'memoAdd', as: 'yi', bot: 'stat', text: '稳健性只放第 12 组' })
    expect(texts(apply(s, { type: 'memoEdit', as: 'yi', id: s.memos[0].id, text: '稳健性只放第 1、2 组' }), 'stat')).toContain('稳健性只放第 1、2 组')
  })
  it('没有主人的 Bot：谁都能加，只有加的人和张老师能改；张老师让忘掉的，只有张老师能恢复', () => {
    const s = apply(initialState(), { type: 'memoAdd', as: 'pi', bot: 'main', text: '每周五把进度发给我' })
    const id = s.memos[0].id
    expect(reduce(s, { type: 'memoEdit', as: 'yi', id, text: '不用每周发' })).toBe(s)
    expect(reduce(s, { type: 'memoDrop', as: 'jia', id })).toBe(s)
    const w = apply(initialState(), { type: 'memoAdd', as: 'jia', bot: 'main', text: '周会改到周五' })
    const d = apply(w, { type: 'memoDrop', as: 'pi', id: w.memos[0].id })
    expect(reduce(d, { type: 'memoRestore', as: 'jia', id: w.memos[0].id })).toBe(d)
    expect(reduce(d, { type: 'memoRestore', as: 'pi', id: w.memos[0].id })).not.toBe(d)
  })
  it('和锚点对不上的不记，并说明原因', () => {
    const s = initialState()
    expect(reduce(s, { type: 'memoAdd', as: 'jia', bot: 'write', text: '样本用 2015–2022 年' })).toBe(s)
    expect(answer('write', '记住：样本用 2015–2022 年', s, 'jia')).toContain('锚点只有张老师能改')
  })
  it('每次改动都在过程追溯里留一行，写明谁做的', () => {
    let s = add(initialState())
    s = apply(s, { type: 'memoDrop', as: 'jia', id: s.memos[0].id }, { type: 'memoRestore', as: 'jia', id: s.memos[0].id })
    expect(s.trace.slice(-3).map((e) => `${e.by} ${e.title}`)).toEqual(['jia 让写作 Bot 记住一条', 'jia 让写作 Bot 忘掉一条', 'jia 恢复了写作 Bot 的一条记忆'])
  })
  it('聊天里说“记住”，就加一条；别人的 Bot 会说明为什么不行', () => {
    expect(toRemember('记住：表格都放到附录')).toBe('表格都放到附录')
    for (const t of ['请帮我记住：表格都放到附录', '请你记住，表格都放到附录', '麻烦记住 表格都放到附录', '记住表格都放到附录']) expect(toRemember(t), t).toBe('表格都放到附录')
    for (const t of ['记住了吗', '记住哪些事了？', '你记住哪些事', '记住了', '记住几条了', '记住多少条了', '记住的有哪些']) expect(toRemember(t), t).toBe(null)
    // 只说了“记住：”，先问要记什么，不存空的
    const empty = reduce(initialState(), { type: 'chat', as: 'jia', bot: 'write', text: '记住：', reply: answer('write', '记住：', initialState(), 'jia') })
    expect(empty.memos).toEqual([])
    expect(empty.messages.at(-1)!.text).toContain('要记住什么')
    const say = (as: Role): Action => ({ type: 'chat', as, bot: 'write', text: '记住：表格都放到附录', reply: answer('write', '记住：表格都放到附录', initialState(), as) })
    const s = apply(initialState(), say('jia'))
    expect(texts(s, 'write')).toContain('表格都放到附录')
    expect(s.messages.at(-1)!.text).toContain('记住了')
    const no = apply(initialState(), say('yi'))
    expect(no.memos).toEqual([])
    expect(no.messages.at(-1)!.text).toContain('我归甲管')
    expect(answer('write', '记住：表格都放到附录', s, 'jia')).toBe('这一条已经记着了。')
  })
})

describe('Bot 自己总结的，要批准才记', () => {
  it('三个 Bot 各想记一条，问的是各自的主人', () => {
    expect(proposals(stateAt(9)).map((p) => [p.id, p.to])).toEqual(expect.arrayContaining([['mem-zero', 'yi'], ['mem-tone', 'jia'], ['mem-ci', 'pi']]))
    expect(proposals(stateAt(3))).toEqual([])
  })
  it('没批准之前不算数；批准才记，可以改了再记；不批准就不记，也不再问', () => {
    const s = stateAt(9)
    expect(texts(s, 'write')).not.toContain('写结果解读时，结论要鲜明')
    const q = asks(s, 'jia').find((a) => a.id === 'mem-tone')!
    expect(texts(apply(s, ...q.options[0].run('')), 'write')).toContain('写结果解读时，结论要鲜明')
    expect(texts(apply(s, ...q.options[0].run('结论要鲜明，但要写区间')), 'write')).toContain('结论要鲜明，但要写区间')
    // 改了再记，消息里也写改过的那句
    expect(posts(apply(s, ...q.options[0].run('结论要鲜明，但要写区间'))).find((p) => p.id === 'mem-tone')!.result).toContain('结论要鲜明，但要写区间')
    const no = apply(s, ...q.options[1].run(''))
    expect(no.memos).toEqual([])
    expect(asks(no, 'jia').some((a) => a.id === 'mem-tone')).toBe(false)
    expect(reduce(no, q.options[0].run('')[0])).toBe(no)
  })
  it('把关 Bot 从批注里总结的，记给照着做的写作 Bot', () => {
    const s = apply(stateAt(9), ...asks(stateAt(9), 'pi').find((a) => a.id === 'mem-ci')!.options[0].run(''))
    expect(texts(s, 'write')).toContain('报告拐点时，同时写出 95% 区间')
    expect(texts(s, 'gate')).not.toContain('报告拐点时，同时写出 95% 区间')
  })
  it('别人不能替主人批准；消息里也能直接批', () => {
    const s = stateAt(9)
    expect(reduce(s, { type: 'memoAnswer', as: 'yi', id: 'mem-tone', keep: true, text: '' })).toBe(s)
    expect(threads(s, 'jia').find((t) => t.key === 'write')!.waiting).toBe(true)
  })
})

describe('教过什么，别人试不出来', () => {
  const SAME = '报告拐点时，同时写出 95% 区间'
  it('甲私下教过同一句，张老师批准的那条照样单独记下，甲忘掉自己的也不影响', () => {
    let s = apply(stateAt(9), { type: 'memoAdd', as: 'jia', bot: 'write', text: SAME }, { type: 'memoAnswer', as: 'pi', id: 'mem-ci', keep: true, text: '' })
    expect(allMemos(s).filter((m) => m.text === SAME && maySee('pi', m)).map((m) => m.by)).toEqual(['pi'])
    s = apply(s, { type: 'memoDrop', as: 'jia', id: s.memos[0].id })
    expect(texts(s, 'write')).toContain(SAME)
  })
  it('张老师改自己那条时，不会被告诉“已经记着了”', () => {
    const s = apply(stateAt(9), { type: 'memoAdd', as: 'jia', bot: 'write', text: '张老师不喜欢长句' }, { type: 'memoAnswer', as: 'pi', id: 'mem-ci', keep: true, text: '' })
    expect(whyNot(s, null, 'write', '张老师不喜欢长句', 'pi')).toBeNull()
    expect(whyNot(s, null, 'write', '张老师不喜欢长句', 'jia')).toContain('已经记着')
  })
  it('记给总管的，回答里就写明大家都看得到；记给自己 Bot 的，写明只有自己', () => {
    expect(answer('main', '记住：周会改到周五', initialState(), 'jia')).toContain('大家都看得到')
    expect(answer('write', '记住：周会改到周五', initialState(), 'jia')).toContain('只有你看得到')
  })
})

describe('批准卡片和长期许可', () => {
  it.each(stages)('第 %i 步：每张批准卡片都写明做什么、影响什么、能不能撤回，而且能拒绝或另选', (i) => {
    const s = stateAt(i)
    for (const r of ROLES) for (const a of asks(s, r)) {
      if (!a.permit) continue
      expect(a.permit.does && a.permit.affects && a.permit.undo, a.id).toBeTruthy()
      expect(a.options.some((o) => o.label.startsWith('批准')), a.id).toBe(true)
      if (a.id !== 'return-test') expect(a.options.length, a.id).toBeGreaterThan(1)
    }
  })
  it('发给别人、跑新检验、定稿，都要先批准', () => {
    const card = (i: number, r: Role) => asks(stateAt(i), r).find((a) => a.main)!.permit?.bot
    expect([card(1, 'jia'), card(3, 'yi'), card(4, 'yi'), card(8, 'pi')]).toEqual(['main', 'stat', 'stat', 'gate'])
    for (const b of BOT_IDS) expect(RIGHTS[b].free.length && RIGHTS[b].never.length).toBeTruthy()
  })
  it('批准过的事，都记下是谁批的', () => {
    const done = stateAt(5).trace.filter((e) => e.kind === 'decide' && e.title.startsWith('批准')).map((e) => `${e.by} ${e.title}`)
    expect(done).toEqual(['jia 批准把交接单发给乙', 'yi 批准运行倒 U 型检验', 'yi 批准把检验结果回传给甲'])
  })
  it('选了长期许可：跑完不再问，直接回传；能收回，别人不能收', () => {
    const q = asks(stateAt(3), 'yi').find((a) => a.id === 'run-test')!
    const s = apply(stateAt(3), ...q.options[1].run(''))
    // 同一下点的，时间一样
    expect(s.grants['stat-return']!.at).toBe('周三 16:40')
    // 已经给过许可：不再出现那个选项，批准运行就会直接回传
    const again = asks(apply(stateAt(3), { type: 'grant', as: 'yi', id: 'stat-return' }), 'yi').find((a) => a.id === 'run-test')!
    expect(again.options.some((o) => o.label.includes('以后'))).toBe(false)
    expect(again.options[0].run('').at(-1)).toMatchObject({ type: 'returnHandoff' })
    expect(nextStep(s)).toMatchObject({ role: 'jia', text: '用检验结果更新正文' })
    expect(s.grants['stat-return']).toMatchObject({ by: GRANTS['stat-return'].by })
    expect(s.trace.some((e) => e.title.startsWith('给过长期许可'))).toBe(true)
    expect(reduce(s, { type: 'revoke', as: 'jia', id: 'stat-return' })).toBe(s)
    expect(apply(s, { type: 'revoke', as: 'yi', id: 'stat-return' }).grants).toEqual({})
    expect(reduce(stateAt(3), { type: 'grant', as: 'jia', id: 'stat-return' })).toEqual(stateAt(3))
  })
  it('乙没批准回传前，甲看不到结果，也不能先拿去用', () => {
    const s = stateAt(4)
    const u = (r: Role) => JSON.stringify(runsFor(s, r).find((x) => x.id === 'r-utest'))
    expect(u('jia')).not.toContain(num('t3.turning'))
    expect(u('jia')).toContain('等乙批准回传')
    for (const r of ['yi', 'pi'] as Role[]) expect(u(r)).toContain(num('t3.turning'))
    expect(reduce(s, { type: 'rewrite', as: 'jia' })).toBe(s)
    expect(JSON.stringify(letters(s, 'jia'))).not.toContain('支持倒 U 型')
  })
  it('乙没批准回传前，甲怎么问都问不到结果', () => {
    for (const b of BOT_IDS) for (const q of ['这周有什么变化？', '本周检验怎么样？', '检验有什么变化', '拐点是多少？', '现在到哪一步了？', '你手上有什么活？', '你派了几个子 Agent']) {
      const a = answer(b, q, stateAt(4), 'jia')
      for (const w of [num('t3.turning'), num('t3.p'), '结果支持', '支持倒 U 型']) expect(a, `${b} ${q}`).not.toContain(w)
    }
    expect(answer('main', '这周有什么变化？', stateAt(4), 'pi')).toContain(num('t3.turning'))
  })
  it('乙不批准：原因发给甲，活停在那里，之后还能批准', () => {
    const s0 = stateAt(3)
    const no = asks(s0, 'yi').find((a) => a.id === 'run-test')!.options.find((o) => o.label.startsWith('不批准'))!
    expect(reduce(s0, no.run(' ')[0])).toBe(s0)
    const s = apply(s0, ...no.run('数据还在核对，明天再跑'))
    expect(s.utest).toBe('none')
    expect(threads(s, 'jia').find((t) => t.key === 'yi')!.last!.text).toBe('数据还在核对，明天再跑')
    const again = asks(s, 'yi').find((a) => a.id === 'run-test')!
    expect(again.options.some((o) => o.label.startsWith('不批准'))).toBe(false)
    expect(apply(s, ...again.options[0].run('')).utest).toBe('done')
  })
  it('只是告诉一声的消息，不带按钮，看过就不算未读', () => {
    const s = stateAt(1)
    const p = posts(s).find((x) => x.id === 'nt-gave')!
    expect(p.ask).toBeUndefined()
    const t = threads(s, 'yi').find((x) => x.key === 'write')!
    expect([t.unread, t.waiting]).toEqual([1, false])
    expect(threads(apply(s, { type: 'see', as: 'yi', thread: 'write', upto: t.last!.order }), 'yi').find((x) => x.key === 'write')!.unread).toBe(0)
  })
})

describe('总管的计划', () => {
  it.each(stages)('第 %i 步：最多一件在做，做完的在前面，等的都写明等什么', (i) => {
    const list = plan(stateAt(i))
    expect(list.filter((x) => x.state === 'now')).toHaveLength(i === 9 ? 0 : 1)
    const at = list.findIndex((x) => x.state === 'now')
    if (at > 0) expect(list.slice(0, at).every((x) => x.state === 'done' || x.state === 'skip')).toBe(true)
    for (const x of list) expect(x.note, x.what).toBeTruthy()
  })
  it('正在做的那件，和总管说的“轮到谁”对得上', () => {
    expect(plan(stateAt(1)).find((x) => x.state === 'now')!.note).toBe('等甲批准，发给乙')
    expect(plan(stateAt(3)).find((x) => x.state === 'now')!.note).toBe('等乙批准')
    expect(plan(stateAt(4)).find((x) => x.state === 'now')!.note).toBe('等乙批准回传')
    expect(plan(stateAt(6)).find((x) => x.state === 'now')!.who).toBe('pi')
  })
  it('意见一致就跳过选版本和改批注', () => {
    const s = apply(stateAt(5), { type: 'approveDraft', as: 'yi' })
    expect(plan(s).filter((x) => x.state === 'skip').map((x) => x.what)).toEqual(['在两版里选一版', '按批注改'])
  })
  it('锚点改了，计划停下', () => {
    let s = reduce(stateAt(6), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[1].run('')[0])
    expect(plan(s).some((x) => x.state === 'now')).toBe(false)
  })
})

describe('小组之间的消息和排队', () => {
  it.each(stages)('第 %i 步：每个小组最多一趟在做，排着的都写明等什么', (i) => {
    const s = stateAt(i)
    for (const b of BOT_IDS) {
      const q = queueOf(s, b)
      expect(q.filter((x) => x.state === 'doing').length, b).toBeLessThanOrEqual(1)
      for (const x of q) expect(x.note, x.what).toBeTruthy()
      expect(new Set(q.map((x) => x.what)).size).toBe(q.length)
    }
    for (const l of letters(s, 'pi')) expect(l.from !== l.to && l.at && l.order, l.id).toBeTruthy()
    expect(new Set(letters(s, 'pi').map((l) => l.id)).size).toBe(letters(s, 'pi').length)
  })
  it('正忙时来了新活就排队；要批准的先放着，不挡手上的', () => {
    expect(queueOf(stateAt(3), 'stat').map((x) => [x.what, x.state])).toEqual([['稳健性检验', 'doing'], ['倒 U 型检验', 'hold']])
    const s = apply(stateAt(3), { type: 'declineRun', as: 'yi', note: '明天再跑' })
    expect(queueOf(s, 'stat')[0].state).toBe('doing')
    expect(queueOf(s, 'stat')[1].note).toContain('先放着')
    expect(queueOf(stateAt(9), 'stat')).toEqual([])
  })
  it('派活、问一句、告诉一声都有；派活和问一句有回音，告诉一声不用回', () => {
    const list = letters(stateAt(9), 'pi')
    expect(new Set(list.map((l) => l.kind))).toEqual(new Set(['job', 'ask', 'tell']))
    for (const l of list) expect(!!l.reply, l.id).toBe(l.kind !== 'tell')
    expect(list.filter((l) => l.kind === 'ask').map((l) => `${l.from}→${l.to}`).sort()).toEqual(['gate→check', 'write→stat'])
  })
  it('锚点改了：排着的全部停下，并告诉用到它的小组', () => {
    let s = reduce(stateAt(1), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[1].run('')[0])
    for (const b of ['stat', 'write', 'check'] as const) for (const x of queueOf(s, b)) expect(x.note).toContain('先停下')
    expect(letters(s, 'jia').filter((l) => l.text.includes('先停下')).map((l) => l.to).sort()).toEqual(['stat', 'write'])
  })
  it('问 Bot 手上有什么活，答的就是排队的内容', () => {
    expect(answer('stat', '你手上有什么活？', stateAt(3), 'yi')).toContain('倒 U 型检验（等人点头')
    expect(answer('gate', '你现在在忙什么', stateAt(1), 'pi')).toBe('手上没有活。')
  })
})
