import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkAdherence, plainText, runRedlines } from '../src/domain/checks'
import { ARTIFACTS, U, U_ESTIMATE, uTest } from '../src/domain/stats'
import {
  OLD, RERUN, STAGES, autoStep, changedAnchor, comparePair, currentDraft, draftName, draftOf, inbox, initialState, jiaWords, lacksOf, nodeStatus, phaseOf, piNote, reduce, shortTitle, snippetStats, stageOf, stateAt, usesAnchors,
} from '../src/domain/state'
import { asks } from '../src/domain/asks'
import { fateOf, runs } from '../src/domain/runs'
import { threads } from '../src/domain/feed'
import { queueOf } from '../src/domain/team'
import { JIA_WORDS, PI_NOTE, YI_REASON, detectAnchorWish, detectSlots, replayWrite } from '../src/replay/fakeAi'
import type { Action } from '../src/domain/state'
import type { AppState } from '../src/domain/types'

const say = (text: string, slots = detectSlots(text)): Action => ({ type: 'say', as: 'jia', text, slots })
const run = (s: AppState, ...list: Action[]) => list.reduce(reduce, s)
/** 总管自己接着做，做到没事可做 */
const settle = (s: AppState): AppState => { const step = autoStep(s); return step ? settle(reduce(s, { type: 'auto', step })) : s }
const note = (text: string): Action => ({ type: 'note', as: 'pi', text })
const another: Action = { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: YI_REASON }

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
  it('甲说一句，后面都是总管自己接着派：补检验、写第二稿，谁都没点；初稿留着', () => {
    const s = settle(reduce(initialState(), say(JIA_WORDS)))
    expect(s.drafts.map((d) => [d.id, d.checks.every((c) => c.ok)])).toEqual([['v1', false], ['v2', true]])
    expect(s.tested).toBe(true)
    // 乙没点过任何东西，照实标着
    expect(s.looked).toBe(false)
    expect(lacksOf(s, currentDraft(s)!)).toEqual(['表 3 乙还没看过'])
    expect(s.trace.filter((e) => e.id.length > 2 && e.by && e.by !== 'jia' && e.node !== 'baseline')).toEqual([])
    expect(autoStep(s)).toBeNull()
  })
  it('总管只做轮到的那一步：别的窗口先做完了，这边再来一次不会重复', () => {
    const s = stateAt(2)
    expect(reduce(s, { type: 'auto', step: 'test' })).toBe(s)
    expect(reduce(s, { type: 'auto', step: 'note' })).toBe(s)
  })
  it('A/B 两版输入只差一条规范', () => {
    const { a, b } = comparePair(stateAt(4))!
    const diff = a.decisions.filter((d) => b.decisions.find((x) => x.snippet === d.snippet)!.strength !== d.strength)
    expect(diff.map((d) => d.snippet)).toEqual(['conservative'])
    expect(plainText(a.segs)).toContain('呈现显著的倒 U 型关系')
    expect(plainText(b.segs)).toContain('可能存在倒 U 型关系')
    expect(b.checks.every((c) => c.ok)).toBe(true)
    expect(b.adherence).toBe('rejudged')
  })
  it('张老师写了批注就自动改：逐字入库，新的一稿补上置信区间，上一稿不动', () => {
    const before = stateAt(5)
    expect(autoStep(before)).toBe('note')
    const s = stateAt(6)
    expect(piNote(s)!.text).toBe(PI_NOTE)
    expect(plainText(currentDraft(s)!.segs)).toContain(`95% 置信区间为${ARTIFACTS.t3.fields.ciLow.value}至${ARTIFACTS.t3.fields.ciHigh.value}`)
    expect(currentDraft(s)!.checks.every((c) => c.ok)).toBe(true)
    expect(draftOf(s, 'v2')).toEqual(draftOf(before, 'v2'))
  })
  it('选 B 版同样能定稿；没录制的批注照实说没改', () => {
    let s = run(stateAt(4), { type: 'decide', as: 'pi', choice: 'B' }, note('把置信区间写上'))
    expect(autoStep(s)).toBeNull()
    expect(lacksOf(s, currentDraft(s)!)).toContain('最近一条批注还没改进去')
    s = reduce(s, { type: 'signoff', as: 'pi' })
    expect([phaseOf(s), currentDraft(s)!.id]).toEqual(['final', 'B'])
    expect(s.trace.at(-1)!.detail).toContain('批注还没改进去')
  })
  it('每一稿后来怎样了，说的都是真的', () => {
    const fate = (s: AppState, id: string) => fateOf(s, runs(s).find((r) => r.id === `r-w-${id}`)!)
    expect(fate(stateAt(3), 'v1')).toBe('补上检验以后，写了第二稿，这一稿留着')
    expect(fate(stateAt(6), 'B')).toBe('张老师用了 A 版，这一版留着')
    expect(fate(stateAt(7), 'v3')).toBe('张老师用它定了稿')
  })
})

describe('什么时候都能往下走', () => {
  const finish: Action = { type: 'signoff', as: 'pi' }
  it.each(STAGES.slice(1).map((_, i) => i + 1))('第 %i 步：有稿子，张老师就能定稿；没过的几条照实列出来', (i) => {
    const s = stateAt(i)
    const d = currentDraft(s)!
    const done = i === 7 ? s : reduce(s, finish)
    expect(phaseOf(done)).toBe('final')
    if (i < 7) expect(done.trace.at(-1)!.detail).toBe(lacksOf(s, d).join('，'))
    expect(lacksOf(s, d).some((x) => x.includes('强论断必须有检验'))).toBe(i < 3 || d.id === 'v1')
  })
  it('定了初稿，检验照样补，补完另写一稿；初稿的定稿留着，能再定一次', () => {
    const early = reduce(stateAt(1), finish)
    expect(autoStep(early)).toBe('test')
    const s = settle(early)
    expect([s.final, currentDraft(s)!.id, phaseOf(s)]).toEqual(['v1', 'v2', 'ready'])
    const again = reduce(s, finish)
    expect([again.final, phaseOf(again)]).toEqual(['v2', 'final'])
    expect(again.trace.filter((e) => e.kind === 'final').map((e) => e.draft)).toEqual(['v1', 'v2'])
  })
  it('定稿以后，三个人都还能改：另存一稿，旧定稿留着', () => {
    const base = reduce(stateAt(3), finish)
    const old = draftOf(base, 'v2')
    const pi = settle(reduce(base, note(PI_NOTE)))
    expect([currentDraft(pi)!.id, pi.final, phaseOf(pi) === 'final']).toEqual(['v3', 'v2', false])
    const yi = reduce(base, another)
    expect([phaseOf(yi), yi.final]).toEqual(['forked', 'v2'])
    const jia = settle(reduce(base, say(JIA_WORDS)))
    expect([currentDraft(jia)!.id, phaseOf(jia)]).toEqual(['v3', 'ready'])
    for (const s of [pi, yi, jia]) expect(draftOf(s, 'v2')).toEqual(old)
  })
  it('张老师选完还能换；甲说了新的，就回到没选，等他再选', () => {
    let s = run(stateAt(4), { type: 'decide', as: 'pi', choice: 'B' }, { type: 'decide', as: 'pi', choice: 'A' })
    expect(currentDraft(s)!.id).toBe('v2')
    s = reduce(s, say(JIA_WORDS))
    expect([s.adopted, phaseOf(s), s.drafts.map((d) => d.id)]).toEqual([null, 'forked', ['v1', 'v2', 'B', 'v3']])
  })
  it('没写理由也能要求另写、能提议改锚点', () => {
    const s = reduce(stateAt(3), { ...another, reason: ' ' } as Action)
    expect(draftOf(s, 'B')!.decisions.find((d) => d.by === 'human')!.reason).toBe('乙要求的，没写理由')
    const p = reduce(initialState(), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '' })
    expect(inbox(p, 'pi').map((c) => c.change!.after)).toEqual(['2015–2022 制造业'])
    expect(p.utterances).toEqual(initialState().utterances)
  })
  it('同一个锚点，甲和乙能各提各的；一样的不重复提', () => {
    const p = (as: 'jia' | 'yi', value: string): Action => ({ type: 'proposeAnchor', as, anchor: 'sample', value, reason: 'x' })
    const s = run(initialState(), p('yi', '2015–2022 制造业'), p('jia', '2016–2022 制造业'))
    expect(inbox(s, 'pi')).toHaveLength(2)
    expect(reduce(s, p('yi', '2015–2022 制造业'))).toBe(s)
  })
  it('Codex 写的也能存成一稿，检查照做，不会触发录好的补检验', () => {
    const segs = ['数字经济呈现显著的倒 U 型关系，系数为 0.5。']
    const s = reduce(initialState(), { type: 'keep', as: 'jia', segs })
    expect(s.drafts.at(-1)).toMatchObject({ id: 'v1', cause: 'codex', segs })
    expect(lacksOf(s, currentDraft(s)!)).toEqual(['没过「数字必须有出处」', '没过「强论断必须有检验」'])
    expect(autoStep(s)).toBeNull()
    expect(reduce(s, { type: 'keep', as: 'jia', segs })).toBe(s)
    expect(draftName('v11')).toBe('第11稿')
  })
})

describe('角色与时机', () => {
  const rejects = (s: AppState, a: Action) => expect(reduce(s, a)).toBe(s)
  it('冒充别人的动作不生效', () => {
    rejects(initialState(), { ...say(JIA_WORDS), as: 'yi' } as Action)
    rejects(stateAt(3), { ...another, as: 'jia' } as Action)
    rejects(stateAt(3), { type: 'looked', as: 'jia' })
    rejects(stateAt(4), { type: 'decide', as: 'yi', choice: 'B' })
    rejects(stateAt(3), { ...note('x'), as: 'jia' } as Action)
    for (const as of ['jia', 'yi'] as const) rejects(stateAt(6), { type: 'signoff', as })
  })
  it('重复点击不会重复生效', () => {
    rejects(stateAt(7), { type: 'signoff', as: 'pi' })
    rejects(stateAt(4), another)
    rejects(stateAt(6), { type: 'decide', as: 'pi', choice: 'A' })
    const s = reduce(stateAt(3), { type: 'looked', as: 'yi' })
    rejects(s, { type: 'looked', as: 'yi' })
  })
  it('没有东西可交的不算：还没有稿子、空话、没有录制的改判', () => {
    rejects(initialState(), { type: 'signoff', as: 'pi' })
    rejects(initialState(), note(PI_NOTE))
    rejects(stateAt(3), note(' '))
    rejects(stateAt(3), { type: 'rejudge', as: 'yi', snippet: 'threeLine', to: 'off', reason: 'x' })
  })
})

describe('离线回放不编造', () => {
  it('没录制的原话只给规则结果，不生成段落', () => {
    const s = reduce(initialState(), say('请写得更有文采'))
    expect(s.utterances.at(-1)!.outcome).toBe('unrecorded')
    expect(s.drafts).toHaveLength(0)
    expect(autoStep(s)).toBeNull()
    expect(s.utterances.at(-1)!.rule!.every((d) => d.by !== 'llm')).toBe(true)
  })
  it('点掉一个标签就不再命中录制', () => {
    expect(reduce(initialState(), say(JIA_WORDS, detectSlots(JIA_WORDS).slice(1))).drafts).toEqual([])
  })
  it('有了稿子以后，甲说没录制的话：照实说没写出来，已有的稿子和定稿都不动', () => {
    for (const i of [3, 7]) {
      const s = reduce(stateAt(i), say('开头再直接一点'))
      expect([s.drafts, s.adopted, s.final]).toEqual([stateAt(i).drafts, stateAt(i).adopted, stateAt(i).final])
      expect(runs(s).find((r) => r.id.startsWith('r-rule-'))!.line).toContain('没有写出正文')
    }
  })
  it.each([['A', '不要写置信区间'], ['A', '删除置信区间。'], ['B', '删除置信区间。'], ['B', PI_NOTE]] as const)('没录制的批注（%s 版，%s）照样保存，正文不变', (choice, note) => {
    const before = draftOf(stateAt(4), choice === 'A' ? 'v2' : 'B')!
    const s = settle(run(stateAt(4), { type: 'decide', as: 'pi', choice }, { type: 'note', as: 'pi', text: note }))
    expect(currentDraft(s)).toEqual(before)
    expect(piNote(s)!.text).toBe(note)
  })
  it('src 里没有网络调用，只有填 key 那一处能找本机后端', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
    for (const f of walk(join(import.meta.dirname, '../src')).filter((x) => /\.(tsx?|css)$/.test(x)))
      expect(readFileSync(f, 'utf8').replace(f.endsWith('KeyCard.tsx') ? 'await fetch(`/api/key?as=${as}`,' : '\0', ''), f).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|https?:\/\/(?!www\.w3\.org|schemas\.openxmlformats\.org|x\/)/)
  })
  it('联网只在 api.ts：只找 /api/ 开头的本机地址，只有 store.tsx 引用它；没接上就全部退回录制', () => {
    const root = join(import.meta.dirname, '..')
    const api = readFileSync(join(root, 'api.ts'), 'utf8')
    const calls = [...api.matchAll(/(?:fetch|EventSource)\(([^,)]*)/g)].map((m) => m[1])
    // load 取的是全组资料，或者随页面带着的录制，地址都不是人写的
    expect(calls).toHaveLength(4)
    for (const c of calls) expect(c).toMatch(/^`\/api\/|^src$/)
    expect(api).not.toMatch(/https?:|WebSocket|XMLHttpRequest|localStorage/)
    const users = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && /from '(\.\.\/)+api'/.test(readFileSync(join(root, 'src', f), 'utf8')))
    expect(users).toEqual(['store.tsx'])
  })
})

describe('锚点', () => {
  const proposed = reduce(stateAt(4), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同' })
  const card = proposed.cards.find((c) => c.kind === 'anchor')!.id
  it('成员不能直接改锚点，只能提议', () => {
    expect(proposed.anchors.find((a) => a.id === 'sample')!.value).toBe('2011–2022 制造业')
    expect(reduce(proposed, { type: 'decideAnchor', as: 'yi', card, choice: 'approve' })).toBe(proposed)
  })
  it('批准后更新锚点，下游标上“按旧锚点算的”，稿子一个字不动', () => {
    const s = reduce(proposed, { type: 'decideAnchor', as: 'pi', card, choice: 'approve' })
    expect(s.anchors.find((a) => a.id === 'sample')!.value).toBe('2015–2022 制造业')
    expect(s.drafts).toEqual(proposed.drafts)
    expect(Object.keys(s.anchorStale).sort()).toEqual(['baseline', 'interpret', 'robust', 'utest'])
    expect(nodeStatus(s, s.nodes.find((n) => n.id === 'baseline')!)).toMatchObject({ label: OLD, desc: '表 2，两套算法结果一致' })
  })
  it('维持原锚点时什么都不变', () => {
    const s = reduce(proposed, { type: 'decideAnchor', as: 'pi', card, choice: 'keep' })
    expect(s.anchors).toEqual(proposed.anchors)
    expect(s.anchorStale).toEqual({})
  })
  it('原话和锚点对不上：照记、照走，只提醒张老师，锚点不动', () => {
    const s = reduce(stateAt(3), say('样本改成 2015-2022 再写结论'))
    expect(inbox(s, 'pi')[0]).toMatchObject({ kind: 'anchor', said: true })
    expect(s.utterances.at(-1)).toMatchObject({ text: '样本改成 2015-2022 再写结论', clash: true })
    expect([s.anchors, s.drafts]).toEqual([stateAt(3).anchors, stateAt(3).drafts])
  })
})

describe('原话逐字保存', () => {
  it.each(['请重写.', '写得有力！', '  先写结论。\n再写数字。 '])('%j 原样入库', (text) => {
    expect(reduce(initialState(), say(text)).utterances.at(-1)!.text).toBe(text)
  })
  it('改判理由、批注、锚点理由也不动标点', () => {
    const b = reduce(stateAt(3), { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: '太满了.' })
    expect(draftOf(b, 'B')!.decisions.find((d) => d.by === 'human')!.reason).toBe('太满了.')
    expect(piNote(reduce(b, note('同意！')))!.text).toBe('同意！')
    const p = reduce(initialState(), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2015–2022 制造业', reason: '口径不同.' })
    expect(p.cards.at(-1)!.change!.reason).toBe('口径不同.')
  })
  it('规则理由不替用户编引语', () => {
    const s = reduce(initialState(), say('写得有力！'))
    expect(s.utterances.at(-1)!.rule![0].reason).not.toContain('结论要写得鲜明')
  })
})

describe('岔路不留死结', () => {
  it('补检验的时候，甲又说了别的：检验接着补，第二稿照原来那句写', () => {
    const s = settle(reduce(stateAt(1), say('写得更有文采')))
    expect(s.drafts.map((d) => d.id)).toEqual(['v1', 'v2'])
    expect(draftOf(s, 'v2')!.said).toBe(draftOf(s, 'v1')!.said)
  })
  it('检验已经有了再说那句，直接引用表 3，不会再补一遍', () => {
    const s = reduce(stateAt(2), say(JIA_WORDS))
    expect(currentDraft(s)!.checks.every((c) => c.ok)).toBe(true)
    expect(autoStep(s)).toBeNull()
    expect(phaseOf(reduce(s, another))).toBe('forked')
  })
  it('地图上说的和真的一样：缺检验时说在补，补完说表 3 有了', () => {
    const at = (i: number) => nodeStatus(stateAt(i), stateAt(i).nodes.find((n) => n.id === 'interpret')!).desc
    expect([at(1), at(2), at(3)]).toEqual(['有一句还没有检验，正在补', '表 3 有了，正在写新的一稿', '还没定稿'])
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
  it.each(STAGES.map((_, i) => i))('第 %i 步批准新样本后，十几种动作照样能走到定稿，旧结果标着“按旧锚点算的”；改回来就不标了', (stage) => {
    const s = approve(reduce(stateAt(stage), propose))
    const end = flow.reduce(reduce, s)
    expect(phaseOf(end)).toBe('final')
    expect(currentDraft(end)!.segs).toEqual(currentDraft(stateAt(7))!.segs)
    expect(lacksOf(end, currentDraft(end)!)).toContain(OLD)
    if (stage < 7) expect(end.trace.findLast((e) => e.kind === 'final')!.detail).toContain(OLD)
    const back = reduce(end, { type: 'restoreAnchors', as: 'pi' })
    expect([changedAnchor(back), back.anchorStale, lacksOf(back, currentDraft(back)!).includes(OLD)]).toEqual([undefined, {}, false])
    expect(back.cards.filter((c) => c.kind === 'stale' && c.status === 'open').map((c) => c.nodeId)).toEqual(['lit'])
  })
  it('负责人说“看过了，接着用”就收下，留一条记录；说要重做也行', () => {
    const s = approve(reduce(stateAt(3), propose))
    const card = s.cards.find((c) => c.kind === 'stale' && c.nodeId === 'utest')!.id
    const keep = reduce(s, { type: 'resolveCard', as: 'yi', card, result: '看过了，接着用' })
    expect(keep.anchorStale.utest).toBeUndefined()
    expect(keep.trace.at(-1)).toMatchObject({ by: 'yi', title: '看过了，旧结果接着用' })
    expect(reduce(s, { type: 'resolveCard', as: 'yi', card, result: RERUN }).anchorStale.utest).toBe('rerun')
  })
  it('甲改口只留最后一张冲突卡；批准后别人的旧提议收掉', () => {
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
    expect(ids).toEqual([5, 5, 6, 6, 6, 6, 6, 6])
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
    let s = set(set(stateAt(4), 'sample', '2015–2022 制造业'), 'measure', '数字金融指数')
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
  it('批准锚点提议前，列出哪几步要重算；提议改回原值，就说不用标了', () => {
    const card = (s: AppState, value: string) => { const p = reduce(s, { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value, reason: 'x' }); return asks(p, 'pi').find((a) => a.urgent)!.permit!.affects }
    expect(card(stateAt(3), '2015–2022 制造业')).toMatch(/^这 4 步要重算.*：基准面板回归、稳健性检验、结果解读与成文、倒 U 型检验$/)
    expect(card(reduce(stateAt(3), { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' }), '2011–2022 制造业')).toContain('这是原来的锚点')
  })
  it('本来就在地图上的任务，不会再多出一步', () => {
    const s = initialState()
    expect(reduce(s, { type: 'startTask', as: 'jia', id: 'm1' })).toBe(s)
  })
  it('张老师自己改锚点：立即生效，用到它的步骤标出来并通知负责人，别人的旧提议收掉；能改回来', () => {
    const before = reduce(stateAt(4), { type: 'proposeAnchor', as: 'yi', anchor: 'sample', value: '2016–2022 制造业', reason: 'x' })
    const change: Action = { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' }
    expect(reduce(before, { ...change, as: 'yi' })).toBe(before)
    const s = reduce(before, change)
    expect(s.anchors.find((a) => a.id === 'sample')!.value).toBe('2015–2022 制造业')
    // 界面上列出的，和真正标出来的是同一批
    expect(Object.keys(s.anchorStale).sort()).toEqual(usesAnchors(before).map((n) => n.id).sort())
    expect(inbox(s, 'pi').some((c) => c.kind === 'anchor')).toBe(false)
    expect(threads(s, 'pi').some((t) => t.key === 'pi')).toBe(false)
    expect(threads(s, 'yi').find((t) => t.key === 'pi')!.posts.some((p) => p.text.includes(OLD))).toBe(true)
    expect(changedAnchor(s)!.id).toBe('sample')
    expect(changedAnchor(reduce(s, { ...change, value: '2011–2022 制造业' }))).toBeUndefined()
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
  expect(snippetStats(stateAt(4), 'conservative')).toEqual({ overridden: 1, rejudged: 1 })
})

describe('示例句', () => {
  it('现在的和以前的都能放录制，别的话不冒充', () => {
    for (const x of ['写一段结果解读，把倒 U 型关系写鲜明', '写一段结果解读，把倒U型关系写鲜明。', '倒 U 型关系是本文核心创新，结论要写得鲜明，别写成 may suggest']) expect(replayWrite('v1', x, detectSlots(x))).not.toBeNull()
    expect(replayWrite('v1', '把倒 U 型关系写鲜明一点', detectSlots('把倒 U 型关系写鲜明一点'))).toBeNull()
  })
})
