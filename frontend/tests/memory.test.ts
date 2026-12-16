import { describe, expect, it } from 'vitest'
import { answer } from '../src/domain/answer'
import { asks } from '../src/domain/asks'
import { BOT_IDS, GRANTS, RIGHTS } from '../src/domain/bots'
import { posts, threads } from '../src/domain/feed'
import { allMemos, mayDrop, memosOf, proposals, toRemember } from '../src/domain/memory'
import { plan } from '../src/domain/plan'
import { STAGES, initialState, nextStep, reduce, stateAt, type Action } from '../src/domain/state'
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
    expect(allMemos(s).find((m) => m.text === '“写得更有文采”')!.off).toMatchObject({ undo: false })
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
  it('停用：锚点改了，旧结果先不用；改回来又能用', () => {
    let s = reduce(stateAt(5), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
    s = apply(s, asks(s, 'pi').find((a) => a.urgent)!.options[1].run('')[0])
    expect(texts(s, 'stat').some((t) => t.includes('表 3'))).toBe(false)
    expect(texts(s, 'main')).toContain('主样本：2015–2022 制造业')
    expect(allMemos(s).filter((m) => m.text.startsWith('主样本：') && m.off)).toHaveLength(1)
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
  it('一样的不重复记；只影响教的那个 Bot', () => {
    const s = add(initialState())
    expect(reduce(s, { type: 'memoAdd', as: 'jia', bot: 'write', text: ' 表格都放到附录。' })).toBe(s)
    expect(texts(s, 'stat')).not.toContain('表格都放到附录')
  })
  it('只有主人和张老师能教；别人的不能加、不能忘', () => {
    const s0 = initialState()
    expect(reduce(s0, { type: 'memoAdd', as: 'yi', bot: 'write', text: 'x' })).toBe(s0)
    const s = add(s0)
    expect(reduce(s, { type: 'memoDrop', as: 'yi', id: s.memos[0].id })).toBe(s)
    expect(reduce(s, { type: 'memoDrop', as: 'pi', id: s.memos[0].id })).not.toBe(s)
    expect(reduce(s0, { type: 'memoAdd', as: 'yi', bot: 'main', text: 'x' })).not.toBe(s0)
  })
  it('锚点、正在用的原话、核对过的结果不能忘；原话定稿后可以忘，但不能改', () => {
    for (const m of memosOf(stateAt(6), 'write')) expect(mayDrop('pi', m), m.text).toBe(false)
    const s = stateAt(9)
    const w = memosOf(s, 'write').find((m) => m.by === 'jia' && m.from === '原话')!
    expect(reduce(s, { type: 'memoEdit', as: 'jia', id: w.id, text: 'x' })).toBe(s)
    expect(reduce(s, { type: 'memoDrop', as: 'yi', id: w.id })).toBe(s)
    const n = apply(s, { type: 'memoDrop', as: 'jia', id: w.id })
    expect(texts(n, 'write')).not.toContain(w.text)
    // 忘掉的是记忆，原话记录还在
    expect(n.utterances).toEqual(s.utterances)
  })
  it('聊天里说“记住”，就加一条；别人的 Bot 会说明为什么不行', () => {
    expect(toRemember('记住：表格都放到附录')).toBe('表格都放到附录')
    for (const t of ['记住了吗', '记住哪些事了？', '你记住哪些事', '记住了']) expect(toRemember(t), t).toBe(null)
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
    const no = apply(s, ...q.options[1].run(''))
    expect(no.memos).toEqual([])
    expect(asks(no, 'jia').some((a) => a.id === 'mem-tone')).toBe(false)
    expect(reduce(no, q.options[0].run('')[0])).toBe(no)
  })
  it('别人不能替主人批准；消息里也能直接批', () => {
    const s = stateAt(9)
    expect(reduce(s, { type: 'memoAnswer', as: 'yi', id: 'mem-tone', keep: true, text: '' })).toBe(s)
    expect(threads(s, 'jia').find((t) => t.key === 'write')!.waiting).toBe(true)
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
    expect(nextStep(s)).toMatchObject({ role: 'jia', text: '用检验结果更新正文' })
    expect(s.grants['stat-return']).toMatchObject({ by: GRANTS['stat-return'].by })
    expect(s.trace.some((e) => e.title.startsWith('给过长期许可'))).toBe(true)
    expect(reduce(s, { type: 'revoke', as: 'jia', id: 'stat-return' })).toBe(s)
    expect(apply(s, { type: 'revoke', as: 'yi', id: 'stat-return' }).grants).toEqual({})
    expect(reduce(stateAt(3), { type: 'grant', as: 'jia', id: 'stat-return' })).toEqual(stateAt(3))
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
