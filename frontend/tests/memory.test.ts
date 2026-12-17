import { describe, expect, it } from 'vitest'
import { answer } from '../src/domain/answer'
import { asks } from '../src/domain/asks'
import { BOT_IDS } from '../src/domain/bots'
import { posts, threads } from '../src/domain/feed'
import { allMemos, mayDrop, maySee, memosOf, publicMemory, toRemember, whyNot } from '../src/domain/memory'
import { plan } from '../src/domain/plan'
import { letters, queueOf } from '../src/domain/team'
import { OLD, STAGES, autoStep, initialState, reduce, stateAt, type Action } from '../src/domain/state'
import { runs } from '../src/domain/runs'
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
    expect(texts(stateAt(6), 'gate')).toContain('「结果解读」采用 A 版')
    expect(texts(stateAt(7), 'gate').filter((t) => t.startsWith('「结果解读」') && !t.includes('红线'))).toEqual(['「结果解读」已定稿，用的是 A 版'])
  })
  it('不记：闲聊和提问不会变成记忆', () => {
    const s = apply(stateAt(3), { type: 'chat', as: 'jia', bot: 'write', text: '用了哪些规范？', reply: 'x' }, { type: 'message', as: 'jia', to: 'yi', text: '明天几点碰？' })
    expect(allMemos(s).length).toBe(allMemos(stateAt(3)).length)
  })
  it('不抄统计结果的数字，只记在哪张表', () => {
    const all = allMemos(stateAt(7)).filter((m) => m.from === '结果').map((m) => m.text).join()
    for (const r of ['t2.b', 't3.turning', 't3.p', 't3.ciLow'] as const) expect(all).not.toContain(num(r))
  })
  it('记忆之间不打架：检验做完以后，没有哪条还说“正在补”', () => {
    for (const i of [2, 3, 7]) for (const b of BOT_IDS) expect(texts(stateAt(i), b).join(), `${i} ${b}`).not.toContain('正在补')
  })
  it('张老师的批注也记成原话，没录制的也记', () => {
    expect(texts(apply(stateAt(6), { type: 'note', as: 'pi', text: '开头再直接一点' }), 'write')).toContain('“开头再直接一点”')
  })
  it('锚点改了，旧结果照样能用，旁边标出来；改回来就不标了', () => {
    let s = reduce(stateAt(3), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[1].run('')[0])
    const t3 = (x: AppState) => memosOf(x, 'stat').find((m) => m.text.includes('表 3'))!
    expect(t3(s).aside).toBe(OLD)
    expect(texts(s, 'main')).toContain('主样本：2015–2022 制造业')
    const gone = allMemos(s).filter((m) => m.text.startsWith('主样本：') && m.off)
    // 旧的一条写的是当初定下的日子，不是提议改的日子
    expect(gone.map((m) => m.at)).toEqual(['12 月 9 日'])
    // 旧记录里读的还是当时的锚点
    const read = runs(s).find((x) => x.id === 'r-w-v1')!.calls.find((c) => c.code === 'read_memory')!
    expect(read.items!.find((x) => x.k === '主样本')!.v).toBe('2011–2022 制造业')
    s = apply(s, { type: 'restoreAnchors', as: 'pi' })
    expect(t3(s).aside).toBeUndefined()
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
    const s = apply(stateAt(6), { type: 'note', as: 'pi', text: '保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来' })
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
    for (const i of [1, 4, 7]) for (const b of BOT_IDS) for (const m of memosOf(stateAt(i), b)) {
      if (m.from === 'Bot 总结的') continue
      expect(m.lock, m.text).toBeTruthy()
      for (const r of ROLES) expect(mayDrop(r, m), m.text).toBe(false)
    }
  })
  it('原话和批注只管这一段：定稿后停用，原话记录还在；定稿以后又说的，照样算数', () => {
    expect(texts(stateAt(6), 'write').filter((x) => x.startsWith('“'))).toHaveLength(3)
    expect(texts(stateAt(7), 'write').filter((x) => x.startsWith('“'))).toEqual([])
    expect(texts(apply(stateAt(7), { type: 'note', as: 'pi', text: '第二句拆开' }), 'write').filter((x) => x.startsWith('“'))).toEqual(['“第二句拆开”'])
    expect(stateAt(7).utterances.some((u) => u.by === 'jia')).toBe(true)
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
  it('和锚点对不上的也记，旁边提醒一句；锚点不变', () => {
    const s = apply(initialState(), { type: 'memoAdd', as: 'jia', bot: 'write', text: '样本用 2015–2022 年' })
    expect(memosOf(s, 'write').find((m) => m.text === '样本用 2015–2022 年')!.aside).toBe('和主样本对不上')
    expect(s.anchors).toEqual(initialState().anchors)
    expect(answer('write', '记住：样本用 2015–2022 年', initialState(), 'jia')).toMatch(/记住了.*对不上（2011–2022 制造业），锚点没有变/)
  })
  it('每次改动都在过程追溯里留一行，写明谁做的', () => {
    let s = add(initialState())
    s = apply(s, { type: 'memoDrop', as: 'jia', id: s.memos[0].id }, { type: 'memoRestore', as: 'jia', id: s.memos[0].id })
    expect(s.trace.slice(-3).map((e) => `${e.by} ${e.title}`)).toEqual(['jia 让Writer 记住一条', 'jia 让Writer 忘掉一条', 'jia 恢复了Writer 的一条记忆'])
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

describe('Bot 自己总结的，直接记，能忘掉', () => {
  const learned = (s: AppState) => allMemos(s).filter((m) => m.from === 'Bot 总结的')
  it('三个 Bot 各记一条，不问谁，也不出卡片', () => {
    expect(learned(stateAt(7)).map((m) => [m.id, m.by, m.bot]).sort()).toEqual([['mem-ci', 'gate', 'write'], ['mem-tone', 'write', 'write'], ['mem-zero', 'stat', 'stat']])
    expect(learned(stateAt(1))).toEqual([])
    for (const r of ROLES) expect(JSON.stringify(asks(stateAt(7), r))).not.toContain('泊松')
  })
  it('记它的 Bot 的主人、被记的 Bot 的主人能改、能忘掉、能恢复；别人不行', () => {
    const s = stateAt(7)
    const can = (id: string) => ROLES.filter((r) => mayDrop(r, learned(s).find((m) => m.id === id)!))
    expect([can('mem-ci'), can('mem-tone'), can('mem-zero')]).toEqual([['pi', 'jia'], ['jia'], ['yi']])
    const gone = apply(s, { type: 'memoDrop', as: 'jia', id: 'mem-tone' })
    expect(texts(gone, 'write')).not.toContain('写结果解读时，结论要鲜明')
    expect(reduce(s, { type: 'memoDrop', as: 'yi', id: 'mem-tone' })).toBe(s)
    expect(texts(apply(gone, { type: 'memoRestore', as: 'jia', id: 'mem-tone' }), 'write')).toContain('写结果解读时，结论要鲜明')
  })
})

describe('教过什么，别人试不出来', () => {
  it('Bot 总结的，只有主人和总结它的 Bot 的主人看得到；公开派活时不带', () => {
    const s = stateAt(7)
    const see = (id: string) => ROLES.filter((r) => maySee(r, allMemos(s).find((m) => m.id === id)!))
    expect([see('mem-ci'), see('mem-tone'), see('mem-zero')]).toEqual([['pi', 'jia'], ['jia'], ['yi']])
    for (const [b, w] of [['write', '结论要鲜明'], ['write', '同时写出 95%'], ['stat', '泊松']] as const) expect(publicMemory(s, b)).not.toContain(w)
  })
  it('甲私下教过同一句，Bot 总结的那条照样单独留着，甲忘掉自己的也不影响', () => {
    const SAME = '报告拐点时，同时写出 95% 区间'
    let s = apply(stateAt(5), { type: 'memoAdd', as: 'jia', bot: 'write', text: SAME }, { type: 'auto', step: 'note' })
    expect(allMemos(s).filter((m) => m.text === SAME && maySee('pi', m)).map((m) => m.by)).toEqual(['gate'])
    s = apply(s, { type: 'memoDrop', as: 'jia', id: s.memos[0].id })
    expect(texts(s, 'write')).toContain(SAME)
  })
  it('张老师改自己看得到的那条时，不会被告诉“已经记着了”', () => {
    const s = apply(stateAt(7), { type: 'memoAdd', as: 'jia', bot: 'write', text: '张老师不喜欢长句' })
    expect(whyNot(s, null, 'write', '张老师不喜欢长句', 'pi')).toBeNull()
    expect(whyNot(s, null, 'write', '张老师不喜欢长句', 'jia')).toContain('已经记着')
  })
  it('记给 Orchestrator 的，回答里就写明大家都看得到；记给自己 Bot 的，写明只有自己', () => {
    expect(answer('main', '记住：周会改到周五', initialState(), 'jia')).toContain('大家都看得到')
    expect(answer('write', '记住：周会改到周五', initialState(), 'jia')).toContain('只有你看得到')
  })
})

describe('检查只提醒，结果大家都能看', () => {
  it.each(stages)('第 %i 步：批准卡片只剩改锚点这一种', (i) => {
    const s = reduce(stateAt(i), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    for (const r of ROLES) for (const a of asks(s, r)) {
      expect(!!a.permit, a.id).toBe(!!a.urgent)
      if (a.permit) expect(a.permit.does && a.permit.affects && a.permit.undo, a.id).toBeTruthy()
    }
  })
  it('表 3 一出来，三个人在消息、追溯、小组协作里看到的都一样，写明乙还没看过', () => {
    const s = stateAt(2)
    expect(JSON.stringify(runs(s).find((x) => x.id === 'r-utest'))).toContain(num('t3.turning'))
    expect(JSON.stringify(letters(s))).toContain('乙还没看过')
    expect(threads(s, 'jia').find((t) => t.key === 'stat')!.last!.text).toContain(num('t3.turning'))
    expect(threads(s, 'yi').find((t) => t.key === 'stat')!.last!.text).toContain('你还没看过')
  })
  it('乙看过以后，“还没看过”都收掉，留一条记录', () => {
    const s = apply(stateAt(3), { type: 'looked', as: 'yi' })
    expect(s.trace.at(-1)).toMatchObject({ by: 'yi', title: '乙看过了表 3 和正文' })
    expect(threads(s, 'jia').find((t) => t.key === 'stat')!.last!.text).not.toContain('还没看过')
    expect(asks(s, 'yi').some((a) => a.id === 'peer')).toBe(false)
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

describe('Orchestrator 的计划', () => {
  it.each(stages)('第 %i 步：前五件一件接一件，正在做的和 Orchestrator 自己接着做的对得上；后三件随时能做', (i) => {
    const s = stateAt(i)
    const list = plan(s)
    const now = list.filter((x) => x.state === 'now')
    expect(now).toHaveLength(i < 3 ? 1 : 0)
    if (i) expect(now.map((x) => x.what)).toEqual({ test: ['补倒 U 型检验'], draft: ['用表 3 写新的一稿'] }[autoStep(s) as 'test'] ?? [])
    expect(list.slice(5).every((x) => x.state === 'done' || x.note === '随时')).toBe(true)
    for (const x of list) expect(x.note, x.what).toBeTruthy()
  })
  it('锚点改了，计划照走', () => {
    const s = apply(stateAt(1), { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' })
    expect(plan(s)).toEqual(plan(stateAt(1)))
    expect(autoStep(s)).toBe('test')
  })
})

describe('小组之间的消息和排队', () => {
  it.each(stages)('第 %i 步：每个小组同时最多 3 趟，排着的都写明等什么', (i) => {
    const s = stateAt(i)
    for (const b of BOT_IDS) {
      const q = queueOf(s, b)
      expect(q.filter((x) => x.state === 'doing').length, b).toBeLessThanOrEqual(3)
      for (const x of q) expect(x.note, x.what).toBeTruthy()
      expect(new Set(q.map((x) => x.what)).size).toBe(q.length)
    }
    for (const l of letters(s)) expect(l.from !== l.to && l.at && l.order, l.id).toBeTruthy()
    expect(new Set(letters(s).map((l) => l.id)).size).toBe(letters(s).length)
  })
  it('正忙时来了新活，同时做；没有一件在等谁点头', () => {
    expect(queueOf(stateAt(1), 'stat').map((x) => [x.what, x.state])).toEqual([['稳健性检验', 'doing'], ['补倒 U 型检验', 'doing']])
    for (const i of stages) for (const b of BOT_IDS) expect(JSON.stringify(queueOf(stateAt(i), b))).not.toMatch(/批准|点头/)
    expect(queueOf(stateAt(7), 'stat')).toEqual([])
  })
  it('派活、问一句、告诉一声都有；派活和问一句有回音，告诉一声不用回', () => {
    const list = letters(stateAt(7))
    expect(new Set(list.map((l) => l.kind))).toEqual(new Set(['job', 'ask', 'tell']))
    for (const l of list) expect(!!l.reply, l.id).toBe(l.kind !== 'tell')
    // 补检验是总管直接派给统计 Bot 的
    expect(list.some((l) => l.kind === 'job' && l.from === 'main' && l.to === 'stat')).toBe(true)
  })
  it('锚点改了：手上的接着做，告诉用到它的小组旧结果怎么标', () => {
    const s = apply(stateAt(1), { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' })
    for (const b of BOT_IDS) expect(queueOf(s, b)).toEqual(queueOf(stateAt(1), b))
    expect(letters(s).filter((l) => l.text.includes(OLD)).map((l) => l.to).sort()).toEqual(['stat', 'write'])
  })
  it('问 Bot 手上有什么活，答的就是排队的内容', () => {
    expect(answer('stat', '你手上有什么活？', stateAt(1), 'yi')).toContain('补倒 U 型检验（正在做')
    expect(answer('gate', '你现在在忙什么', stateAt(1), 'pi')).toBe('手上没有活。')
  })
})
