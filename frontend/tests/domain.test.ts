import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkAdherence, plainText, runRedlines } from '../src/domain/checks'
import { ARTIFACTS, U, U_ESTIMATE, uTest } from '../src/domain/stats'
import {
  STAGES, comparePair, currentDraft, draftOf, humanCell, inbox, initialState, jiaWords, nextStep, nodeStatus, piNote, reduce, snippetStats, stageOf, stateAt,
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
    expect(run.cards.find((c) => c.kind === 'handoff')!.result).toContain('等甲重跑')
    const done = reduce(run, { type: 'rewrite', as: 'jia' })
    expect(done.cards.find((c) => c.kind === 'handoff')!.result).toBe('已闭环，红线 3/3')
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
  it('选 B 版同样能走到定稿', () => {
    let s = reduce(stateAt(6), { type: 'decide', as: 'pi', choice: 'B', note: '把置信区间写上' })
    s = reduce(s, { type: 'applyNote', as: 'jia' })
    s = reduce(s, { type: 'signoff', as: 'pi' })
    expect(s.phase).toBe('final')
    expect(currentDraft(s)!.branch).toBe('B')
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
    expect(s.ruleDecisions!.every((d) => d.by !== 'llm')).toBe(true)
  })
  it('点掉一个标签就不再命中录制', () => {
    expect(reduce(initialState(), say(JIA_WORDS, detectSlots(JIA_WORDS).slice(1))).phase).toBe('unrecorded')
  })
  it('没录制的批注照样保存，正文不变', () => {
    const s = reduce(reduce(stateAt(6), { type: 'decide', as: 'pi', choice: 'A', note: '不要写置信区间' }), { type: 'applyNote', as: 'jia' })
    expect(s.adopted).toBe('v2')
    expect(piNote(s)!.text).toBe('不要写置信区间')
  })
  it('源码里没有网络调用', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
    for (const f of walk(join(import.meta.dirname, '../src')))
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\/(?!www\.w3\.org)/)
  })
})

describe('锚点', () => {
  const proposed = stateAt(6)
  const card = proposed.cards.find((c) => c.kind === 'anchor')!.id
  it('成员不能直接改锚点，只能提议', () => {
    expect(proposed.anchors.find((a) => a.id === 'sample')!.value).toBe('2011–2022 制造业')
    expect(reduce(proposed, { type: 'decideAnchor', as: 'yi', card, choice: 'approve' })).toBe(proposed)
  })
  it('批准后更新锚点并提醒下游，不自动重跑', () => {
    const s = reduce(proposed, { type: 'decideAnchor', as: 'pi', card, choice: 'approve' })
    expect(s.anchors.find((a) => a.id === 'sample')!.value).toBe('2015–2022 制造业')
    expect(s.drafts).toEqual(proposed.drafts)
    expect(s.stale).toEqual(expect.arrayContaining(['baseline', 'robust', 'utest', 'interpret']))
    expect(nodeStatus(s, s.nodes.find((n) => n.id === 'baseline')!).label).toContain('可能过期')
  })
  it('维持原锚点时什么都不变', () => {
    const s = reduce(proposed, { type: 'decideAnchor', as: 'pi', card, choice: 'keep' })
    expect(s.anchors).toEqual(proposed.anchors)
    expect(s.stale).toEqual(proposed.stale)
  })
  it('原话碰到锚点时保留原话并出冲突卡', () => {
    const s = reduce(initialState(), say('样本改成 2015-2022 再写结论'))
    expect(inbox(s, 'pi')[0]).toMatchObject({ type: 'conflict', kind: 'anchor' })
    expect(s.utterances.at(-1)!.text).toBe('样本改成 2015-2022 再写结论')
    expect(s.anchors).toEqual(initialState().anchors)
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
  expect(snippetStats(stateAt(0), 'conservative')).toEqual({ overridden: 1, rejudged: 0 })
  expect(snippetStats(stateAt(6), 'conservative')).toEqual({ overridden: 2, rejudged: 1 })
})
