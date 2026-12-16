import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkAdherence, plainText, runRedlines } from '../src/domain/checks'
import { ARTIFACTS, U, U_ESTIMATE, uTest } from '../src/domain/stats'
import {
  RERUN, STAGES, comparePair, currentDraft, draftOf, humanCell, inbox, initialState, jiaWords, nextStep, nodeStatus, piNote, reduce, shortTitle, snippetStats, stageOf, stateAt, usesAnchors,
} from '../src/domain/state'
import { asks } from '../src/domain/asks'
import { threads } from '../src/domain/feed'
import { queueOf } from '../src/domain/team'
import { JIA_WORDS, PI_NOTE, YI_REASON, detectAnchorWish, detectSlots } from '../src/replay/fakeAi'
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
    // 只是告诉乙一声，不出要处理的卡片
    expect(inbox(s, 'yi')).toEqual([])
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
    // 唯一放行：askRemote.ts 是在线问答桥接（只走同源相对路径，后端没起就静默退回离线演示）
    const BRIDGE = join(import.meta.dirname, '../src/askRemote.ts')
    for (const f of walk(join(import.meta.dirname, '../src'))) {
      if (f === BRIDGE) continue
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\/(?!www\.w3\.org)/)
    }
    // 桥接文件本身也不许出现绝对地址，只能走同源 /api 相对路径
    expect(readFileSync(BRIDGE, 'utf8')).not.toMatch(/XMLHttpRequest|WebSocket|EventSource|https?:\/\/(?!www\.w3\.org)/)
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

describe('研究地图只看不改', () => {
  const branch = (s: AppState) => { const p = reduce(s, { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: 'x' }); return reduce(p, { type: 'decideAnchor', as: 'pi', card: p.cards.at(-1)!.id, choice: 'parallel' }) }
  it('步骤只会因为进度变多：补检验、张老师另开支线', () => {
    const ids = STAGES.map((_, i) => stateAt(i).nodes.length)
    expect(ids).toEqual([5, 5, 5, 5, 6, 6, 6, 6, 6, 6])
    const s = branch(initialState())
    expect(s.nodes.at(-1)).toMatchObject({ title: '支线：2015–2022 制造业', owner: 'yi', side: expect.stringContaining('把主样本换成“2015–2022 制造业”') })
    expect(s.edges.at(-1)).toMatchObject({ source: 'robust', target: s.nodes.at(-1)!.id })
  })
  it('支线不装作会跑完：写明排着、没有录制；两条支线不叠在一起', () => {
    let s = branch(initialState())
    expect(nodeStatus(s, s.nodes.at(-1)!)).toMatchObject({ label: '排队中', desc: '演示版没有录制，跑不出结果' })
    expect(queueOf(s, 'stat').at(-1)).toMatchObject({ from: 'pi', state: 'wait' })
    s = branch(s)
    const at = s.nodes.filter((n) => n.side).map((n) => `${n.x},${n.y}`)
    expect(new Set(at).size).toBe(2)
  })
  it('要重做的步骤，在消息里说“改好了”，地图自己更新', () => {
    const s = reduce(initialState(), { type: 'resolveCard', as: 'jia', card: 'c-stale', result: RERUN })
    const q = asks(s, 'jia').find((a) => a.id === 'redo-lit')!
    expect(threads(s, 'jia').find((t) => t.key === 'stat')!.posts.some((p) => p.ask?.id === q.id)).toBe(true)
    const n = reduce(s, q.options[0].run('')[0])
    expect(nodeStatus(n, n.nodes.find((x) => x.id === 'lit')!).label).toBe('已完成')
    expect(asks(n, 'jia').some((a) => a.id === 'redo-lit')).toBe(false)
  })
  it('张老师派的任务，同学让 Bot 开工后自动多一步；老师的原话一字不改；说做完了就标完成', () => {
    const text = '补一张描述统计表，周四要。'
    let s = reduce(initialState(), { type: 'assign', as: 'pi', to: 'yi', text })
    const id = s.messages.at(-1)!.id
    expect(s.nodes).toHaveLength(5)
    expect(reduce(s, { type: 'startTask', as: 'jia', id })).toBe(s)
    s = reduce(s, { type: 'startTask', as: 'yi', id })
    const n = s.nodes.at(-1)!
    expect(n).toMatchObject({ title: '补一张描述统计表', owner: 'yi', task: id })
    expect(s.messages.find((m) => m.nodeId === n.id)!.text).toBe(text)
    expect(nodeStatus(s, n).label).toBe('排队中')
    expect(queueOf(s, 'stat').some((x) => x.what === n.title)).toBe(true)
    expect(reduce(s, { type: 'startTask', as: 'yi', id })).toBe(s)
    s = reduce(s, { type: 'finishTask', as: 'yi', id })
    expect(nodeStatus(s, n)).toMatchObject({ label: '已完成', desc: '乙说做完了' })
    expect(queueOf(s, 'stat').some((x) => x.what === n.title)).toBe(false)
  })
  it('步骤名去掉编号，小数点不断句，不会变成“1”或空白', () => {
    expect(shortTitle('1. 按企业规模分组回归，2. 画边际效应图')).toBe('按企业规模分组回归')
    expect(shortTitle('2.5% 缩尾后再跑一遍')).toBe('2.5% 缩尾后再跑一遍')
    expect(shortTitle('U.S. 样本也跑一下')).toBe('U.S. 样本也跑一下')
    expect(shortTitle('。先做异质性')).toBe('先做异质性')
    for (const x of ['1', '...', '（1）', '。']) expect(shortTitle(x), x).not.toBe('')
  })
  it('想法公开、试试看、再公开，地图上谁也不压住谁，也不往右撑宽', () => {
    let s = initialState()
    for (const t of ['先看补贴的作用', '再看地区差别']) { s = reduce(s, { type: 'ideaAdd', as: 'jia', text: t }); s = reduce(s, { type: 'ideaShare', as: 'jia', id: s.ideas.at(-1)!.id }) }
    s = reduce(s, { type: 'ideaTry', as: 'pi', id: s.ideas.at(-2)!.id })
    for (const t of ['试试分行业', '换个测度', '看国企']) { s = reduce(s, { type: 'ideaAdd', as: 'yi', text: t }); s = reduce(s, { type: 'ideaShare', as: 'yi', id: s.ideas.at(-1)!.id }) }
    for (const a of s.nodes) for (const b of s.nodes) if (a !== b) expect(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 110, `${a.title} ${b.title}`).toBe(true)
    expect(Math.max(...s.nodes.map((n) => n.x))).toBe(556)
  })
  it('改了两个锚点再改回一个：提醒里写的是还没改回来的那个；一次全改回，不会多发“改了”', () => {
    const set = (s: AppState, anchor: 'sample' | 'measure', value: string) => reduce(s, { type: 'changeAnchor', as: 'pi', anchor, value, reason: '' })
    let s = set(set(stateAt(6), 'sample', '2015–2022 制造业'), 'measure', '数字金融指数')
    const open = () => s.cards.filter((c) => c.kind === 'stale' && c.change && c.status === 'open').map((c) => c.title)
    expect(open().every((t) => t.startsWith('核心测度、主样本改了'))).toBe(true)
    s = set(s, 'sample', '2011–2022 制造业')
    expect(open().length).toBeGreaterThan(0)
    expect(open().every((t) => t.startsWith('核心测度改了'))).toBe(true)
    const n = s.cards.length
    s = reduce(s, { type: 'restoreAnchors', as: 'pi' })
    expect(s.cards.length).toBe(n)
    expect(open()).toEqual([])
  })
  it('批准锚点提议前，列出哪几步作废；提议改回原值，就说旧结果能接着用', () => {
    const card = (s: AppState, value: string) => { const p = reduce(s, { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value, reason: 'x' }); return asks(p, 'pi').find((a) => a.urgent)!.permit!.affects }
    expect(card(stateAt(5), '2015–2022 制造业')).toContain('这 4 步的结果作废，要重新算：基准面板回归、稳健性检验')
    expect(card(reduce(stateAt(5), { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' }), '2011–2022 制造业')).toContain('旧结果能接着用')
  })
  it('本来就在地图上的任务，不会再多出一步', () => {
    const s = initialState()
    expect(reduce(s, { type: 'startTask', as: 'jia', id: 'm1' })).toBe(s)
  })
  it('张老师自己改锚点：立即生效，用到它的步骤作废并通知负责人，别人的旧提议作废；能改回来', () => {
    const before = reduce(stateAt(6), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2016–2022 制造业', reason: 'x' })
    const change: Action = { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' }
    expect(reduce(before, { ...change, as: 'yi' })).toBe(before)
    const s = reduce(before, change)
    expect(s.anchors.find((a) => a.id === 'sample')!.value).toBe('2015–2022 制造业')
    // 界面上列出的，和真正作废的是同一批
    expect(Object.keys(s.anchorStale).sort()).toEqual(usesAnchors(before).map((n) => n.id).sort())
    expect(inbox(s, 'pi').some((c) => c.kind === 'anchor')).toBe(false)
    expect(threads(s, 'pi').some((t) => t.key === 'pi')).toBe(false)
    expect(threads(s, 'yi').find((t) => t.key === 'pi')!.posts.some((p) => p.text.includes('旧结果先别用'))).toBe(true)
    expect(nextStep(s)).toBeNull()
    expect(nextStep(reduce(s, { ...change, value: '2011–2022 制造业' }))).not.toBeNull()
  })
  it('跟总管说想改哪个锚点，听得出来；问问题和普通要求不算', () => {
    const { anchors } = initialState()
    expect(detectAnchorWish('我想改核心测度', anchors)).toEqual({ id: 'measure' })
    expect(detectAnchorWish('主样本换成 2015–2022 年吧', anchors)).toEqual({ id: 'sample', value: '2015–2022 制造业' })
    expect(detectAnchorWish('锚点要调整一下', anchors)).toEqual({ id: 'sample' })
    for (const x of ['结论写得鲜明', '2012–2018 的政策背景也写一句', '改一下第二句', '主样本不改，文字短一点', '锚点不要改，直接写', '换一种方式写研究问题', '先交代研究问题，再换一段讲结果']) expect(detectAnchorWish(x, anchors), x).toBeNull()
  })
})

it('规范片段的覆盖与改判次数随动作变化', () => {
  expect(snippetStats(stateAt(0), 'conservative')).toEqual({ overridden: 0, rejudged: 0 })
  expect(snippetStats(stateAt(6), 'conservative')).toEqual({ overridden: 1, rejudged: 1 })
})
