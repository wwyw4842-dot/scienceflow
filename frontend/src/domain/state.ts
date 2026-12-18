/**
 * 演示课题的唯一状态机。所有界面都从这里读数据，动作都在这里校验角色。
 * reduce 是纯函数：不合法的动作（角色不对、时机不对）原样返回旧状态。
 */
import {
  JIA_WORDS, RECORDED_ANCHORS, PI_NOTE, YI_REASON,
  canReplayNote, canReplayRejudge, detectAnchorConflict, detectSlots, pickByRule, replayNote, replayRejudge, replayWrite, type Replay,
} from '../replay/fakeAi'
import { checkAdherence, passedCount, refsOf, runRedlines } from './checks'
import { botOf, spaced } from './bots'
import { MEMBERS, REDLINES, SNIPPETS } from './copy'
import { isHandedIn } from './live'
import { applyIdea, ideaWhyNot, isIdeaAction, toIdea, homeOf, type IdeaAction } from './ideas'
import { applyMemo, isMemoAction, mayTeach, toRemember, type MemoAction } from './memory'
import type { Run } from './runs'
import { DATASET } from './stats'
import type {
  Anchor, AppState, ArtifactId, BotId, Card, CoreBot, Draft, Phase, Role, Seg, Show, Slot, SnippetId, Steer, StepNode, Strength, TraceEvent, Zone,
} from './types'

export const SCHEMA = 14

export type AnchorChoice = 'keep' | 'approve' | 'parallel'
export type Action =
  | { type: 'say'; as: Role; text: string; slots: Slot[] }
  /** 总管自己接着做的一步，不用谁点。见 autoStep */
  | { type: 'auto'; step: AutoStep }
  | MemoAction
  | IdeaAction
  | { type: 'subStop'; as: Role; key: string }
  | { type: 'subSay'; as: Role; key: string; text: string }
  | { type: 'subGo'; as: Role; key: string }
  | { type: 'looked'; as: Role }
  | { type: 'rejudge'; as: Role; snippet: SnippetId; to: Strength; reason: string }
  | { type: 'decide'; as: Role; choice: 'A' | 'B' }
  | { type: 'note'; as: Role; text: string }
  | { type: 'signoff'; as: Role }
  /** 写作台上「结果解读」有了 Codex 写的新一稿，记进故事线，张老师才能拿它定稿 */
  | { type: 'keep'; as: Role; segs: Seg[] }
  | { type: 'proposeAnchor'; as: Role; anchor: Anchor['id']; value: string; reason: string }
  | { type: 'decideAnchor'; as: Role; card: string; choice: AnchorChoice }
  | { type: 'changeAnchor'; as: Role; anchor: Anchor['id']; value: string; reason: string }
  | { type: 'restoreAnchors'; as: Role }
  | { type: 'settleStale'; as: Role; id: string }
  | { type: 'resolveCard'; as: Role; card: string; result: string }
  | { type: 'message'; as: Role; to: Role; text: string }
  | { type: 'assign'; as: Role; to: Role; text: string }
  | { type: 'startTask'; as: Role; id: string; run?: string }
  | { type: 'finishTask'; as: Role; id: string }
  /** reply 空着：接了 Codex，回话在那趟活里。after、run、paras：见 Message */
  | { type: 'chat'; as: Role; bot: BotId; text: string; reply: string; after?: number; thread?: string; at?: string; run?: string; paras?: string[]; /** 只记这句话，里面要记住的、想法另外记。见 sync.ts */ plain?: boolean }
  | { type: 'chatName'; as: Role; bot: BotId; id: string; name: string }
  | { type: 'chatDrop'; as: Role; bot: BotId; id: string; t: number }
  /** 人在写作台上改一段 */
  | { type: 'pen'; as: Role; part: string; slot: string; text: string; at: string; after: number; only?: Role }
  /** 用回旧的一稿。另存成最新的，中间的都留着 */
  | { type: 'back'; as: Role; part: string; to: string; at: string; after: number; only?: Role }
  | { type: 'show'; as: Role; bot: BotId; what: Show['what']; say: string; thread?: string; t: number; at: string; after: number; paras: string[] }
  | { type: 'see'; as: Role; thread: string; upto: number }

export const RERUN = '要改，先记下'
export const PI_SAMPLE_WORDS = '样本先定 2011–2022 年的上市制造业企业，把主效应做扎实'

export function initialState(): AppState {
  return {
    schema: SCHEMA,
    epoch: 0,
    now: '周三 14:00',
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
    final: null,
    tested: false,
    looked: false,
    stale: { lit: 'check' },
    anchorStale: {},
    cards: [
      {
        id: 'c-stale', kind: 'stale', from: 'yi', to: 'jia', status: 'open', at: '周二', nodeId: 'lit',
        title: '变量说明更新了，「文献脉络与研究空白」用的是旧的',
      },
      {
        id: 'c-done', kind: 'review', from: 'yi', to: 'jia', status: 'done', at: '周三',
        title: '基准回归的解读', result: '复核通过，附 1 条批注',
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
    chats: [],
    pens: [],
    shows: [],
    ideas: [
      { id: 'i1', by: 'jia', text: '数字经济可能是通过缓解融资约束，才带动了绿色创新', at: '周一 10:20', open: { at: '周一 10:40', seq: 2.6 }, nodeId: 'idea', replies: [{ by: 'yi', kind: 'add', text: '融资约束可以先用利息支出占比来衡量。', at: '周一 11:02', seq: 2.7 }] },
    ],
    ideaView: 'self',
    steer: {},
    memos: [],
    memoOff: {},
    seen: { pi: {}, jia: {}, yi: {} },
    seq: 10,
  }
}

/* ---------- 选择器 ---------- */

/** 改过的锚点。录好的结果都是按旧锚点算的，照样能用，旁边标出来 */
export const changedAnchor = (s: AppState) => s.anchors.find((a) => a.value !== RECORDED_ANCHORS[a.id])
export const staleOf = (s: AppState, id: string) => s.anchorStale[id] ?? s.stale[id]

export const draftOf = (s: AppState, id?: Draft['id'] | null) => s.drafts.find((d) => d.id === id)
export const draftA = (s: AppState) => s.drafts.findLast((d) => d.branch === 'A')
export const currentDraft = (s: AppState) => draftOf(s, s.adopted) ?? draftA(s)
/** 拿 B 版和哪一稿比。不写就是它分出来的那一稿 */
export const comparePair = (s: AppState, a?: Draft['id']) => {
  const b = draftOf(s, 'B')
  const other = draftOf(s, a ?? b?.base)
  return other && b ? { a: other, b } : null
}
const ok = (d: Draft, id: Draft['checks'][number]['id']) => d.checks.find((c) => c.id === id)!.ok
export const jiaWords = (s: AppState) => s.utterances.findLast((u) => u.by === 'jia' && u.where === '结果解读与成文')
/** 这一稿是照哪句话写的 */
export const wordsOf = (s: AppState, d: Draft) => s.utterances.find((u) => u.id === d.said)
export const piNote = (s: AppState) => s.utterances.findLast((u) => u.by === 'pi' && u.where === '批注')
/** 这句批注有没有录好的改写。已经照着改过的不算 */
export const noteFits = (s: AppState, text: string) => {
  const d = currentDraft(s)
  return !!d && canReplayNote(text, d.branch) && !refsOf(d.segs).includes('t3.ciLow') && refsOf(d.segs).includes('t3.turning')
}

export function phaseOf(s: AppState): Phase {
  const d = currentDraft(s)
  if (!d) return 'empty'
  if (s.final && s.adopted === s.final) return 'final'
  if (s.adopted) return 'chosen'
  if (draftOf(s, 'B')) return 'forked'
  return d.cause !== 'codex' && !ok(d, 'claim') ? 'untested' : 'ready'
}
/** 总管接下来自己要做的：缺检验就补，补完写新的一稿，有批注就照着改。谁都不用点 */
export type AutoStep = 'test' | 'draft' | 'note'
export const AUTO: Record<AutoStep, string> = { test: 'Analyst 正在补倒 U 型检验（播放录好的示例）', draft: 'Writer 正在用表 3 写新的一稿（播放录好的示例）', note: 'Writer 正在照批注改（播放录好的示例）' }
export function autoStep(s: AppState): AutoStep | null {
  const a = draftA(s)
  if (a && a.cause !== 'codex' && !ok(a, 'claim')) return s.tested ? 'draft' : 'test'
  return piNote(s) && !piNote(s)!.outcome ? 'note' : null
}
/** 这一稿还没过的几条，照实列出来。只提醒，不挡定稿 */
export function lacksOf(s: AppState, d: Draft): string[] {
  const note = piNote(s)
  return [
    ...d.checks.filter((c) => !c.ok).map((c) => `没过「${REDLINES[c.id].name}」`),
    ...(d.adherence === 'drift' ? ['可能偏离了甲的原话'] : []),
    ...(s.tested && !s.looked ? ['表 3 乙还没看过'] : []),
    ...(changedAnchor(s) ? [OLD] : []),
    ...(note?.outcome === 'unrecorded' ? ['最近一条批注还没改进去'] : []),
  ]
}
export const OLD = '按旧锚点算的'
/** 子 Agent 现在是不是被叫停了 */
export const halted = (notes?: Steer[]) => notes?.findLast((x) => x.kind !== 'say')?.kind === 'stop'
export const isStopped = (s: AppState, key: string) => halted(s.steer[key])
/** 稳健性检验跑完几组：老师定稿以前，后两组一直在跑，随时能叫停、插话；定稿时交活。被叫停的那组，等人说了“接着做”才算 */
export function robust(s: AppState) {
  const held = ['r-robust-2', 'r-robust-3'].filter((k) => isStopped(s, k)).length
  const done = s.trace.some((e) => e.kind === 'final') ? 3 - held : 1
  return { held, done, over: done === 3 }
}
/** 这个副聊天归哪个 Bot */
export const botOfSub = (key: string): CoreBot => (/^r-(base|robust|utest)/.test(key) ? 'stat' : /^r-g-/.test(key) ? 'gate' : 'write')
/** 录好的这趟活替谁做的。他和 Bot 的主人都能打断、插话 */
export const whoFor = (key: string): Role | null => (/^r-(w|c|g|utest)/.test(key) ? 'jia' : null)
export const availableArtifacts = (s: AppState): ArtifactId[] => (s.tested ? ['t2', 't3'] : ['t2'])

export const inbox = (s: AppState, role: Role) => s.cards.filter((c) => c.status === 'open' && c.to === role)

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
/** real：接了 Codex 时，这一步的那趟活 */
export function nodeStatus(s: AppState, n: StepNode, real?: Pick<Run, 'status' | 'line'>): { tone: Tone; label: string; desc: string; when: string } {
  if (real && n.run) return { tone: real.status, label: { run: '运行中', ok: '做完了', warn: '没做成' }[real.status], desc: real.line, when: '' }
  const now = plainStatus(s, n)
  const stale = staleOf(s, n.id)
  if (!stale) return now
  const v = n.id === 'interpret' ? '正文' : '结果'
  const when = s.now.split(' ')[0]
  if (stale === 'rerun') return { tone: 'warn', label: `${v}要重做`, desc: '负责人说要重做', when }
  if (s.anchorStale[n.id]) return { tone: 'warn', label: OLD, desc: n.id === 'interpret' ? now.label : now.desc, when }
  return { tone: 'warn', label: `${v}可能过期`, desc: '变量说明更新了', when }
}
function plainStatus(s: AppState, n: StepNode): { tone: Tone; label: string; desc: string; when: string } {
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
      return { tone: 'ok', label: '已完成', desc: s.looked ? '表 3，乙看过了' : '表 3，乙还没看过', when: '周三' }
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

export function interpretStatus(s: AppState): { tone: Tone; label: string; desc: string; when: string } {
  const when = s.now.split(' ')[0]
  const d = currentDraft(s)
  if (!d) return jiaWords(s) ? { tone: 'warn', label: '没有录制', desc: '只有规则结果，没有生成段落', when } : { tone: 'idle', label: '未开始', desc: '甲还没说怎么写', when: '' }
  const name = draftName(d.id)
  switch (phaseOf(s)) {
    case 'untested':
      return { tone: 'warn', label: `${name}写好了`, desc: s.tested ? '表 3 有了，正在写新的一稿' : '有一句还没有检验，正在补', when }
    case 'forked':
      return { tone: 'ok', label: '有 A、B 两版', desc: '张老师还没选', when }
    case 'final':
      return { tone: 'ok', label: '已定稿', desc: name, when }
    default:
      return { tone: 'ok', label: `${name}写好了`, desc: s.adopted && draftOf(s, 'B') ? `张老师选了 ${d.branch} 版，还没定稿` : '还没定稿', when }
  }
}

const HAN = '一二三四五六七八九十'
/** A 版按先后叫初稿、第二稿、第三稿……，乙另写的叫 B 版 */
export const draftName = (id: Draft['id']) => (id === 'B' ? 'B 版' : id === 'v1' ? '初稿' : `第${HAN[Number(id.slice(1)) - 1] ?? id.slice(1)}稿`)

/* ---------- 状态迁移 ---------- */

const clock = (at: string) => at.split(' ').at(-1)!
const later = (a: string, b: string) => {
  const rank = (t: string) => '一二三四五六日'.indexOf(t[1]) * 10000 + Number(clock(t).replace(':', ''))
  return rank(a) >= rank(b) ? a : b
}

export function reduce(prev: AppState, a: Action): AppState {
  const s = structuredClone(prev)
  const push = (c: Omit<Card, 'id' | 'status'>) => {
    const card: Card = { status: 'open', ...c, id: `c${++s.seq}` }
    s.cards.push(card)
    return card
  }
  const log = (e: Omit<TraceEvent, 'id' | 'node' | 'branch'> & { node?: string; branch?: 'A' | 'B' }) =>
    s.trace.push({ node: 'interpret', branch: 'A', ...e, id: `t${++s.seq}` })
  const close = (c: Card, result: string) => Object.assign(c, { status: 'done', result })
  const say = (by: Role, text: string, where: string, slots: Slot[] = []) => {
    const u: AppState['utterances'][number] = { id: `u${++s.seq}`, by, text, at: s.now, where, slots }
    s.utterances.push(u)
    return u
  }
  // 故事线时间只往前走
  const tick = (at: string) => (s.now = later(s.now, at))
  const node = (id: string) => s.nodes.find((n) => n.id === id)

  if (isMemoAction(a)) return applyMemo(s, a) ? s : prev
  if (isIdeaAction(a)) return applyIdea(s, a) ? s : prev
  switch (a.type) {
    case 'say': {
      // 什么时候都能说，定稿以后也能。写出来的另存一稿，旧的不动
      if (a.as !== 'jia' || !a.text.trim()) return prev
      tick('周三 14:02')
      const { text } = a
      const u = say('jia', text, '结果解读与成文', a.slots)
      u.anchors = s.anchors.map((x) => ({ label: x.label, value: x.value }))
      // 甲改口时，以后一句为准：上一句带出来的锚点问题不用再问
      for (const c of s.cards) if (c.said && c.status === 'open') close(c, '甲换了说法，不用改了')
      const clash = detectAnchorConflict(text, s.anchors)
      if (clash) {
        u.clash = true
        openAnchorCard('jia', clash.anchor, clash.after, text, true)
      }
      const hit = replayWrite(s.tested ? 'v2' : 'v1', text, a.slots)
      u.outcome = hit ? 'ok' : 'unrecorded'
      if (hit) addDraft(hit, { cause: 'say', said: u.id }, '写初稿', '4.1 秒')
      else u.rule = pickByRule(a.slots)
      return s
    }
    case 'auto':
      if (autoStep(prev) !== a.step) return prev
      if (a.step === 'test') {
        tick('周三 14:06')
        s.tested = true
        s.nodes.push({ id: 'utest', title: '倒 U 型检验', zone: 'verify', owner: 'yi', reviewer: 'jia', x: 320, y: 604 })
        s.edges.push({ id: 'e-ut-int', source: 'utest', target: 'interpret' }, { id: 'e-base-ut', source: 'baseline', target: 'utest' })
        log({ node: 'utest', kind: 'code', title: '倒 U 型检验', detail: `${DATASET.file} 生成表 3（#7c02）`, at: `${s.now}，0.6 秒` })
      } else if (a.step === 'draft') {
        tick('周三 14:08')
        const base = draftA(s)!
        const words = wordsOf(s, base)!
        addDraft(replayWrite('v2', words.text, words.slots)!, { cause: 'test', said: base.said, base: base.id }, '用表 3 写新的一稿', '3.9 秒')
      } else {
        tick('周四 15:43')
        const base = currentDraft(s)!
        piNote(s)!.outcome = 'ok'
        addDraft(replayNote(base.segs, base.decisions), { cause: 'note', said: base.said, base: base.id, branch: base.branch }, '照批注写新的一稿', '3.6 秒')
      }
      return s
    case 'looked':
      if (a.as !== 'yi' || !s.tested || s.looked) return prev
      tick('周四 15:20')
      s.looked = true
      log({ kind: 'decide', by: 'yi', title: '乙看过了表 3 和正文', detail: '', at: s.now })
      return s
    case 'rejudge': {
      const base = draftA(s)
      if (a.as !== 'yi' || !s.tested || !base || base.cause === 'codex' || !ok(base, 'claim') || draftOf(s, 'B') || !canReplayRejudge(a.snippet, a.to)) return prev
      tick('周四 15:20')
      const reason = a.reason.trim() ? a.reason : '乙要求的，没写理由'
      if (a.reason.trim()) say('yi', reason, '改判规范')
      s.looked = true
      log({ kind: 'rejudge', branch: 'B', by: 'yi', title: '要求另写一版', detail: `「${SNIPPETS[a.snippet].name}」从没用改为用上。`, quote: reason, at: s.now })
      addDraft(replayRejudge(base.decisions, reason), { cause: 'peer', said: base.said, base: base.id, id: 'B', branch: 'B' }, '按乙的意见另写一版', '3.8 秒')
      return s
    }
    case 'decide': {
      // 随时能选，也能改主意
      const d = a.choice === 'A' ? draftA(s) : draftOf(s, 'B')
      if (a.as !== 'pi' || !d || !draftOf(s, 'B') || s.adopted === d.id) return prev
      tick('周四 15:40')
      s.adopted = d.id
      log({ kind: 'decide', branch: a.choice, by: 'pi', title: `张老师采用 ${a.choice} 版`, detail: '', at: s.now })
      return s
    }
    case 'note': {
      if (a.as !== 'pi' || !a.text.trim() || !s.drafts.length) return prev
      tick('周四 15:40')
      const u = say('pi', a.text, '批注')
      // 录过的，写作 Bot 自己接着改，见 autoStep；没录过的照实说
      if (!noteFits(s, a.text)) u.outcome = 'unrecorded'
      s.messages.push({ id: `m${++s.seq}`, from: 'pi', to: 'jia', text: a.text, at: s.now })
      return s
    }
    case 'signoff': {
      // 有稿子就能定。没过的几条记在旁边，不挡
      const d = currentDraft(s)
      if (a.as !== 'pi' || !d || phaseOf(s) === 'final') return prev
      tick('周四 16:20')
      s.adopted = s.final = d.id
      finishTasks('interpret')
      log({ kind: 'final', branch: d.branch, by: 'pi', title: `张老师定稿了，用的是${d.id === 'B' ? ' ' : ''}${draftName(d.id)}`, detail: lacksOf(s, d).join('，'), at: s.now, draft: d.id })
      if (robust(s).over) finishTasks('robust')
      return s
    }
    case 'keep':
      if (!a.segs.length || s.drafts.some((d) => JSON.stringify(d.segs) === JSON.stringify(a.segs))) return prev
      addDraft({ segs: a.segs, decisions: [] }, { cause: 'codex' }, '写了新的一稿', 'Codex 写的')
      return s
    case 'proposeAnchor': {
      const anchor = s.anchors.find((x) => x.id === a.anchor)!
      const value = a.value.trim()
      const reason = a.reason.trim() ? a.reason : ''
      if (a.as === 'pi' || !value || value === anchor.value) return prev
      if (s.cards.some((c) => c.kind === 'anchor' && c.status === 'open' && c.from === a.as && c.change!.anchor === a.anchor && c.change!.after === value)) return prev
      if (reason) say(a.as, reason, `${anchor.label}变更提议`)
      openAnchorCard(a.as, a.anchor, value, reason)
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
      // 张老师自己改：界面先列出哪几步要重算，确认后才走到这里
      const x = s.anchors.find((k) => k.id === a.anchor)!
      const value = a.value.trim()
      if (a.as !== 'pi' || !value || value === x.value) return prev
      const reason = a.reason.trim() ? a.reason : ''
      const c = push({ kind: 'anchor', from: 'pi', to: 'pi', at: s.now, title: `${x.label}：${x.value} 改为 ${value}`, change: { anchor: x.id, before: x.value, after: value, reason, beforeAt: x.confirmedAt, approvedAt: s.now } })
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
      const from = s.anchorStale[c.nodeId!] ? s.anchorStale : s.stale
      if (a.result === RERUN) from[c.nodeId!] = 'rerun'
      else {
        delete from[c.nodeId!]
        log({ node: c.nodeId!, kind: 'decide', by: a.as, title: '看过了，旧结果接着用', detail: '', at: s.now })
      }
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
      // Bot 的主人、派这趟活的人能打断、插话；已经交活的不行（还在放过程的那几个，状态里还没有，放行）
      const bot = botOfSub(a.key)
      if (![botOf(bot).owner, whoFor(a.key)].includes(a.as) || !/^r-.+-\d+$/.test(a.key) || isHandedIn(prev, a.key)) return prev
      const stop = isStopped(s, a.key)
      const list = (s.steer[a.key] ??= [])
      const who = `${spaced(botOf(bot).name)}的子 Agent ${a.key.split('-').at(-1)}`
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
        // 人说的优先。和锚点对不上也照做，附一句提醒
        const clash = detectAnchorConflict(a.text, s.anchors)
        list.push({ by: a.as, kind: 'say', text: a.text, at: s.now, ...(clash && { warn: `和主样本（${clash.before}）对不上` }) })
        note(`引导了${who}`, a.text)
        // 停着的，说完就接着做
        if (stop) list.push({ by: a.as, kind: 'go', text: '', at: s.now })
      }
      if (robust(s).over) finishTasks('robust')
      return s
    }
    case 'startTask': {
      // 张老师派的任务，同学让 Bot 开工，地图上就自动多一步
      const m = s.messages.find((x) => x.id === a.id)
      if (m?.task !== 'open' || m.to !== a.as || m.nodeId) return prev
      const id = `n${++s.seq}`
      s.nodes.push({ id, title: shortTitle(m.text), zone: 'verify', owner: a.as, reviewer: a.as === 'jia' ? 'yi' : 'jia', ...freeSpot(s), task: m.id, ...(a.run && { run: a.run }) })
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
      const keep = !a.plain && toRemember(a.text)
      if (keep && mayTeach(a.as, a.bot)) applyMemo(s, { type: 'memoAdd', as: a.as, bot: a.bot, text: keep })
      const idea = !a.plain && toIdea(a.text)
      if (idea && (a.bot === 'main' || a.bot === homeOf(a.as)) && !ideaWhyNot(s, a.as, idea)) applyIdea(s, { type: 'ideaAdd', as: a.as, text: idea })
      const more = { at: a.at ?? s.now, after: a.after, ...(a.thread && { thread: a.thread }) }
      s.messages.push({ id: `m${++s.seq}`, from: a.as, to: a.bot, text: a.text, ...more, ...(a.run && { run: a.run, paras: a.paras }) })
      if (a.reply) s.messages.push({ id: `m${++s.seq}`, from: a.bot, to: a.as, text: a.reply, ...more })
      if (a.thread) chatOf(a.bot, a.as, a.thread)
      return s
    }
    case 'chatName':
      if (!a.name.trim()) return prev
      chatOf(a.bot, a.as, a.id).name = [...a.name.trim()].slice(0, 30).join('')
      return s
    case 'chatDrop': {
      // 总管的第一个对话是大家的故事线，不归哪个人删
      if (!a.id && a.bot === 'main') return prev
      const c = chatOf(a.bot, a.as, a.id)
      if (a.id) c.off = true
      else Object.assign(c, { name: undefined, cut: { seq: s.seq, t: a.t } })
      return s
    }
    case 'pen': {
      // 连着改同一段，只留最后的样子
      const had = s.pens.at(-1)
      const { as, type: _, ...pen } = a
      if (had && had.by === as && had.slot === a.slot && had.after === a.after) Object.assign(had, { text: a.text, at: a.at })
      else s.pens.push({ id: `e${++s.seq}`, by: as, ...pen })
      return s
    }
    case 'back':
      s.pens.push({ id: `e${++s.seq}`, by: a.as, part: a.part, back: a.to, at: a.at, after: a.after, ...(a.only && { only: a.only }) })
      return s
    case 'show':
      s.shows.push({ id: `p${++s.seq}`, by: a.as, bot: a.bot, what: a.what, say: a.say, t: a.t, at: a.at, after: a.after, paras: a.paras, ...(a.thread && { thread: a.thread }) })
      if (a.thread) chatOf(a.bot, a.as, a.thread)
      return s
    case 'see':
      s.seen[a.as] ??= {}
      if ((s.seen[a.as][a.thread] ?? 0) >= a.upto) return prev
      s.seen[a.as][a.thread] = a.upto
      return s
  }

  function chatOf(bot: BotId, by: Role, id: string) {
    const had = s.chats.find((c) => c.bot === bot && c.by === by && c.id === id)
    if (had) return had
    const c: AppState['chats'][number] = { id, bot, by, order: ++s.seq }
    s.chats.push(c)
    return c
  }
  /** 地图上的一步完成了，对应的任务跟着完成 */
  function finishTasks(nodeId: string) {
    for (const m of s.messages) if (m.nodeId === nodeId && m.task === 'open') m.task = 'done'
  }
  /** 写好一稿，另存在后面，旧的不动。张老师选过的，又有了新的，就等他再选 */
  function addDraft(hit: Replay, from: Pick<Draft, 'cause' | 'said' | 'base'> & { id?: string; branch?: 'A' | 'B' }, title: string, cost: string) {
    const { id = `v${s.drafts.filter((x) => x.branch === 'A').length + 1}`, branch = 'A', ...rest } = from
    const d: Draft = {
      id, branch, ...rest, segs: hit.segs, decisions: hit.decisions, at: s.now,
      checks: runRedlines(hit.segs, availableArtifacts(s)),
      adherence: checkAdherence(hit.segs, s.utterances.find((u) => u.id === from.said)?.slots ?? [], hit.decisions),
    }
    s.drafts.push(d)
    s.adopted = from.cause === 'note' && s.adopted ? id : null
    log({ kind: 'write', branch, title, detail: draftName(id), at: `${clock(s.now)}，${cost}`, draft: id })
    log({ kind: 'check', branch, title: '红线检查', detail: `${passedCount(d.checks)}/3 通过`, at: `${clock(s.now)}，0.1 秒`, draft: id })
  }
  function openAnchorCard(from: Role, id: Anchor['id'], after: string, reason: string, said?: boolean) {
    const x = s.anchors.find((k) => k.id === id)!
    push({ kind: 'anchor', from, to: 'pi', at: s.now, title: `${x.label}：${x.value} 改为 ${after}`, change: { anchor: id, before: x.value, after, reason }, ...(said && { said }) })
  }
  /** 锚点的唯一写入口：更新值，收掉基于旧值的提议，再给下游标上 */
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
      push({ kind: 'stale', from: 'pi', to: n.owner, at: s.now, nodeId: n.id, title, change })
    }
  }
}

/** 已经按现在的锚点做出结果的步骤。锚点一改，这些都标上“按旧锚点算的” */
export const usesAnchors = (s: AppState) =>
  s.nodes.filter((n) => n.zone === 'verify' && !n.side && !n.task && !n.idea && (n.id !== 'interpret' || s.drafts.length > 0))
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
/** 把这个锚点改成这个值的代价：改回原来的就没事，否则哪几步要重算 */
export const anchorCost = (s: AppState, id: Anchor['id'], value: string) => ({
  back: value.trim() === RECORDED_ANCHORS[id] && s.anchors.every((x) => x.id === id || x.value === RECORDED_ANCHORS[x.id]),
  steps: usesAnchors(s),
})
const anchorTitle = (choice: AnchorChoice, label: string, c: NonNullable<Card['change']>) =>
  choice === 'approve' ? `张老师批准把${label}改成 ${c.after}` : choice === 'keep' ? `张老师没批准改${label}，还是 ${c.before}` : `张老师没改${label}，另开一条支线试 ${c.after}`

/* ---------- 演示进度：每一格都是真实动作的回放 ---------- */

export const STAGES: { name: string; actions: Action[] }[] = [
  { name: '等甲说一句', actions: [] },
  { name: '初稿写好了，有一句还没有检验', actions: [{ type: 'say', as: 'jia', text: JIA_WORDS, slots: detectSlots(JIA_WORDS) }] },
  { name: '表 3 出来了，乙还没看过', actions: [{ type: 'auto', step: 'test' }] },
  { name: '第二稿写好了', actions: [{ type: 'auto', step: 'draft' }] },
  { name: '乙另写了一版', actions: [{ type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: YI_REASON }] },
  { name: '张老师选了 A 版，写了批注', actions: [{ type: 'decide', as: 'pi', choice: 'A' }, { type: 'note', as: 'pi', text: PI_NOTE }] },
  { name: '照批注写了第三稿', actions: [{ type: 'auto', step: 'note' }] },
  { name: '定稿了', actions: [{ type: 'signoff', as: 'pi' }] },
]
export const stateAt = (stage: number) =>
  STAGES.slice(0, stage + 1).flatMap((x) => x.actions).reduce(reduce, initialState())

export function stageOf(s: AppState): number {
  if (autoStep(s) === 'note') return 5
  switch (phaseOf(s)) {
    case 'empty': return 0
    case 'untested': return s.tested ? 2 : 1
    case 'ready': return 3
    case 'forked': return 4
    case 'chosen': return 6
    case 'final': return 7
  }
}
