import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { answer } from '../src/domain/answer'
import { posts, threads, unreadTotal } from '../src/domain/feed'
import { homeOf, ideaWhyNot, ideasFor, maybeIdea, toIdea, whoSees } from '../src/domain/ideas'
import { allMemos, maySee, publicMemory } from '../src/domain/memory'
import { plan } from '../src/domain/plan'
import { runs } from '../src/domain/runs'
import { initialState, nodeStatus, reduce, stateAt, usesAnchors, type Action } from '../src/domain/state'
import { letters, queueOf } from '../src/domain/team'
import type { AppState, Role } from '../src/domain/types'

const apply = (s: AppState, ...list: Action[]) => list.reduce((x, a) => { const n = reduce(x, a); expect(n, a.type).not.toBe(x); return n }, s)
const WORDS = '会不会是政府补贴在起作用，而不是数字化本身？'
const noted = (s = initialState()) => apply(s, { type: 'ideaAdd', as: 'jia', text: WORDS })
const last = (s: AppState) => s.ideas.at(-1)!
/** 一个人在界面上能看到的全部内容 */
const view = (s: AppState, r: Role) => JSON.stringify([
  threads(s, r), runs(s), letters(s), plan(s, r), ideasFor(s, r), s.nodes.map((n) => [n, nodeStatus(s, n)]), (['main', 'write', 'stat', 'check', 'gate'] as const).map((b) => queueOf(s, b)),
  allMemos(s).filter((m) => maySee(r, m)), s.trace.filter((e) => !e.only || e.only.includes(r)),
])

describe('想法默认只有自己看得到', () => {
  it('刚记下：别人看得到的任何地方都没有，张老师也没有；地图、未读数都不变', () => {
    const s = noted()
    expect(view(s, 'jia')).toContain('政府补贴')
    for (const r of ['pi', 'yi'] as Role[]) {
      expect(view(s, r), r).not.toContain('政府补贴')
      expect(unreadTotal(s, r)).toBe(unreadTotal(initialState(), r))
    }
    expect(s.nodes).toEqual(initialState().nodes)
  })
  it('教自己 Bot 记的东西、私下的聊天，也只有自己看得到；自动记的课题结果大家都能看', () => {
    let s = apply(stateAt(3), { type: 'memoAdd', as: 'jia', bot: 'write', text: '张老师不喜欢长句' })
    s = apply(s, { type: 'chat', as: 'jia', bot: 'write', text: '这段是不是写得很差', reply: 'x' }, { type: 'memoDrop', as: 'jia', id: s.memos[0].id })
    expect(view(s, 'jia')).toContain('不喜欢长句')
    for (const r of ['pi', 'yi'] as Role[]) for (const w of ['不喜欢长句', '写得很差']) expect(view(s, r), r).not.toContain(w)
    expect(view(s, 'yi')).toContain('42 篇文献笔记')
  })
  it('派活时带给后端的，只有大家都能看的：想法、私下的话、教自己 Bot 记的，一条都不带', () => {
    let s = apply(noted(stateAt(3)), { type: 'memoAdd', as: 'jia', bot: 'write', text: '张老师不喜欢长句' }, { type: 'memoAdd', as: 'jia', bot: 'main', text: '周会改到周五' })
    s = apply(s, { type: 'chat', as: 'jia', bot: 'write', text: '这段是不是写得很差', reply: 'x' })
    for (const b of ['main', 'write', 'stat', 'check', 'gate'] as const) for (const w of ['政府补贴', '不喜欢长句', '写得很差']) expect(publicMemory(s, b), b).not.toContain(w)
    expect(publicMemory(s, 'main')).toContain('周会改到周五')
    expect(publicMemory(s, 'write')).toContain('主样本：2011–2022 制造业')
    expect(publicMemory(s, 'write')).toContain('呈现显著的倒 U 型关系')
  })
  it('原话一记下就不能改：没有改想法的动作，公开后也还是那句话', () => {
    const s = apply(noted(), { type: 'ideaShare', as: 'jia', id: last(noted()).id })
    expect(last(s).text).toBe(WORDS)
    expect(posts(s).filter((p) => p.idea === last(s).id).every((p) => p.text.includes(WORDS))).toBe(true)
  })
  it('只有本人能公开、能说不要了；一样的不重复记；不要了的能捡回来', () => {
    const s = noted()
    const { id } = last(s)
    for (const as of ['pi', 'yi'] as Role[]) for (const type of ['ideaShare', 'ideaDrop'] as const) expect(reduce(s, { type, as, id })).toBe(s)
    for (const as of ['pi', 'yi'] as Role[]) expect(reduce(s, { type: 'ideaReply', as, id, kind: 'like', text: '' })).toBe(s)
    expect(reduce(s, { type: 'ideaTry', as: 'pi', id })).toBe(s)
    expect(reduce(s, { type: 'ideaAdd', as: 'jia', text: WORDS })).toBe(s)
    const d = apply(s, { type: 'ideaDrop', as: 'jia', id })
    expect(reduce(d, { type: 'ideaShare', as: 'jia', id })).toBe(d)
    expect(ideaWhyNot(d, 'jia', WORDS)).toContain('捡回来')
    expect(last(apply(d, { type: 'ideaKeep', as: 'jia', id })).dropped).toBeUndefined()
  })
})

describe('公开以后大家都知道', () => {
  const told = () => { const s = noted(); return apply(s, { type: 'ideaShare', as: 'jia', id: last(s).id }) }
  it('另外两个人各收到一条，地图探索区自动多一步，写着是谁提的；收不回来', () => {
    const s = told()
    for (const r of ['pi', 'yi'] as Role[]) {
      const t = threads(s, r).find((x) => x.key === 'jia')!
      expect(t.posts.some((p) => p.kind === 'idea' && p.text.includes(WORDS))).toBe(true)
      expect(unreadTotal(s, r)).toBe(unreadTotal(initialState(), r) + 1)
      // 回不回都行，不算“要我处理”
      expect(t.waiting).toBe(threads(initialState(), r).find((x) => x.key === 'jia')!.waiting)
    }
    const n = s.nodes.at(-1)!
    expect(n).toMatchObject({ zone: 'explore', owner: 'jia', idea: last(s).id })
    expect(nodeStatus(s, n)).toMatchObject({ tone: 'idea', when: '甲提的' })
    expect(reduce(s, { type: 'ideaDrop', as: 'jia', id: last(s).id })).toBe(s)
  })
  it('支持只算一次，补充和疑问要写内容；回应会告诉本人，不能回自己的', () => {
    const s0 = told()
    const { id } = last(s0)
    const s = apply(s0, { type: 'ideaReply', as: 'yi', id, kind: 'like', text: '' }, { type: 'ideaReply', as: 'pi', id, kind: 'ask', text: '补贴数据从哪来？' })
    expect(reduce(s, { type: 'ideaReply', as: 'yi', id, kind: 'like', text: '' })).toBe(s)
    expect(reduce(s, { type: 'ideaReply', as: 'yi', id, kind: 'add', text: ' ' })).toBe(s)
    expect(reduce(s, { type: 'ideaReply', as: 'jia', id, kind: 'like', text: '' })).toBe(s)
    expect(threads(s, 'jia').find((t) => t.key === 'pi')!.posts.some((p) => p.text === '补贴数据从哪来？')).toBe(true)
  })
  it('张老师说试试看：变成正式的一步，名字还在，本人和另一个人都收到消息；只有张老师能说', () => {
    const s0 = told()
    const { id, nodeId } = last(s0)
    expect(reduce(s0, { type: 'ideaTry', as: 'yi', id })).toBe(s0)
    const s = apply(s0, { type: 'ideaTry', as: 'pi', id })
    const n = s.nodes.find((x) => x.id === nodeId)!
    expect(n).toMatchObject({ zone: 'verify', owner: 'jia', idea: id })
    expect(nodeStatus(s, n).label).toBe('排队中')
    expect(queueOf(s, 'write').some((x) => x.note.startsWith('甲的想法'))).toBe(true)
    expect(threads(s, 'jia').find((t) => t.key === 'pi')!.last!.text).toContain('你这个想法，我们试试看')
    expect(threads(s, 'yi').find((t) => t.key === 'pi')!.last!.text).toContain('甲这个想法')
    expect(s.trace.at(-1)).toMatchObject({ by: 'pi', quote: WORDS })
    expect(reduce(s, { type: 'ideaTry', as: 'pi', id })).toBe(s)
    // 还没有结果，改锚点时不用重算
    expect(usesAnchors(s).some((x) => x.id === nodeId)).toBe(false)
  })
})

describe('新想法给谁看，张老师有开关', () => {
  const set = (s: AppState, view: 'self' | 'pi' | 'all') => apply(s, { type: 'ideaView', as: 'pi', view })
  it('默认只有本人；只有张老师能改；改了甲和乙都收到通知，也留在过程追溯里', () => {
    const s0 = initialState()
    expect(s0.ideaView).toBe('self')
    for (const as of ['jia', 'yi'] as Role[]) expect(reduce(s0, { type: 'ideaView', as, view: 'all' })).toBe(s0)
    const s = set(s0, 'pi')
    for (const r of ['jia', 'yi'] as Role[]) {
      expect(threads(s, r).find((t) => t.key === 'pi')!.last!.text).toContain('以后新写的想法，写的人和我看得到，另一位同学看不到。之前写的不变')
      expect(unreadTotal(s, r)).toBe(unreadTotal(s0, r) + 1)
    }
    expect(s.trace.at(-1)).toMatchObject({ by: 'pi', title: '改了新想法给谁看' })
    expect(reduce(s, { type: 'ideaView', as: 'pi', view: 'pi' })).toBe(s)
  })
  it('之前写的不会被翻出来：改成哪一档，旧的私密想法张老师都看不到', () => {
    for (const v of ['pi', 'all'] as const) {
      const s = set(noted(), v)
      for (const r of ['pi', 'yi'] as Role[]) expect(view(s, r), `${v} ${r}`).not.toContain('政府补贴')
    }
  })
  it('“本人和张老师”：新写的张老师看得到，乙看不到；张老师不能替人公开；改回去也不影响已经说好的', () => {
    let s = apply(set(initialState(), 'pi'), { type: 'ideaAdd', as: 'jia', text: WORDS })
    expect(view(s, 'pi')).toContain('政府补贴')
    expect(view(s, 'yi')).not.toContain('政府补贴')
    expect(reduce(s, { type: 'ideaShare', as: 'pi', id: last(s).id })).toBe(s)
    expect(reduce(s, { type: 'ideaTry', as: 'pi', id: last(s).id })).toBe(s)
    s = apply(set(s, 'self'), { type: 'ideaAdd', as: 'jia', text: '第二个，先自己留着' })
    expect(view(s, 'pi')).toContain('政府补贴')
    expect(view(s, 'pi')).not.toContain('先自己留着')
    // 不要了的，张老师也不再看到
    const id = s.ideas.at(-2)!.id
    expect(view(apply(s, { type: 'ideaDrop', as: 'jia', id }), 'pi')).not.toContain('政府补贴')
  })
  it('张老师自己的想法，选“本人和张老师”时仍只有自己看得到', () => {
    const s = apply(set(initialState(), 'pi'), { type: 'ideaAdd', as: 'pi', text: WORDS })
    for (const r of ['jia', 'yi'] as Role[]) expect(view(s, r)).not.toContain('政府补贴')
  })
  it('“大家”：记下就公开，另外两个人各收到一条，地图多一步', () => {
    const s = apply(set(initialState(), 'all'), { type: 'ideaAdd', as: 'yi', text: WORDS })
    expect(last(s).open).toBeTruthy()
    for (const r of ['pi', 'jia'] as Role[]) expect(threads(s, r).find((t) => t.key === 'yi')!.last!.kind).toBe('idea')
    expect(s.nodes.at(-1)!.idea).toBe(last(s).id)
  })
  it('写之前和记下以后，说的都是现在真的谁看得到', () => {
    expect(whoSees('self', 'jia')).toBe('只有你看得到，张老师也看不到。')
    expect(whoSees('pi', 'jia')).toContain('张老师也看得到，乙看不到')
    expect(whoSees('pi', 'pi')).toContain('只有你看得到')
    expect(whoSees('all', 'yi')).toContain('这是张老师定的')
    expect(whoSees('all', 'pi')).toContain('这是你定的')
    expect(answer('main', `我有个想法：${WORDS.slice(0, -1)}`, set(initialState(), 'pi'), 'jia')).toContain('你和张老师看得到')
    expect(answer('main', `我有个想法：${WORDS.slice(0, -1)}`, set(initialState(), 'all'), 'jia')).toContain('已经告诉大家')
  })
  it('开关只管想法：私下的聊天和教 Bot 记的，选哪一档张老师都看不到', () => {
    const s = apply(set(initialState(), 'all'), { type: 'memoAdd', as: 'jia', bot: 'write', text: '张老师不喜欢长句' }, { type: 'chat', as: 'jia', bot: 'write', text: '这段是不是写得很差', reply: 'x' })
    for (const w of ['不喜欢长句', '写得很差']) expect(view(s, 'pi')).not.toContain(w)
  })
})

describe('跟 Bot 说一句就记下', () => {
  it('听得出“我有个想法”，普通要求和提问不算', () => {
    for (const t of ['我有个想法：' + WORDS.slice(0, -1), '突然想到一个点子，换个角度写', '有个新想法 先看补贴']) expect(toIdea(t), t).toBeTruthy()
    // 用问句说的、带修饰的、先叫一声总管的，都算
    for (const t of ['我有个想法：会不会是政府补贴在起作用？', '我有个不成熟的想法：倒 U 型关系可能是假的', '我刚有个想法：看补贴', '我又有个想法，换个测度', '总管，我有个想法：看补贴']) expect(toIdea(t), t).toBeTruthy()
    // 听不准的不当想法，也不当写作要求直接发，要先问
    for (const t of ['想法：先看补贴', '我的想法是，先讲机制', '按我的想法写，结论要鲜明']) { expect(toIdea(t), t).toBeNull(); expect(maybeIdea(t), t).toBe(true) }
    expect(maybeIdea('结论要写得鲜明')).toBe(false)
    expect(toIdea('我有个想法：')).toBe('')
    for (const t of ['结论要写得鲜明', '我有个想法可以说吗', '你有想法吗？', '想法先放着']) expect(toIdea(t), t).toBeNull()
  })
  it('跟总管或自己的 Bot 说都行，记在自己那里；别人的 Bot 不收', () => {
    const say = (bot: 'main' | 'write' | 'stat'): Action => ({ type: 'chat', as: 'jia', bot, text: `我有个想法：${WORDS.slice(0, -1)}`, reply: answer(bot, `我有个想法：${WORDS.slice(0, -1)}`, initialState(), 'jia') })
    for (const b of ['main', 'write'] as const) {
      const s = apply(initialState(), say(b))
      expect(last(s)).toMatchObject({ by: 'jia', text: WORDS.slice(0, -1) })
      expect(s.messages.at(-1)!.text).toContain('只有你看得到')
      expect(view(s, 'pi')).not.toContain('政府补贴')
    }
    const no = apply(initialState(), say('stat'))
    expect(no.ideas).toHaveLength(1)
    expect(no.messages.at(-1)!.text).toContain('写作 Bot')
    expect([homeOf('pi'), homeOf('jia'), homeOf('yi')]).toEqual(['gate', 'write', 'stat'])
  })
  it('每个有主人的 Bot，soul.md 都写明私下的话不外传、不评价想法', () => {
    for (const b of ['write', 'stat', 'gate']) {
      const t = readFileSync(join(import.meta.dirname, `../src/bots/${b}/soul.md`), 'utf8')
      expect(t).toMatch(/只有(甲|乙|张老师)看得到/)
      expect(t).toContain('不评价好不好')
    }
  })
})
