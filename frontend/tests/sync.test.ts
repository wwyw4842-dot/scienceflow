import { describe, expect, it } from 'vitest'
import { whoIn } from '../src/domain/account'
import { partyName, unreadTotal } from '../src/domain/feed'
import type { Ev } from '../src/domain/fold'
import { carry, paperOf } from '../src/domain/paper'
import { initialState, type Action } from '../src/domain/state'
import { blank, counts, outgoing, ownSeq, step, take, type Shared } from '../src/domain/sync'
import type { Role } from '../src/domain/types'

/** 三台电脑，一台服务器。做一个动作，公开的大家照同一个先后收到 */
function group() {
  const pc: Record<Role, Shared> = { pi: blank(), jia: blank(), yi: blank() }
  let seq = 0
  const hear = (me: Role, who: Role, act: unknown, own = false) => { pc[me] = take(pc[me], { seq: ++seq, run: 'act-all', kind: 'act', at: '2026-12-16T06:00:00Z', sub: null, data: { id: `${seq}`, who, act, ...(own && { own }) } }, me) }
  const go = (a: Action & { as: Role }) => {
    for (const x of outgoing(pc[a.as].s, a)) {
      if (x.private) hear(a.as, a.as, { ...x.act, seq: ownSeq(pc[a.as], a.as) }, true)
      else for (const me of ['pi', 'jia', 'yi'] as Role[]) hear(me, a.as, x.to && ![x.to, a.as].includes(me) ? { type: 'hidden', as: a.as } : x.act)
    }
  }
  return { pc, go }
}

describe('连了课题组服务器', () => {
  it('学号只通过服务端登录，私下想法互不覆盖', () => {
    expect(whoIn('?as=00123')).toBeNull()
    expect(partyName('00123')).toBe('00123')
    expect(unreadTotal(blank().s, '00123')).toBe(0)
    const add = (as: Role) => {
      const x = blank()
      const act: Action = { type: 'ideaAdd', as, text: '只给自己看' }
      expect(outgoing(x.s, act)).toEqual([{ act, private: true }])
      return step(x, act, as, true, 0).s.ideas.at(-1)!
    }
    expect(add('00123').id).not.toBe(add('123').id)
  })

  it('中间夹着私下的话，大家的编号还是一样', () => {
    const { pc, go } = group()
    go({ type: 'assign', as: 'pi', to: 'jia', text: '先写结论' })
    go({ type: 'chat', as: 'jia', bot: 'write', text: '怎么写好', reply: '' })
    go({ type: 'message', as: 'pi', to: 'yi', text: '只给乙' })
    go({ type: 'assign', as: 'pi', to: 'yi', text: '再跑一遍' })
    const task = (r: Role, t: string) => pc[r].s.messages.find((m) => m.text === t)
    for (const t of ['先写结论', '再跑一遍']) expect(new Set(['pi', 'jia', 'yi'].map((r) => task(r as Role, t)!.id)).size).toBe(1)
    expect([task('jia', '怎么写好')!.from, task('pi', '怎么写好'), task('jia', '只给乙'), task('yi', '只给乙')!.from]).toEqual(['jia', undefined, undefined, 'pi'])
    go({ type: 'startTask', as: 'yi', id: task('yi', '再跑一遍')!.id })
    expect(['pi', 'jia', 'yi'].every((r) => !!task(r as Role, '再跑一遍')!.nodeId)).toBe(true)
  })
  it('想法没公开，别人的电脑上就没有；告诉大家以后，原话一字不差', () => {
    const { pc, go } = group()
    go({ type: 'ideaAdd', as: 'jia', text: '试试分龄期建模' })
    go({ type: 'ideaAdd', as: 'yi', text: '水胶比可能更重要' })
    const id = pc.jia.s.ideas.at(-1)!.id
    expect([pc.pi, pc.yi].some((x) => x.s.ideas.some((i) => i.text === '试试分龄期建模'))).toBe(false)
    go({ type: 'ideaShare', as: 'jia', id })
    for (const r of ['pi', 'jia', 'yi'] as Role[]) expect(pc[r].s.ideas.filter((i) => i.text === '试试分龄期建模').map((i) => [i.id, !!i.open])).toEqual([[id, true]])
    expect(pc.yi.s.ideas.some((i) => i.text === '水胶比可能更重要' && !i.open)).toBe(true)
  })
  it('跟 Bot 说“记住”：大家的 Bot 大家都记得，自己的只有自己', () => {
    const kinds = (bot: 'main' | 'write') => outgoing(initialState(), { type: 'chat', as: 'jia', bot, text: '记住：强度单位用 MPa', reply: '' }).map((x) => [x.act.type, !!x.private])
    expect(kinds('main')).toEqual([['chat', true], ['memoAdd', false]])
    expect(kinds('write')).toEqual([['chat', true], ['memoAdd', true]])
  })
  it('甲发来的改锚点、定稿，就算混进来也不生效', () => {
    const x = step(blank(), { type: 'changeAnchor', as: 'jia', anchor: 'sample', value: '别的', reason: '' }, 'pi', false, 1)
    expect(x.s.anchors).toEqual(initialState().anchors)
  })
  it('登录以前的：公开的和稿子不算，自己的对话还在', () => {
    const e = (seq: number, kind: string, to = '', data = {}): Ev => ({ seq, run: 'r1', kind, at: '', sub: null, data, to })
    expect([e(1, 'talk'), e(1, 'talk', 'jia'), e(1, 'para', 'jia'), e(9, 'para', 'jia')].map((x) => counts(x, true, 5))).toEqual([false, true, false, true])
    expect(counts(e(9, 'start', '', { from: 'pi' }), false, 0)).toBe(false)
  })
  it('别人私下让 Bot 写的：只收到段落，也放得进稿子；改的是哪一段对得上', () => {
    const p = (seq: number, run: string, data: object): Ev => ({ seq, run, kind: 'para', at: '2026-12-16T06:00:00Z', sub: null, data: { from: 'jia', bot: 'write', part: '结论', ...data } })
    const parts = paperOf(initialState(), 'pi', [p(1, 'jia-3f2a-r1', { n: 1, how: 'add', segs: ['一'] }), p(2, 'jia-3f2a-r1', { n: 2, how: 'add', segs: ['二'] }), p(3, 'jia-3f2a-r2', { n: 2, how: 'set', segs: ['新的二'], ids: ['jia-3f2a-r1:1', 'jia-3f2a-r1:2'] })], [], true)
    expect(parts.map((x) => [x.name, x.versions.map((v) => v.paras.map((y) => y.segs[0]))])).toEqual([['结论', [['一', '二'], ['一', '新的二']]]])
  })
  it('两个人同时改一段：甲的电脑和张老师的电脑，最后是同一句', () => {
    const at = '2026-12-16T06:00:00Z'
    const para = (seq: number, run: string, text: string, how: string, far = false): Ev => ({ seq, run, kind: 'para', at, sub: null, data: { n: 1, how, part: '结论', segs: [text], bot: 'write', ...(far && { from: 'jia' }), ...(how === 'set' && { ids: [far ? 'jia-3f2a-r1:1' : 'r1:1'] }) } })
    const pen = (seq: number, slot: string) => take(blank(), { seq, run: 'act-all', kind: 'act', at, sub: null, data: { id: 'p', who: 'pi', act: { type: 'pen', as: 'pi', part: '结论', slot, text: '张老师改的' } } }, 'jia').s
    const start = (seq: number, run: string): Ev => ({ seq, run, kind: 'start', at, sub: null, data: { bot: 'write', ...(run === 'r2' && { ids: ['r1:1'] }) } })
    const placed = (seq: number, of: number): Ev => ({ seq, run: 'r', kind: 'placed', at, sub: null, data: { seq: of } })
    const now = (s: ReturnType<typeof pen>, events: Ev[]) => paperOf({ ...s, epoch: 0 }, 'jia', events, [], true)[0].versions.at(-1)!.paras.map((x) => x.segs[0])
    // 服务器的先后：第一稿，张老师改，Bot 又改。甲的电脑上，Bot 那一条写得比收到张老师的早
    const jia = [start(1, 'r1'), para(2, 'r1', '初稿', 'add'), placed(3, 2), start(4, 'r2'), para(5, 'r2', 'Bot 改的', 'set')]
    const s = pen(6, 'r1:1')
    expect(now(s, jia)).toEqual(['Bot 改的'])
    expect(now(s, [...jia, placed(7, 5)])).toEqual(['Bot 改的'])
    expect(now(pen(2, 'jia-3f2a-r1:1'), [para(1, 'jia-3f2a-r1', '初稿', 'add', true), para(3, 'jia-3f2a-r2', 'Bot 改的', 'set', true)])).toEqual(['Bot 改的'])
    // 反过来，服务器先收到 Bot 的，张老师的在后
    expect(now(pen(8, 'r1:1'), [...jia, placed(7, 5)])).toEqual(['张老师改的'])
  })
  it('跟总管说话时，只有自己看得到的段落不带', () => {
    const s = initialState()
    const e = (seq: number, run: string, kind: string, data: object, to = ''): Ev => ({ seq, run, kind, at: '2026-12-16T06:00:00Z', sub: null, data: data as Record<string, unknown>, to })
    const parts = paperOf(s, 'jia', [e(1, 'r1', 'start', { bot: 'main' }), e(2, 'r1', 'para', { n: 1, how: 'add', part: '结论', segs: ['公开的'] }), e(3, 'r2', 'start', { bot: 'write' }, 'jia'), e(4, 'r2', 'para', { n: 2, how: 'add', part: '结论', segs: ['私下的'] }, 'jia')])
    expect([carry(parts).draft.map((x) => x.text), carry(parts, true).draft.map((x) => x.text)]).toEqual([['公开的', '私下的'], ['公开的']])
  })
})
