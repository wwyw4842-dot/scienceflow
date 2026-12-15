import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkAdherence, plainText, runRedlines } from '../src/domain/checks'
import { ARTIFACTS, U, U_ESTIMATE, uTest } from '../src/domain/stats'
import {
  RERUN, STAGES, comparePair, currentDraft, draftOf, humanCell, inbox, initialState, jiaWords, nextStep, nodeStatus, piNote, reduce, relayedOn, snippetStats, stageOf, stateAt,
} from '../src/domain/state'
import { JIA_WORDS, PI_NOTE, YI_REASON, detectSlots } from '../src/replay/fakeAi'
import type { Action } from '../src/domain/state'
import type { AppState } from '../src/domain/types'

const say = (text: string, slots = detectSlots(text)): Action => ({ type: 'say', as: 'jia', text, slots })

describe('表 3 的统计量自洽', () => {
  it('拐点、区间、检验来自同一组估计值', () => {
    expect(U.turning).toBeCloseTo(0.412 / (2 * 0.186), 10)
    // Fieller 两端点的乘积与协方差无关，可独立核对
    const q = 1.959964
    const { b1, b2, se1, se2 } = U_ESTIMATE
    expect(U.ciLow * U.ciHigh).toBeCloseTo((b1 ** 2 - q ** 2 * se1 ** 2) / (4 * (b2 ** 2 - q ** 2 * se2 ** 2)), 10)
    expect(U.ciLow).toBeLessThan(U.turning)
    expect(U.ciHigh).toBeGreaterThan(U.turning)
    expect(U.inRange).toBe(true)
  })
  it('95% 区间不碰样本边界时，单侧检验 p < 0.025', () => {
    expect(U.ciHigh).toBeLessThan(U_ESTIMATE.xMax)
    expect(U.p).toBeLessThan(0.025)
    expect(uTest({ ...U_ESTIMATE, xMax: 1.2 }).p).toBeGreaterThan(0.025)
  })
})

describe('三条代码红线', () => {
  it('手写数字没有出处，引用才算', () => {
    expect(runRedlines(['系数为 0.412'], ['t2', 't3'])[0].ok).toBe(false)
    expect(runRedlines(['系数为', { ref: 't3.b1' }], ['t2', 't3'])[0].ok).toBe(true)
    expect(runRedlines(['系数为', { ref: 't3.b1' }], ['t2'])[0].ok).toBe(false)
    expect(runRedlines(['系数为', { ref: 't3.nope' }], ['t2', 't3'])[0].ok).toBe(false)
    expect(runRedlines(['在 5% 水平上显著'], ['t2'])[0].ok).toBe(true)
  })
  it('倒 U 型强论断需要表 3', () => {
    const segs = [{ mark: 'a' as const, text: ['呈现显著的倒 U 型关系'] }]
    expect(runRedlines(segs, ['t2'])[1].ok).toBe(false)
    expect(runRedlines(segs, ['t2', 't3'])[1].ok).toBe(true)
  })
  it('水平变量不能读成百分比，取对数后可以', () => {
    const segs = ['绿色创新提升 34.2%']
    expect(runRedlines(segs, ['t2'])[2].ok).toBe(false)
    expect(runRedlines(segs, ['t2'], { logOutcome: true })[2].ok).toBe(true)
  })
  it('换个说法也拦得住', () => {
    const fails = (t: string, have: ('t2' | 't3')[] = ['t2']) => runRedlines([t], have).filter((c) => !c.ok).map((c) => c.id)
    expect(fails('数字经济对绿色创新有显著因果效应')).toEqual(['claim'])
    expect(fails('呈显著倒 U 型关系')).toEqual(['claim'])
    expect(fails('呈显著倒 U 型关系', ['t2', 't3'])).toEqual([])
    expect(fails('绿色创新增长 5%')).toEqual(['backlink', 'unit'])
    expect(fails('拐点的 95% 置信区间较窄')).toEqual([])
  })
  it('要求语气鲜明时，弱化词算偏离；人工改判后按新口径', () => {
    const slots = detectSlots(JIA_WORDS)
    expect(checkAdherence(['可能存在关系'], slots, [])).toBe('drift')
    expect(checkAdherence(['存在关系'], slots, [])).toBe('ok')
    expect(checkAdherence(['可能存在关系'], slots, [{ snippet: 'conservative', strength: 'default', by: 'human', reason: 'x' }])).toBe('rejudged')
  })
})

describe('主故事线', () => {
  it('每个演示进度都能由真实动作走到，且编号对得上', () => {
    STAGES.forEach((_, i) => expect(stageOf(stateAt(i))).toBe(i))
  })
  it('原话逐字保留，保守语气由代码让位为“建议”', () => {
    const s = stateAt(1)
    expect(jiaWords(s)!.text).toBe(JIA_WORDS)
    const c = draftOf(s, 'v1')!.decisions.find((d) => d.snippet === 'conservative')!
    expect(c).toMatchObject({ strength: 'suggest', by: 'code', overridden: true })
    expect(draftOf(s, 'v1')!.checks.map((x) => x.ok)).toEqual([true, false, true])
    expect(inbox(s, 'yi').map((x) => x.kind)).toContain('override')
  })
  it('乙算完不等于交接闭环，甲重跑通过后才闭环', () => {
    const run = reduce(stateAt(4), { type: 'returnHandoff', as: 'yi' })
    expect(run.cards.find((c) => c.kind === 'handoff')!.result).toContain('等甲更新正文')
    const done = reduce(run, { type: 'rewrite', as: 'jia' })
    expect(done.cards.find((c) => c.kind === 'handoff')!.result).toBe('检验补好了，三条红线都过了')
    expect(draftOf(done, 'v2')!.checks.every((c) => c.ok)).toBe(true)
  })
  it('A/B 两版输入只差一条规范', () => {
    const { a, b } = comparePair(stateAt(6))!
    const diff = a.decisions.filter((d) => b.decisions.find((x) => x.snippet === d.snippet)!.strength !== d.strength)
    expect(diff.map((d) => d.snippet)).toEqual(['conservative'])
    expect(plainText(a.segs)).toContain('呈现显著的倒 U 型关系')
    expect(plainText(b.segs)).toContain('可能存在倒 U 型关系')
    expect(b.checks.every((c) => c.ok)).toBe(true)
    expect(b.adherence).toBe('rejudged')
  })
  it('导师批注逐字入库，重写后补上置信区间', () => {
    const s = stateAt(8)
    expect(piNote(s)!.text).toBe(PI_NOTE)
    expect(plainText(currentDraft(s)!.segs)).toContain(`95% 置信区间为${ARTIFACTS.t3.fields.ciLow.value}至${ARTIFACTS.t3.fields.ciHigh.value}`)
    expect(currentDraft(s)!.checks.every((c) => c.ok)).toBe(true)
  })
  it('选 B 版同样能走到定稿，没录制的批注不改正文', () => {
    let s = reduce(stateAt(6), { type: 'decide', as: 'pi', choice: 'B', note: '把置信区间写上' })
    s = reduce(s, { type: 'applyNote', as: 'jia' })
    s = reduce(s, { type: 'signoff', as: 'pi' })
    expect(s.phase).toBe('final')
    expect(currentDraft(s)!.id).toBe('B')
    expect(s.cards.find((c) => c.kind === 'signoff')!.body).toContain('还没有按它修改')
  })
  it('乙不改判时直接送导师定稿', () => {
    const s = reduce(stateAt(5), { type: 'approveDraft', as: 'yi' })
    expect(inbox(s, 'pi').map((c) => c.kind)).toEqual(['signoff'])
    expect(reduce(s, { type: 'signoff', as: 'pi' }).phase).toBe('final')
  })
  it('裁决后，被采用的分支和保留的分支标得对', () => {
    for (const stage of [7, 8, 9]) {
      const s = stateAt(stage)
      expect(humanCell(s, draftOf(s, 'v2')!).text).toBe('张老师已采用')
      expect(humanCell(s, draftOf(s, 'B')!).text).toBe('保留为分支')
    }
    expect(humanCell(stateAt(9), currentDraft(stateAt(9))!).text).toBe('张老师已定稿')
  })
  it('闭环后没有下一步提示', () => expect(nextStep(stateAt(9))).toBeNull())
})

describe('角色与时机', () => {
  const rejects = (s: AppState, a: Action) => expect(reduce(s, a)).toBe(s)
  it('越权动作不生效', () => {
    rejects(initialState(), { ...say(JIA_WORDS), as: 'yi' } as Action)
    rejects(stateAt(3), { type: 'addUTest', as: 'jia' })
    rejects(stateAt(5), { type: 'rejudge', as: 'jia', snippet: 'conservative', to: 'default', reason: YI_REASON })
    rejects(stateAt(6), { type: 'decide', as: 'yi', choice: 'B', note: '' })
    rejects(stateAt(8), { type: 'signoff', as: 'jia' })
  })
  it('重复点击不会重复生效', () => {
    rejects(stateAt(2), { type: 'draftHandoff', as: 'jia' })
    rejects(stateAt(4), { type: 'runUTest', as: 'yi' })
    rejects(stateAt(7), { type: 'decide', as: 'pi', choice: 'B', note: '' })
  })
  it('没填改判理由、没有录制的改判都不生效', () => {
    rejects(stateAt(5), { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: ' ' })
    rejects(stateAt(5), { type: 'rejudge', as: 'yi', snippet: 'threeLine', to: 'off', reason: 'x' })
  })
})

describe('离线回放不编造', () => {
  it('没录制的原话只给规则结果，不生成段落', () => {
    const s = reduce(initialState(), say('请写得更有文采'))
    expect(s.phase).toBe('unrecorded')
    expect(s.drafts).toHaveLength(0)
    expect(s.utterances.at(-1)!.rule!.every((d) => d.by !== 'llm')).toBe(true)
  })
  it('点掉一个标签就不再命中录制', () => {
    expect(reduce(initialState(), say(JIA_WORDS, detectSlots(JIA_WORDS).slice(1))).phase).toBe('unrecorded')
  })
  it.each([['A', '不要写置信区间'], ['A', '删除置信区间。'], ['B', '删除置信区间。'], ['B', PI_NOTE]] as const)('没录制的批注（%s 版，%s）照样保存，正文不变', (choice, note) => {
    const before = draftOf(stateAt(6), choice === 'A' ? 'v2' : 'B')!
    const s = reduce(reduce(stateAt(6), { type: 'decide', as: 'pi', choice, note }), { type: 'applyNote', as: 'jia' })
    expect(currentDraft(s)).toEqual(before)
    expect(piNote(s)!.text).toBe(note)
  })
  it('源码里没有网络调用', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
    for (const f of walk(join(import.meta.dirname, '../src')))
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\/(?!www\.w3\.org)/)
  })
})

describe('锚点', () => {
  const proposed = reduce(stateAt(6), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
  const card = proposed.cards.find((c) => c.kind === 'anchor')!.id
  it('成员不能直接改锚点，只能提议', () => {
    expect(proposed.anchors.find((a) => a.id === 'sample')!.value).toBe('2011–2022 制造业')
    expect(reduce(proposed, { type: 'decideAnchor', as: 'yi', card, choice: 'approve' })).toBe(proposed)
  })
  it('批准后更新锚点并提醒下游，不自动重跑', () => {
    const s = reduce(proposed, { type: 'decideAnchor', as: 'pi', card, choice: 'approve' })
    expect(s.anchors.find((a) => a.id === 'sample')!.value).toBe('2015–2022 制造业')
    expect(s.drafts).toEqual(proposed.drafts)
    expect(Object.keys(s.anchorStale).sort()).toEqual(['baseline', 'interpret', 'robust', 'utest'])
    expect(nodeStatus(s, s.nodes.find((n) => n.id === 'baseline')!).label).toContain('可能过期')
  })
  it('维持原锚点时什么都不变', () => {
    const s = reduce(proposed, { type: 'decideAnchor', as: 'pi', card, choice: 'keep' })
    expect(s.anchors).toEqual(proposed.anchors)
    expect(s.anchorStale).toEqual({})
  })
  it('原话碰到锚点时保留原话并出冲突卡', () => {
    const s = reduce(initialState(), say('样本改成 2015-2022 再写结论'))
    expect(inbox(s, 'pi')[0]).toMatchObject({ type: 'conflict', kind: 'anchor' })
    expect(s.utterances.at(-1)!.text).toBe('样本改成 2015-2022 再写结论')
    expect(s.anchors).toEqual(initialState().anchors)
  })
})

describe('原话逐字保存', () => {
  it.each(['请重写.', '写得有力！', '  先写结论。\n再写数字。 '])('%j 原样入库', (text) => {
    expect(reduce(initialState(), say(text)).utterances.at(-1)!.text).toBe(text)
  })
  it('改判理由、批注、锚点理由也不动标点', () => {
    const b = reduce(stateAt(5), { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: '太满了.' })
    expect(draftOf(b, 'B')!.decisions.find((d) => d.by === 'human')!.reason).toBe('太满了.')
    expect(piNote(reduce(b, { type: 'decide', as: 'pi', choice: 'B', note: '同意！' }))!.text).toBe('同意！')
    const p = reduce(initialState(), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同.' })
    expect(p.cards.at(-1)!.change!.reason).toBe('口径不同.')
  })
  it('规则理由不替用户编引语', () => {
    const s = reduce(initialState(), say('写得有力！'))
    expect(s.utterances.at(-1)!.rule![0].reason).not.toContain('结论要写得鲜明')
  })
})

describe('代录原话', () => {
  const text = '机制先别写进结论。'
  const s1 = reduce(initialState(), { type: 'relay', as: 'jia', by: 'pi', text, nodeId: 'interpret' })
  const card = s1.cards.at(-1)!
  it('本人确认前不生效，确认后逐字出现在那一步', () => {
    expect(inbox(s1, 'pi').map((c) => c.id)).toEqual([card.id])
    expect(relayedOn(s1, 'interpret')).toEqual([])
    const s2 = reduce(s1, { type: 'resolveCard', as: 'pi', card: card.id, result: '已确认' })
    expect(relayedOn(s2, 'interpret').map((u) => u.text)).toEqual([text])
  })
  it('否认后不生效；别人不能代替确认；不能代录自己', () => {
    expect(relayedOn(reduce(s1, { type: 'resolveCard', as: 'pi', card: card.id, result: '不是原话，未生效' }), 'interpret')).toEqual([])
    expect(reduce(s1, { type: 'resolveCard', as: 'jia', card: card.id, result: '已确认' })).toBe(s1)
    const s0 = initialState()
    expect(reduce(s0, { type: 'relay', as: 'jia', by: 'jia', text, nodeId: 'interpret' })).toBe(s0)
  })
  it('同时有两句待确认时，只确认卡片对应的那句', () => {
    const s = reduce(reduce(initialState(), { type: 'relay', as: 'yi', by: 'jia', text, nodeId: 'lit' }), { type: 'resolveCard', as: 'jia', card: 'c-relay', result: '已确认' })
    expect(relayedOn(s, 'idea')).toHaveLength(1)
    expect(relayedOn(s, 'lit')).toHaveLength(0)
  })
})

describe('岔路不留死结', () => {
  const run = (s: AppState, ...list: Action[]) => list.reduce(reduce, s)
  it('交接草稿没发，乙自己补跑：草稿撤下，定稿后没有残留待办', () => {
    let s = run(stateAt(2), { type: 'addUTest', as: 'yi' }, { type: 'runUTest', as: 'yi' })
    expect(s.cards.some((c) => c.kind === 'handoff')).toBe(false)
    expect(nextStep(s)).toMatchObject({ role: 'jia', text: '用检验结果更新正文' })
    s = run(s, { type: 'rewrite', as: 'jia' }, { type: 'approveDraft', as: 'yi' }, { type: 'signoff', as: 'pi' })
    expect(s.phase).toBe('final')
    expect(reduce(s, { type: 'sendHandoff', as: 'jia' })).toBe(s)
    expect(reduce(s, { type: 'returnHandoff', as: 'yi' })).toBe(s)
    expect(inbox(s, 'jia').filter((c) => c.type === 'handoff')).toEqual([])
  })
  it('乙先加了步骤但没跑，甲仍能发交接卡', () => {
    const s = run(initialState(), { type: 'addUTest', as: 'yi' }, say(JIA_WORDS), { type: 'draftHandoff', as: 'jia' }, { type: 'sendHandoff', as: 'jia' })
    expect(inbox(s, 'yi').map((c) => c.kind)).toContain('handoff')
  })
  it('乙先跑完检验，甲的初稿直接引用表 3，不会 3/3 还被拦', () => {
    const s = run(initialState(), { type: 'addUTest', as: 'yi' }, { type: 'runUTest', as: 'yi' }, say(JIA_WORDS))
    expect(s.phase).toBe('passed')
    expect(s.trace.some((t) => t.detail.includes('缺少检验'))).toBe(false)
    expect(s.now).toBe('周三 16:40')
    expect(run(s, { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: YI_REASON }).phase).toBe('forked')
  })
  it('检验完成后，地图不再说缺检验', () => {
    const s = stateAt(4)
    expect(nodeStatus(s, s.nodes.find((n) => n.id === 'interpret')!)).toMatchObject({ label: '检验已完成，待回传' })
  })
  it('自动补的连线不会成环', () => {
    let s = run(initialState(), { type: 'removeEdge', id: 'e-base-int' }, { type: 'addEdge', source: 'interpret', target: 'baseline' }, { type: 'addUTest', as: 'yi' })
    const hop = (id: string, seen: string[] = []): boolean => seen.includes(id) || s.edges.filter((e) => e.source === id).some((e) => hop(e.target, [...seen, id]))
    expect(s.nodes.some((n) => hop(n.id))).toBe(false)
    s = run(initialState(), { type: 'addUTest', as: 'yi' })
    expect(s.edges.filter((e) => [e.source, e.target].includes('utest'))).toHaveLength(2)
  })
  it('标为待重跑后状态看得见，也能改回', () => {
    const s = run(initialState(), { type: 'resolveCard', as: 'jia', card: 'c-stale', result: RERUN })
    const lit = s.nodes.find((n) => n.id === 'lit')!
    expect(nodeStatus(s, lit).label).toBe('结果要重做')
    expect(nodeStatus(reduce(s, { type: 'settleStale', as: 'jia', id: 'lit' }), lit).label).toBe('已完成')
  })
})

describe('锚点变更和主流程交叉', () => {
  const propose: Action = { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: 'x' }
  const approve = (s: AppState) => reduce(s, { type: 'decideAnchor', as: 'pi', card: s.cards.find((c) => c.kind === 'anchor' && c.status === 'open')!.id, choice: 'approve' })
  const flow = STAGES.slice(1).flatMap((x) => x.actions)
  it.each(STAGES.map((_, i) => i))('第 %i 步批准新样本后，旧结果不能再往下走到定稿；改回后能走完', (stage) => {
    const base = stateAt(stage)
    const open = base.cards.some((c) => c.kind === 'anchor' && c.status === 'open')
    let s = approve(open ? base : reduce(base, propose))
    const end = flow.reduce(reduce, s)
    if (stage < 9) expect(end.phase).not.toBe('final')
    expect(nextStep(end)).toBeNull()
    expect(end.drafts).toEqual(s.drafts)
    s = reduce(end, { type: 'restoreAnchors', as: 'pi' })
    expect(s.anchorStale).toEqual({})
    expect(s.cards.filter((c) => c.kind === 'stale' && c.status === 'open').map((c) => c.nodeId)).toEqual(['lit'])
    expect(flow.reduce(reduce, s).phase).toBe('final')
  })
  it('锚点过期的结果不能靠“核对过”放行', () => {
    const s = approve(reduce(stateAt(5), propose))
    const card = s.cards.find((c) => c.kind === 'stale' && c.nodeId === 'utest')!.id
    expect(reduce(s, { type: 'resolveCard', as: 'yi', card, result: '看过了，不用改' })).toBe(s)
    expect(reduce(s, { type: 'resolveCard', as: 'yi', card, result: RERUN }).anchorStale.utest).toBe('rerun')
  })
  it('甲改口只留最后一张冲突卡；批准后别人的旧提议作废', () => {
    let s = reduce(reduce(initialState(), say('改为2015-2022')), say('改为2016-2022'))
    expect(inbox(s, 'pi').map((c) => c.change!.after)).toEqual(['2016–2022 制造业'])
    s = reduce(initialState(), propose)
    s = reduce(s, say('改为2016-2022'))
    expect(inbox(s, 'pi')).toHaveLength(2)
    s = approve(s)
    expect(inbox(s, 'pi')).toHaveLength(0)
    expect(s.cards.filter((c) => c.kind === 'stale' && c.nodeId === 'baseline')).toHaveLength(1)
  })
})

describe('地图编辑', () => {
  it('拒绝会成环的连线', () => {
    const s = initialState()
    expect(reduce(s, { type: 'addEdge', source: 'robust', target: 'baseline' })).toBe(s)
    expect(reduce(s, { type: 'addEdge', source: 'robust', target: 'interpret' }).edges).toHaveLength(s.edges.length + 1)
  })
  it('只能删自己新增的步骤，连线一起删', () => {
    const s = reduce(initialState(), { type: 'addNode', as: 'jia', title: '异质性分析', zone: 'verify' })
    const id = s.nodes.at(-1)!.id
    expect(reduce(s, { type: 'removeNode', as: 'yi', id })).toBe(s)
    expect(reduce(s, { type: 'removeNode', as: 'jia', id: 'interpret' })).toBe(s)
    expect(reduce(s, { type: 'removeNode', as: 'jia', id }).edges).toEqual(initialState().edges)
  })
})

it('规范片段的覆盖与改判次数随动作变化', () => {
  expect(snippetStats(stateAt(0), 'conservative')).toEqual({ overridden: 0, rejudged: 0 })
  expect(snippetStats(stateAt(6), 'conservative')).toEqual({ overridden: 1, rejudged: 1 })
})
