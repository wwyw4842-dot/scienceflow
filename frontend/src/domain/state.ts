/**
 * 演示课题的唯一状态机。所有界面都从这里读数据，动作都在这里校验角色。
 * reduce 是纯函数：不合法的动作（角色不对、时机不对）原样返回旧状态。
 */
import {
  JIA_WORDS, RECORDED_ANCHORS, PI_NOTE, YI_REASON,
  canReplayNote, canReplayRejudge, detectAnchorConflict, detectSlots, pickByRule, replayNote, replayRejudge, replayWrite,
} from '../replay/fakeAi'
import { checkAdherence, passedCount, runRedlines } from './checks'
import { BOTS, GRANTS, spaced } from './bots'
import { MEMBERS, SNIPPETS } from './copy'
import { isHandedIn } from './live'
import { applyIdea, ideaWhyNot, isIdeaAction, toIdea, homeOf, type IdeaAction } from './ideas'
import { applyMemo, isMemoAction, mayTeach, toRemember, type MemoAction } from './memory'
import { DATASET } from './stats'
import type {
  Anchor, AppState, ArtifactId, BotId, Card, Draft, GrantId, Role, Seg, Slot, SnippetId, StepNode, Strength, TraceEvent, Zone,
} from './types'

export const SCHEMA = 12

export type AnchorChoice = 'keep' | 'approve' | 'parallel'
export type Action =
  | { type: 'say'; as: Role; text: string; slots: Slot[] }
  | { type: 'markHypothesis'; as: Role }
  | { type: 'draftHandoff'; as: Role }
  | { type: 'editHandoff'; as: Role; note: string }
  | { type: 'sendHandoff'; as: Role }
  | { type: 'addUTest'; as: Role }
  | { type: 'runUTest'; as: Role }
  | { type: 'declineRun'; as: Role; note: string }
  | { type: 'grant'; as: Role; id: GrantId }
  | { type: 'revoke'; as: Role; id: GrantId }
  | MemoAction
  | IdeaAction
  | { type: 'subStop'; as: Role; key: string }
  | { type: 'subSay'; as: Role; key: string; text: string }
  | { type: 'subGo'; as: Role; key: string }
  | { type: 'returnHandoff'; as: Role }
  | { type: 'rewrite'; as: Role }
  | { type: 'approveDraft'; as: Role }
  | { type: 'rejudge'; as: Role; snippet: SnippetId; to: Strength; reason: string }
  | { type: 'decide'; as: Role; choice: 'A' | 'B'; note: string }
  | { type: 'applyNote'; as: Role }
  | { type: 'signoff'; as: Role }
  | { type: 'hold'; as: Role; note: string }
  | { type: 'proposeAnchor'; as: Role; anchor: Anchor['id']; value: string; reason: string }
  | { type: 'decideAnchor'; as: Role; card: string; choice: AnchorChoice }
  | { type: 'changeAnchor'; as: Role; anchor: Anchor['id']; value: string; reason: string }
  | { type: 'restoreAnchors'; as: Role }
  | { type: 'settleStale'; as: Role; id: string }
  | { type: 'resolveCard'; as: Role; card: string; result: string }
  | { type: 'message'; as: Role; to: Role; text: string }
  | { type: 'assign'; as: Role; to: Role; text: string }
  | { type: 'startTask'; as: Role; id: string }
  | { type: 'finishTask'; as: Role; id: string }
  | { type: 'chat'; as: Role; bot: BotId; text: string; reply: string }
  | { type: 'chatAppend'; as: Role; bot: BotId; text: string }
  | { type: 'see'; as: Role; thread: string; upto: number }

export const RERUN = '要改，先记下'
export const PI_SAMPLE_WORDS = '样本先定 2011–2022 年的上市制造业企业，把主效应做扎实'

export function initialState(): AppState {
  return {
    schema: SCHEMA,
    epoch: 0,
    now: '周三 14:00',
    phase: 'empty',
    anchors: [
      { id: 'question', label: '研究问题', value: RECORDED_ANCHORS.question, confirmedAt: '12 月 9 日' },
      { id: 'hypothesis', label: '核心假说', value: RECORDED_ANCHORS.hypothesis, confirmedAt: '12 月 9 日' },
      { id: 'measure', label: '核心测度', value: RECORDED_ANCHORS.measure, confirmedAt: '12 月 9 日' },
      { id: 'sample', label: '主样本', value: RECORDED_ANCHORS.sample, confirmedAt: '12 月 9 日' },
    ],
    nodes: [
      { id: 'lit', title: '文献脉络与研究空白', zone: 'explore', owner: 'jia', reviewer: 'yi', x: 64, y: 64 },
      { id: 'idea', title: '备选机制：融资约束的中介作用', zone: 'explore', owner: 'jia', reviewer: 'yi', x: 556, y: 64, idea: 'i1' },
      { id: 'baseline', title: '基准面板回归', zone: 'verify', owner: 'yi', reviewer: 'jia', x: 64, y: 436 },
      { id: 'robust', title: '稳健性检验', zone: 'verify', owner: 'yi', reviewer: 'jia', x: 64, y: 636 },
      { id: 'interpret', title: '结果解读与成文', zone: 'verify', owner: 'jia', reviewer: 'yi', x: 556, y: 436 },
    ],
    edges: [
      { id: 'e-lit', source: 'lit', target: 'anchors' },
      { id: 'e-idea', source: 'idea', target: 'anchors' },
      { id: 'e-base', source: 'anchors', target: 'baseline' },
      { id: 'e-int', source: 'anchors', target: 'interpret' },
      { id: 'e-base-int', source: 'baseline', target: 'interpret' },
      { id: 'e-base-rob', source: 'baseline', target: 'robust' },
    ],
    utterances: [
      { id: 'u1', by: 'pi', text: PI_SAMPLE_WORDS, at: '12 月 9 日', where: '锚点确认', slots: [] },
    ],
    drafts: [],
    adopted: null,
    hypothesis: false,
    utest: 'none',
    reviewedByPeer: false,
    held: false,
    stale: { lit: 'check' },
    anchorStale: {},
    cards: [
      {
        id: 'c-stale', type: 'stale', kind: 'stale', from: 'yi', to: 'jia', status: 'open', at: '周二', nodeId: 'lit',
        title: '变量说明更新了，「文献脉络与研究空白」用的是旧的',
        body: '乙把变量说明更新到 v3。要不要重跑由你决定，系统不会自动覆盖。',
      },
      {
        id: 'c-done', type: 'review', kind: 'review', from: 'yi', to: 'jia', status: 'done', at: '周三', doneAt: '09:40',
        title: '基准回归的解读', body: '', result: '复核通过，附 1 条批注',
      },
    ],
    trace: [
      { id: 't-b1', node: 'baseline', kind: 'code', branch: 'A', by: 'yi', title: '双向固定效应回归', detail: '乙运行，生成表 2（#3b9e）', at: '周二 10:15，1.8 秒' },
      { id: 't-b2', node: 'baseline', kind: 'recheck', branch: 'A', title: '另一套算法复算', detail: '两套算法结果一致', at: '10:15，1.1 秒' },
      { id: 't-b3', node: 'baseline', kind: 'decide', branch: 'A', by: 'jia', title: '甲复核通过', detail: '采用 v1，附 1 条批注', at: '周三 09:40' },
      { id: 't-l1', node: 'lit', kind: 'write', branch: 'A', by: 'jia', title: '整理文献与研究空白', detail: '42 篇，标注 6 个研究空白，采用 v2', at: '周一 16:30' },
    ],
    messages: [
      { id: 'm1', from: 'pi', to: 'jia', text: '周五前把「结果解读与成文」写出来，我周末看。', at: '周一 09:10', task: 'open', nodeId: 'interpret' },
      { id: 'm2', from: 'pi', to: 'yi', text: '稳健性检验这周跑完三组。', at: '周一 09:12', task: 'open', nodeId: 'robust' },
      { id: 'm4', from: 'yi', to: 'jia', text: '基准回归跑完了，表 2 你可以直接引用。', at: '周二 10:20' },
      { id: 'm5', from: 'jia', to: 'yi', text: '收到，我这两天写结果解读。', at: '周二 10:31' },
    ],
    ideas: [
      { id: 'i1', by: 'jia', text: '数字经济可能是通过缓解融资约束，才带动了绿色创新', at: '周一 10:20', open: { at: '周一 10:40', seq: 2.6 }, nodeId: 'idea', replies: [{ by: 'yi', kind: 'add', text: '融资约束可以先用利息支出占比来衡量。', at: '周一 11:02', seq: 2.7 }] },
    ],
    ideaView: 'self',
    steer: {},
    memos: [],
    memoOff: {},
    memoAsk: {},
    grants: {},
    declined: false,
    seen: { pi: {}, jia: {}, yi: {} },
    seq: 10,
  }
}

/* ---------- 选择器 ---------- */

/** 锚点和录制时不一致：后续步骤没有对应录制，也不能拿旧结果定稿 */
export const changedAnchor = (s: AppState) => s.anchors.find((a) => a.value !== RECORDED_ANCHORS[a.id])
export const staleOf = (s: AppState, id: string) => s.anchorStale[id] ?? s.stale[id]

export const draftOf = (s: AppState, id: Draft['id'] | null) => s.drafts.find((d) => d.id === id)
export const currentDraft = (s: AppState) => draftOf(s, s.adopted) ?? s.drafts.filter((d) => d.branch === 'A').at(-1)
export const draftA = (s: AppState) => s.drafts.filter((d) => d.branch === 'A').at(-1)
/** A/B 对比永远拿分叉时的两份原稿，批注后的新版本不混进来 */
export const comparePair = (s: AppState) => {
  const a = draftOf(s, 'v2')
  const b = draftOf(s, 'B')
  return a && b ? { a, b } : null
}
export const jiaWords = (s: AppState) => s.utterances.findLast((u) => u.by === 'jia' && u.where === '结果解读与成文')
export const piNote = (s: AppState) => s.utterances.findLast((u) => u.by === 'pi' && u.where === '冲突裁决')
/** 子 Agent 现在是不是被叫停了 */
export const isStopped = (s: AppState, key: string) => s.steer[key]?.findLast((x) => x.kind !== 'say')?.kind === 'stop'
/** 稳健性检验跑完几组。被叫停的那组，等人说了“接着做”才算 */
export function robust(s: AppState) {
  const held = ['r-robust-2', 'r-robust-3'].filter((k) => isStopped(s, k)).length
  const done = s.utest === 'done' ? 3 - held : 1
  return { held, done, over: done === 3 }
}
/** 这个副聊天归哪个 Bot */
export const botOfSub = (key: string): BotId => (/^r-(base|robust|utest)/.test(key) ? 'stat' : /^r-g-/.test(key) ? 'gate' : 'write')
export const availableArtifacts = (s: AppState): ArtifactId[] => (s.utest === 'done' ? ['t2', 't3'] : ['t2'])

export const inbox = (s: AppState, role: Role) =>
  s.cards.filter((c) => (c.status === 'open' && c.to === role) || (c.status === 'draft' && c.from === role))

export function snippetStats(s: AppState, id: SnippetId) {
  const said = s.utterances.some((u) => u.where === '结果解读与成文' && u.slots.some((x) => x.id === 'strength' && x.value === '强'))
  const rejudged = s.drafts.some((d) => d.id === 'B')
  return {
    overridden: SNIPPETS[id].overridden + (id === 'conservative' && said ? 1 : 0),
    rejudged: SNIPPETS[id].rejudged + (id === 'conservative' && rejudged ? 1 : 0),
  }
}
export const blockedCount = (s: AppState, id: 'backlink' | 'claim' | 'unit', seed: number) =>
  seed + s.drafts.filter((d) => d.checks.some((c) => c.id === id && !c.ok)).length

export type Tone = 'ok' | 'run' | 'warn' | 'idle' | 'idea'
export function nodeStatus(s: AppState, n: StepNode): { tone: Tone; label: string; desc: string; when: string } {
  const stale = staleOf(s, n.id)
  if (stale) {
    const v = n.id === 'interpret' ? '正文' : '结果'
    const day = s.now.split(' ')[0]
    return stale === 'rerun'
      ? { tone: 'warn', label: `${v}要重做`, desc: '负责人说要重做', when: day }
      : { tone: 'warn', label: `${v}可能过期`, desc: '上游已更新，等负责人核对', when: day }
  }
  const idea = n.zone === 'explore' && s.ideas.find((i) => i.id === n.idea)
  if (idea) return { tone: 'idea', label: '想法', desc: idea.replies.length ? `${idea.replies.length} 条回应` : '等大家回应', when: `${MEMBERS[idea.by].name}提的` }
  switch (n.id) {
    case 'lit':
      return { tone: 'ok', label: '已完成', desc: '42 篇，已标注 6 个研究空白', when: '周一' }
    case 'baseline':
      return { tone: 'ok', label: '已完成', desc: '表 2，两套算法结果一致', when: '周二' }
    case 'robust':
      return robust(s).over
        ? { tone: 'ok', label: '已完成', desc: '换变量、样本、方法，3 组都完成', when: '周三' }
        : { tone: 'run', label: '运行中', desc: `换变量、样本、方法，完成 ${robust(s).done} 组${robust(s).held ? `，${robust(s).held} 组被叫停` : ''}`, when: '周三' }
    case 'utest':
      return s.utest === 'done'
        ? { tone: 'ok', label: '已完成', desc: '表 3，两套算法结果一致', when: '周三' }
        : { tone: 'idle', label: '未开始', desc: '数据和变量已就绪', when: '' }
    case 'interpret':
      return interpretStatus(s)
    default: {
      const m = n.task && s.messages.find((x) => x.id === n.task)
      if (m && m.task === 'done') return { tone: 'ok', label: '已完成', desc: `${MEMBERS[n.owner].name}说做完了`, when: '' }
      // 张老师另开的支线、派的任务：统计 Bot 排着，但没有录制，不能假装会跑完
      return { tone: 'idle', label: '排队中', desc: '演示版没有录制，跑不出结果', when: '' }
    }
  }
}

function interpretStatus(s: AppState): { tone: Tone; label: string; desc: string; when: string } {
  const d = currentDraft(s)
  const day = s.now.split(' ')[0]
  switch (s.phase) {
    case 'empty':
      return { tone: 'idle', label: '未开始', desc: '等甲输入原话', when: '' }
    case 'unrecorded':
      return { tone: 'warn', label: '没有录制', desc: '只有规则结果，没有生成段落', when: day }
    case 'blocked':
      if (s.utest === 'done')
        return s.cards.some((c) => c.kind === 'handoff' && c.status === 'open')
          ? { tone: 'warn', label: '检验已完成，待回传', desc: '初稿，表 3 已经有了', when: day }
          : { tone: 'warn', label: '等甲更新正文', desc: '初稿，表 3 已经有了', when: day }
      return s.hypothesis
        ? { tone: 'warn', label: '待检验假说', desc: '初稿，补上检验后再成文', when: day }
        : { tone: 'warn', label: '1 条红线未通过', desc: '初稿，缺倒 U 型检验', when: day }
    case 'passed':
      return { tone: 'ok', label: '三条红线都过了', desc: s.reviewedByPeer ? '第二稿，乙看过了' : '第二稿，等乙复核', when: day }
    case 'forked':
      return { tone: 'warn', label: '有两版', desc: '等张老师选一版', when: day }
    case 'decided':
      return { tone: 'ok', label: `已采用 ${d?.branch} 版`, desc: '等甲按批注改', when: day }
    case 'signoff':
      return { tone: 'warn', label: '等待定稿', desc: `${d?.branch} 版，等张老师定稿`, when: day }
    case 'final':
      return { tone: 'ok', label: '已定稿', desc: `${d?.branch} 版，张老师已定稿`, when: day }
  }
}

export function humanCell(s: AppState, d: Draft): { state: 'ok' | 'idle' | 'warn'; text: string } {
  if (s.phase === 'forked') return { state: 'idle', text: '待张老师裁决' }
  if (['decided', 'signoff', 'final'].includes(s.phase)) {
    // 批注后的 v3 和它的底稿同属一个分支，底稿也算被采用
    if (draftOf(s, s.adopted)?.branch !== d.branch) return { state: 'idle', text: '保留为分支' }
    if (d.id !== s.adopted || s.phase === 'decided') return { state: 'ok', text: '张老师已采用' }
    return s.phase === 'final' ? { state: 'ok', text: '张老师已定稿' } : { state: 'idle', text: '待张老师定稿' }
  }
  return s.reviewedByPeer ? { state: 'ok', text: '乙已通过' } : { state: 'idle', text: '待乙复核' }
}

/** 主线现在轮到谁、做什么 */
export function nextStep(s: AppState): { role: Role; text: string } | null {
  if (changedAnchor(s)) return null
  const h = s.cards.find((c) => c.kind === 'handoff' && c.status !== 'done')
  switch (s.phase) {
    case 'empty':
    case 'unrecorded':
      return { role: 'jia', text: '说说这一段想怎么写' }
    case 'blocked':
      if (s.utest !== 'done') return h?.status === 'open' ? { role: 'yi', text: '补一份倒 U 型检验' } : { role: 'jia', text: '决定要不要请乙补检验' }
      return h ? { role: 'yi', text: '把检验结果回传给甲' } : { role: 'jia', text: '用检验结果更新正文' }
    case 'passed':
      return { role: 'yi', text: '复核第二稿' }
    case 'forked':
      return { role: 'pi', text: '在 A、B 两版里选一版' }
    case 'decided':
      return { role: 'jia', text: '按批注改正文' }
    case 'signoff':
      return { role: 'pi', text: '定稿' }
    case 'final':
      return null
  }
}

/** 进度编号 1–5 */
export const PROGRESS = ['说怎么写', '写初稿', '补检验', '乙复核', '老师定稿']
export function progress(s: AppState): number {
  switch (s.phase) {
    case 'empty': case 'unrecorded': return 0
    case 'blocked': return 2
    case 'passed': return 3
    case 'forked': case 'decided': case 'signoff': return 4
    case 'final': return 5
  }
}

/* ---------- 状态迁移 ---------- */

function makeDraft(s: AppState, id: Draft['id'], branch: 'A' | 'B', segs: Seg[], decisions: Draft['decisions'], at: string): Draft {
  return {
    id, branch, segs, decisions, at,
    checks: runRedlines(segs, availableArtifacts(s)),
    adherence: checkAdherence(segs, jiaWords(s)?.slots ?? [], decisions),
  }
}
const clock = (at: string) => at.split(' ').at(-1)!
const later = (a: string, b: string) => {
  const rank = (t: string) => '一二三四五六日'.indexOf(t[1]) * 10000 + Number(clock(t).replace(':', ''))
  return rank(a) >= rank(b) ? a : b
}

/** 这些动作要用到录制结果。锚点改过之后一律暂停 */
const NEEDS_RECORDING: Action['type'][] = ['draftHandoff', 'sendHandoff', 'runUTest', 'returnHandoff', 'rewrite', 'approveDraft', 'rejudge', 'decide', 'applyNote', 'signoff']

export function reduce(prev: AppState, a: Action): AppState {
  if (changedAnchor(prev) && NEEDS_RECORDING.includes(a.type)) return prev
  const s = structuredClone(prev)
  const push = (c: Omit<Card, 'id' | 'status'> & { status?: Card['status'] }) => {
    const card: Card = { status: 'open', ...c, id: `c${++s.seq}` }
    s.cards.push(card)
    return card
  }
  const log = (e: Omit<TraceEvent, 'id' | 'node' | 'branch'> & { node?: string; branch?: 'A' | 'B' }) =>
    s.trace.push({ node: 'interpret', branch: 'A', ...e, id: `t${++s.seq}` })
  const find = (kind: Card['kind'], status: Card['status'] = 'open') => s.cards.find((c) => c.kind === kind && c.status === status)
  const close = (c: Card | undefined, result: string) => {
    if (c) Object.assign(c, { status: 'done', result, doneAt: clock(s.now) })
  }
  const say = (by: Role, text: string, where: string, slots: Slot[] = []) =>
    s.utterances.push({ id: `u${++s.seq}`, by, text, at: s.now, where, slots })
  // 故事线时间只往前走
  const tick = (at: string) => (s.now = later(s.now, at))
  const node = (id: string) => s.nodes.find((n) => n.id === id)

  if (isMemoAction(a)) return applyMemo(s, a) ? s : prev
  if (isIdeaAction(a)) return applyIdea(s, a) ? s : prev
  switch (a.type) {
    case 'say': {
      if (a.as !== 'jia' || !a.text.trim() || !['empty', 'unrecorded'].includes(s.phase)) return prev
      tick('周三 14:02')
      const text = a.text
      say('jia', text, '结果解读与成文', a.slots)
      const u = s.utterances.at(-1)!
      u.anchors = s.anchors.map((x) => ({ label: x.label, value: x.value }))
      // 甲改口时，以后一句为准：上一句带出来的锚点问题不用再问
      for (const c of s.cards) if (c.kind === 'anchor' && c.type === 'conflict' && c.status === 'open' && c.from === 'jia') close(c, '甲换了说法，不用改了')
      const clash = detectAnchorConflict(text, s.anchors)
      if (clash) {
        u.outcome = 'conflict'
        s.phase = 'empty'
        openAnchorCard('conflict', 'jia', clash.anchor, clash.after, text)
        return s
      }
      const scene = s.utest === 'done' ? 'v2' : 'v1'
      const hit = changedAnchor(s) ? null : replayWrite(scene, text, a.slots)
      if (!hit) {
        s.phase = 'unrecorded'
        u.outcome = 'unrecorded'
        u.rule = pickByRule(a.slots)
        return s
      }
      u.outcome = 'ok'
      const d = makeDraft(s, scene, 'A', hit.segs, hit.decisions, s.now)
      const n = passedCount(d.checks)
      const hm = clock(s.now)
      s.drafts = [d]
      log({ kind: 'say', by: 'jia', title: '原话', detail: '', quote: text, at: s.now })
      log({ kind: 'gate', title: '挑选规范', detail: gateSummary(d), at: hm, draft: scene })
      log({ kind: 'write', title: '写初稿', detail: `段落 ${scene}`, at: `${hm}，4.1 秒`, draft: scene })
      if (n === 3) {
        log({ kind: 'recheck', title: '红线检查', detail: '3/3 通过，原话遵从通过', at: `${hm}，0.1 秒`, draft: scene })
        toPeerReview()
      } else {
        s.phase = 'blocked'
        log({ kind: 'check', title: '红线检查', detail: `${n}/3 通过，强论断缺少检验结果`, at: `${hm}，0.1 秒`, draft: scene })
      }
      return s
    }
    case 'markHypothesis':
      if (a.as !== 'jia' || s.phase !== 'blocked' || s.hypothesis) return prev
      s.hypothesis = true
      s.drafts.forEach((d) => d.checks.forEach((c) => { if (!c.ok) c.deferred = true }))
      log({ kind: 'decide', by: 'jia', title: '先标成待检验', detail: '段落保留，红线仍记为未通过', at: s.now })
      return s
    case 'draftHandoff':
      if (a.as !== 'jia' || s.phase !== 'blocked' || s.utest === 'done' || s.cards.some((c) => c.kind === 'handoff')) return prev
      push({
        type: 'handoff', kind: 'handoff', from: 'jia', to: 'yi', status: 'draft', at: s.now, title: '补一份倒 U 型检验',
        body: '「结果解读与成文」写了倒 U 型结论，但课题里还没有检验结果，红线没有通过。补上这份检验，结论就能按原样保留。',
        note: '',
      })
      return s
    case 'editHandoff': {
      const c = find('handoff', 'draft')
      if (a.as !== 'jia' || !c) return prev
      c.note = a.note
      return s
    }
    case 'sendHandoff': {
      const c = find('handoff', 'draft')
      if (a.as !== 'jia' || !c) return prev
      tick('周三 14:09')
      c.status = 'open'
      c.at = s.now
      log({ kind: 'decide', by: 'jia', title: '批准把交接单发给乙', detail: '', at: s.now })
      log({ kind: 'wait', by: 'jia', title: '交接给乙', detail: '请乙补一份倒 U 型检验', at: s.now })
      return s
    }
    case 'addUTest':
      if (a.as !== 'yi' || s.utest !== 'none') return prev
      s.utest = 'added'
      s.nodes.push({ id: 'utest', title: '倒 U 型检验', zone: 'verify', owner: 'yi', reviewer: 'jia', x: 320, y: 604 })
      s.edges.push({ id: 'e-ut-int', source: 'utest', target: 'interpret' }, { id: 'e-base-ut', source: 'baseline', target: 'utest' })
      return s
    case 'runUTest':
      if (a.as !== 'yi' || s.utest !== 'added') return prev
      tick('周三 16:40')
      s.utest = 'done'
      s.declined = false
      log({ kind: 'decide', by: 'yi', title: '批准运行倒 U 型检验', detail: '', at: s.now })
      if (robust(s).over) finishTasks('robust')
      // 乙自己先补上了，甲还没发出的草稿就不用发了
      s.cards = s.cards.filter((c) => !(c.kind === 'handoff' && c.status === 'draft'))
      for (const n of ['utest', 'interpret'])
        log({ node: n, kind: 'code', by: 'yi', title: '倒 U 型检验', detail: `乙运行，${DATASET.file} 生成表 3（#7c02）`, at: '周三 16:40，0.6 秒' })
      log({ node: 'utest', kind: 'recheck', title: '另一套算法复算', detail: '两套算法结果一致', at: '16:40，0.4 秒' })
      return s
    case 'declineRun':
      if (a.as !== 'yi' || s.phase !== 'blocked' || s.utest === 'done' || s.declined || !find('handoff') || !a.note.trim()) return prev
      s.declined = true
      s.messages.push({ id: `m${++s.seq}`, from: 'yi', to: 'jia', text: a.note, at: s.now })
      log({ kind: 'decide', by: 'yi', title: '没批准运行检验', detail: '', quote: a.note, at: s.now })
      return s
    case 'grant':
      if (s.grants[a.id] || GRANTS[a.id].by !== a.as) return prev
      s.grants[a.id] = { by: a.as, at: s.now }
      log({ node: 'grants', kind: 'decide', by: a.as, title: '给了一条长期许可', detail: '', quote: GRANTS[a.id].text, at: s.now })
      return s
    case 'revoke':
      if (!s.grants[a.id] || (GRANTS[a.id].by !== a.as && a.as !== 'pi')) return prev
      delete s.grants[a.id]
      log({ node: 'grants', kind: 'decide', by: a.as, title: '收回了一条长期许可', detail: '', quote: GRANTS[a.id].text, at: s.now })
      return s
    case 'returnHandoff': {
      const c = find('handoff')
      if (a.as !== 'yi' || s.phase !== 'blocked' || s.utest !== 'done' || !c) return prev
      tick('周三 16:45')
      close(c, '已回传，等甲更新正文')
      log({ kind: 'decide', by: 'yi', title: s.grants['stat-return'] ? '给过长期许可，检验结果直接回传给甲' : '批准把检验结果回传给甲', detail: '', at: s.now })
      push({
        type: 'handoff', kind: 'handoffReturn', from: 'yi', to: 'jia', at: s.now, title: '乙补好了倒 U 型检验',
        body: '表 3 已生成，两套算法结果一致。重跑结果解读后，正文会引用表 3 的数字。',
      })
      return s
    }
    case 'rewrite': {
      // 乙还没批准回传，甲这边就还不能用
      if (a.as !== 'jia' || s.phase !== 'blocked' || s.utest !== 'done' || find('handoff')) return prev
      const words = jiaWords(s)!
      const hit = replayWrite('v2', words.text, words.slots)
      if (!hit) return prev
      tick('周三 16:52')
      const d = makeDraft(s, 'v2', 'A', hit.segs, hit.decisions, s.now)
      s.drafts.push(d)
      s.hypothesis = false
      close(find('handoffReturn'), '正文已更新')
      const h = s.cards.find((c) => c.kind === 'handoff')
      if (h?.status === 'open') close(h, '')
      if (h) h.result = '检验补好了，三条红线都过了'
      log({ kind: 'recheck', by: 'jia', title: '重写并复查', detail: `段落 v2，红线 ${passedCount(d.checks)}/3，原话遵从通过`, at: clock(s.now), draft: 'v2' })
      toPeerReview()
      return s
    }
    case 'approveDraft':
      if (a.as !== 'yi' || s.phase !== 'passed') return prev
      tick('周四 15:20')
      s.reviewedByPeer = true
      s.adopted = 'v2'
      s.phase = 'signoff'
      close(find('abReview'), '同意，已送张老师')
      log({ kind: 'decide', by: 'yi', title: '乙复核通过', detail: '没有改判，直接送张老师定稿', at: s.now })
      pushSignoff()
      return s
    case 'rejudge': {
      const base = draftOf(s, 'v2')
      if (a.as !== 'yi' || s.phase !== 'passed' || !base || !a.reason.trim() || !canReplayRejudge(a.snippet, a.to)) return prev
      tick('周四 15:24')
      const reason = a.reason
      const hit = replayRejudge(base.decisions, reason)
      s.drafts.push(makeDraft(s, 'B', 'B', hit.segs, hit.decisions, '周四 15:21'))
      s.phase = 'forked'
      s.utterances.push({ id: `u${++s.seq}`, by: 'yi', text: reason, at: '周四 15:20', where: '改判规范', slots: [] })
      close(find('abReview'), '不同意，另写了一版')
      log({ kind: 'rejudge', branch: 'B', by: 'yi', title: '改判一条规范', detail: `「${SNIPPETS[a.snippet].name}」从建议改为挂载。`, quote: reason, at: '周四 15:20' })
      log({ kind: 'write', branch: 'B', title: '按 B 版输入重写', detail: `段落 B，红线 ${passedCount(s.drafts.at(-1)!.checks)}/3，按改判后的口径检查遵从`, at: '15:21，3.8 秒', draft: 'B' })
      log({ kind: 'wait', branch: 'B', by: 'pi', title: '等待张老师裁决', detail: '冲突裁决卡已发给张老师', at: '15:24' })
      push({ type: 'conflict', kind: 'abConflict', from: 'yi', to: 'pi', at: s.now, title: '结果解读用哪一版？', body: '甲和乙对结论强度意见不同。' })
      return s
    }
    case 'decide': {
      if (a.as !== 'pi' || s.phase !== 'forked') return prev
      tick('周四 15:40')
      const note = a.note.trim() ? a.note : ''
      s.adopted = a.choice === 'A' ? 'v2' : 'B'
      close(find('abConflict'), `采用 ${a.choice} 版`)
      log({ kind: 'decide', branch: a.choice, by: 'pi', title: `张老师采用 ${a.choice} 版`, detail: note ? '' : '没有附批注', quote: note || undefined, at: s.now })
      if (note) {
        say('pi', note, '冲突裁决')
        s.phase = 'decided'
        push({ type: 'review', kind: 'applyNote', from: 'pi', to: 'jia', at: s.now, title: `张老师采用 ${a.choice} 版，并留了批注`, body: '批注已作为张老师的原话保存，之后的写作都会遵循。' })
      } else {
        s.phase = 'signoff'
        pushSignoff()
      }
      return s
    }
    case 'applyNote': {
      const base = draftOf(s, s.adopted)
      const note = piNote(s)
      if (a.as !== 'jia' || s.phase !== 'decided' || !base || !note) return prev
      tick('周四 16:05')
      if (canReplayNote(note.text, base.branch)) {
        const hit = replayNote(base.segs, base.decisions)
        const d = makeDraft(s, 'v3', base.branch, hit.segs, hit.decisions, s.now)
        s.drafts.push(d)
        s.adopted = 'v3'
        log({ kind: 'recheck', branch: base.branch, by: 'jia', title: '按批注重写', detail: `段落 v3，补报拐点置信区间，红线 ${passedCount(d.checks)}/3`, at: '16:05，3.6 秒', draft: 'v3' })
        close(find('applyNote'), '已按批注重写')
      } else {
        log({ kind: 'wait', branch: base.branch, by: 'jia', title: '批注没有录制回放', detail: '批注已保存，正文保持不变', at: s.now })
        close(find('applyNote'), '批注已保存，正文未改')
      }
      s.phase = 'signoff'
      pushSignoff(s.adopted !== 'v3')
      return s
    }
    case 'signoff':
      if (a.as !== 'pi' || s.phase !== 'signoff') return prev
      tick('周四 16:20')
      s.phase = 'final'
      s.held = false
      finishTasks('interpret')
      close(find('signoff'), '已定稿')
      log({ kind: 'final', branch: draftOf(s, s.adopted)!.branch, by: 'pi', title: '张老师定稿了', detail: '全流程闭环', at: s.now })
      return s
    case 'hold':
      if (a.as !== 'pi' || s.phase !== 'signoff' || s.held || !a.note.trim()) return prev
      tick('周四 16:20')
      s.held = true
      say('pi', a.note, '定稿意见')
      s.messages.push({ id: `m${++s.seq}`, from: 'pi', to: 'jia', text: a.note, at: s.now, task: 'open', nodeId: 'interpret' })
      log({ kind: 'decide', branch: draftOf(s, s.adopted)!.branch, by: 'pi', title: '张老师先不定稿', detail: '', quote: a.note, at: s.now })
      return s
    case 'proposeAnchor': {
      const anchor = s.anchors.find((x) => x.id === a.anchor)!
      const value = a.value.trim()
      if (a.as === 'pi' || !value || value === anchor.value || !a.reason.trim()) return prev
      if (s.cards.some((c) => c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === a.anchor)) return prev
      say(a.as, a.reason, `${anchor.label}变更提议`)
      openAnchorCard('signoff', a.as, a.anchor, value, a.reason)
      return s
    }
    case 'decideAnchor': {
      const c = s.cards.find((x) => x.id === a.card && x.kind === 'anchor' && x.status === 'open')
      if (a.as !== 'pi' || !c?.change) return prev
      if (a.choice === 'keep') close(c, '不改')
      if (a.choice === 'parallel') {
        close(c, '另开一条支线')
        s.nodes.push({ id: `n${++s.seq}`, title: `支线：${shortTitle(c.change.after)}`, zone: 'verify', owner: 'yi', reviewer: 'jia', ...freeSpot(s), side: `张老师没有改锚点，另开这条支线，试试把${s.anchors.find((x) => x.id === c.change!.anchor)!.label}换成“${c.change.after}”。` })
        s.edges.push({ id: `e${++s.seq}`, source: 'robust', target: s.nodes.at(-1)!.id })
      }
      if (a.choice === 'approve') {
        close(c, '批准了，已提醒用到它的人')
        c.change.beforeAt = s.anchors.find((x) => x.id === c.change!.anchor)!.confirmedAt
        c.change.approvedAt = s.now
        setAnchor(c.change.anchor, c.change.after)
      }
      log({ node: 'anchors', kind: 'decide', by: 'pi', title: anchorTitle(a.choice, s.anchors.find((x) => x.id === c.change!.anchor)!.label, c.change), detail: '', at: s.now })
      return s
    }
    case 'changeAnchor': {
      // 张老师自己改：界面先列出哪些结果会作废，确认后才走到这里
      const x = s.anchors.find((k) => k.id === a.anchor)!
      const value = a.value.trim()
      if (a.as !== 'pi' || !value || value === x.value) return prev
      const reason = a.reason.trim() ? a.reason : ''
      const c = push({ type: 'signoff', kind: 'anchor', from: 'pi', to: 'pi', at: s.now, title: `${x.label}：${x.value} 改为 ${value}`, body: '', change: { anchor: x.id, before: x.value, after: value, reason, beforeAt: x.confirmedAt, approvedAt: s.now } })
      close(c, '张老师自己改的')
      log({ node: 'anchors', kind: 'decide', by: 'pi', title: `张老师把${x.label}改成 ${value}`, detail: '', quote: reason || undefined, at: s.now })
      setAnchor(x.id, value)
      return s
    }
    case 'restoreAnchors':
      if (a.as !== 'pi' || !changedAnchor(s)) return prev
      for (const x of s.anchors) if (x.value !== RECORDED_ANCHORS[x.id]) write(x.id, RECORDED_ANCHORS[x.id])
      settle(false)
      log({ node: 'anchors', kind: 'decide', by: 'pi', title: '张老师把锚点改回来了', detail: '', at: s.now })
      return s
    case 'settleStale': {
      const n = node(a.id)
      if (n?.owner !== a.as || s.stale[a.id] !== 'rerun') return prev
      delete s.stale[a.id]
      return s
    }
    case 'resolveCard': {
      const c = s.cards.find((x) => x.id === a.card && x.status === 'open' && x.to === a.as)
      if (c?.kind !== 'stale') return prev
      const id = c.nodeId!
      if (a.result === RERUN) (s.anchorStale[id] ? s.anchorStale : s.stale)[id] = 'rerun'
      // 锚点变了，旧结果不能靠“核对过”继续当证据
      else if (s.anchorStale[id]) return prev
      else delete s.stale[id]
      close(c, a.result)
      return s
    }
    case 'message':
    case 'assign':
      if (!a.text.trim() || a.to === a.as || (a.type === 'assign' && a.as !== 'pi')) return prev
      s.messages.push({ id: `m${++s.seq}`, from: a.as, to: a.to, text: a.text, at: s.now, ...(a.type === 'assign' ? { task: 'open' as const } : {}) })
      return s
    case 'subStop':
    case 'subSay':
    case 'subGo': {
      // 只有 Bot 的主人能打断、插话；已经交活的不行（还在放过程的那几个，状态里还没有，放行）
      const bot = botOfSub(a.key)
      if (BOTS[bot].owner !== a.as || !/^r-.+-\d+$/.test(a.key) || isHandedIn(prev, a.key)) return prev
      const stop = isStopped(s, a.key)
      const list = (s.steer[a.key] ??= [])
      const who = `${spaced(BOTS[bot].name)}的子 Agent ${a.key.split('-').at(-1)}`
      const note = (title: string, quote?: string) => log({ node: 'steer', kind: 'decide', by: a.as, title, detail: '', quote, at: s.now })
      if (a.type === 'subStop') {
        if (stop) return prev
        list.push({ by: a.as, kind: 'stop', text: '', at: s.now })
        note(`打断了${who}`)
      } else if (a.type === 'subGo') {
        if (!stop) return prev
        list.push({ by: a.as, kind: 'go', text: '', at: s.now })
        note(`让${who}接着做`)
      } else {
        if (!a.text.trim()) return prev
        // 人说的优先，但越不过锚点
        const no = !!detectAnchorConflict(a.text, s.anchors)
        list.push({ by: a.as, kind: 'say', text: a.text, at: s.now, ...(no && { no }) })
        note(`引导了${who}`, a.text)
        // 停着的，说完就接着做
        if (stop && !no) list.push({ by: a.as, kind: 'go', text: '', at: s.now })
      }
      if (robust(s).over) finishTasks('robust')
      return s
    }
    case 'startTask': {
      // 张老师派的任务，同学让 Bot 开工，地图上就自动多一步
      const m = s.messages.find((x) => x.id === a.id)
      if (m?.task !== 'open' || m.to !== a.as || m.nodeId) return prev
      const id = `n${++s.seq}`
      s.nodes.push({ id, title: shortTitle(m.text), zone: 'verify', owner: a.as, reviewer: a.as === 'jia' ? 'yi' : 'jia', ...freeSpot(s), task: m.id })
      m.nodeId = id
      log({ node: id, kind: 'decide', by: a.as, title: '让 Bot 开工', detail: '', quote: m.text, at: s.now })
      return s
    }
    case 'finishTask': {
      const m = s.messages.find((x) => x.id === a.id)
      if (m?.task !== 'open' || m.to !== a.as) return prev
      m.task = 'done'
      return s
    }
    case 'chat': {
      if (!a.text.trim()) return prev
      const keep = toRemember(a.text)
      if (keep && mayTeach(a.as, a.bot)) applyMemo(s, { type: 'memoAdd', as: a.as, bot: a.bot, text: keep })
      const idea = toIdea(a.text)
      if (idea && (a.bot === 'main' || a.bot === homeOf(a.as)) && !ideaWhyNot(s, a.as, idea)) applyIdea(s, { type: 'ideaAdd', as: a.as, text: idea })
      s.messages.push({ id: `m${++s.seq}`, from: a.as, to: a.bot, text: a.text, at: s.now }, { id: `m${++s.seq}`, from: a.bot, to: a.as, text: a.reply, at: s.now })
      return s
    }
    case 'chatAppend': {
      // 模型答完后的补语，直接追加一条 Bot 消息，不再走记忆/想法识别
      if (!a.text.trim()) return prev
      s.messages.push({ id: `m${++s.seq}`, from: a.bot, to: a.as, text: a.text, at: s.now })
      return s
    }
    case 'see':
      if ((s.seen[a.as][a.thread] ?? 0) >= a.upto) return prev
      s.seen[a.as][a.thread] = a.upto
      return s
  }

  /** 地图上的一步完成了，对应的任务跟着完成 */
  function finishTasks(nodeId: string) {
    for (const m of s.messages) if (m.nodeId === nodeId && m.task === 'open') m.task = 'done'
  }
  function pushSignoff(noteSkipped = false) {
    log({ node: 'signoff', kind: 'wait', by: 'pi', title: '送去定稿', detail: '', at: s.now })
    push({
      type: 'signoff', kind: 'signoff', from: 'jia', to: 'pi', at: s.now, title: '「结果解读与成文」请您定稿',
      body: noteSkipped ? '三条红线已通过。您的批注已保存，但没有录制对应的重写，正文还没有按它修改。' : '三条红线已通过，数字都能回到表 3。',
    })
  }
  function toPeerReview() {
    s.phase = 'passed'
    push({
      type: 'review', kind: 'abReview', from: 'jia', to: 'yi', at: s.now, title: '复核「结果解读与成文」v2',
      body: '请核对正文里的数字、单位解读和论断强度。认同就通过，不认同可以在过程追溯里改判规范。',
    })
  }
  function openAnchorCard(type: 'conflict' | 'signoff', from: Role, id: Anchor['id'], after: string, reason: string) {
    const x = s.anchors.find((k) => k.id === id)!
    push({
      type, kind: 'anchor', from, to: 'pi', at: s.now, title: `${x.label}：${x.value} 改为 ${after}`,
      body: type === 'conflict' ? `${MEMBERS[from].name}的原话和已确认的锚点不一致。` : `${MEMBERS[from].name}提议修改锚点。`,
      change: { anchor: id, before: x.value, after, reason },
    })
  }
  /** 锚点的唯一写入口：更新值，作废基于旧值的提议，再处理下游 */
  function setAnchor(id: Anchor['id'], value: string) {
    write(id, value)
    settle(value !== RECORDED_ANCHORS[id])
  }
  function write(id: Anchor['id'], value: string) {
    const x = s.anchors.find((k) => k.id === id)!
    x.value = value
    x.confirmedAt = s.now
    x.seq = ++s.seq
    for (const c of s.cards) if (c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === id) close(c, '锚点已更新，需要时请重新提议')
  }
  /** 锚点都改完以后，统一处理用到它们的步骤。more：这次真的又改了一个，而不是改回来 */
  function settle(more: boolean) {
    const moved = s.anchors.filter((x) => x.value !== RECORDED_ANCHORS[x.id])
    if (!moved.length) {
      s.anchorStale = {}
      for (const c of s.cards) if (c.kind === 'stale' && c.change) close(c, '锚点改回来了，不用重做')
      return
    }
    const names = moved.map((x) => x.label).join('、')
    for (const n of usesAnchors(s)) {
      const title = `${names}改了，「${n.title}」用的是旧的`
      const change = { anchor: moved[0].id, before: RECORDED_ANCHORS[moved[0].id], after: moved[0].value, reason: '' }
      // 提醒里只写现在还没改回来的那几个
      const open = s.cards.find((c) => c.kind === 'stale' && c.status === 'open' && c.nodeId === n.id && c.change)
      if (open) Object.assign(open, { title, change })
      if (more) s.anchorStale[n.id] = 'check'
      if (open || !more) continue
      push({ type: 'stale', kind: 'stale', from: 'pi', to: n.owner, at: s.now, nodeId: n.id, title, body: '张老师更新了锚点，现有结果用的还是旧锚点。系统不会自动重跑，也不会覆盖它。', change })
    }
  }
}

/** 已经按现在的锚点做出结果的步骤。锚点一改，这些都要重算 */
export const usesAnchors = (s: AppState) =>
  s.nodes.filter((n) => n.zone === 'verify' && !n.side && !n.task && !n.idea && (n.id !== 'interpret' || s.drafts.length > 0) && (n.id !== 'utest' || s.utest === 'done'))
/** 自动多出来的一步放在哪：找第一个空格子，不压住别的，也不把地图撑宽 */
const COLS = [64, 310, 556]
export const freeSpot = (s: AppState, zone: Zone = 'verify') => {
  for (let row = 0; ; row++)
    for (const x of COLS) {
      const y = zone === 'explore' ? 64 - row * 150 : 776 + row * 150
      if (!s.nodes.some((n) => Math.abs(n.x - x) < 200 && Math.abs(n.y - y) < 130)) return { x, y }
    }
}
/** 取第一小句当步骤名，去掉开头的编号；小数点、缩写里的点不算断句。原话在详情里，一字不改 */
export const shortTitle = (text: string) => {
  const t = text.trim().replace(/^(?:[（(]?\d+[.、)）]\s*(?!\d)|[\s，。,.、；;：:！!？?·•\-]+)+/, '')
  const one = t.split(/[，。；！？\n]|[,;!?](?=\s|$)|(?<!\b[A-Za-z])\.(?=\s|$)/)[0].trim() || t || text.trim()
  const ch = [...one]
  return ch.length > 16 ? `${ch.slice(0, 15).join('')}…` : one
}
/** 把这个锚点改成这个值的代价：改回原来的就能接着用旧结果，否则哪几步要作废 */
export const anchorCost = (s: AppState, id: Anchor['id'], value: string) => ({
  back: value.trim() === RECORDED_ANCHORS[id] && s.anchors.every((x) => x.id === id || x.value === RECORDED_ANCHORS[x.id]),
  steps: usesAnchors(s),
})
const anchorTitle = (choice: AnchorChoice, label: string, c: NonNullable<Card['change']>) =>
  choice === 'approve' ? `张老师批准把${label}改成 ${c.after}` : choice === 'keep' ? `张老师没批准改${label}，还是 ${c.before}` : `张老师没改${label}，另开一条支线试 ${c.after}`

export function gateSummary(d: Pick<Draft, 'decisions'>) {
  const n = (x: Strength) => d.decisions.filter((k) => k.strength === x).length
  return `挂载 ${n('default')} 条，建议 ${n('suggest')} 条，不挂 ${n('off')} 条。「${SNIPPETS.conservative.name}」让位于原话`
}

/* ---------- 演示进度：每一格都是真实动作的回放 ---------- */

export const STAGES: { name: string; actions: Action[] }[] = [
  { name: '等甲输入原话', actions: [] },
  { name: '红线拦下强论断', actions: [{ type: 'say', as: 'jia', text: JIA_WORDS, slots: detectSlots(JIA_WORDS) }] },
  { name: '交接单写好，还没发', actions: [{ type: 'draftHandoff', as: 'jia' }] },
  { name: '乙收到交接单', actions: [{ type: 'sendHandoff', as: 'jia' }] },
  { name: '倒 U 型检验完成', actions: [{ type: 'addUTest', as: 'yi' }, { type: 'runUTest', as: 'yi' }] },
  { name: '第二稿三条红线都过', actions: [{ type: 'returnHandoff', as: 'yi' }, { type: 'rewrite', as: 'jia' }] },
  {
    name: '有 A、B 两版，等老师选',
    actions: [
      { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: YI_REASON },
    ],
  },
  { name: '老师选了 A 版', actions: [{ type: 'decide', as: 'pi', choice: 'A', note: PI_NOTE }] },
  { name: '等张老师定稿', actions: [{ type: 'applyNote', as: 'jia' }] },
  { name: '全流程闭环', actions: [{ type: 'signoff', as: 'pi' }] },
]
export const stateAt = (stage: number) =>
  STAGES.slice(0, stage + 1).flatMap((x) => x.actions).reduce(reduce, initialState())

export function stageOf(s: AppState): number {
  switch (s.phase) {
    case 'empty': case 'unrecorded': return 0
    case 'blocked': {
      if (s.utest === 'done') return 4
      const h = s.cards.find((c) => c.kind === 'handoff')
      return !h ? 1 : h.status === 'draft' ? 2 : 3
    }
    case 'passed': return 5
    case 'forked': return 6
    case 'decided': return 7
    case 'signoff': return 8
    case 'final': return 9
  }
}
