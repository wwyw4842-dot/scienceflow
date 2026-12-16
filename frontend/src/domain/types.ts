/** 角色标识与后端约定一致：?as=pi|jia|yi */
export type Role = 'pi' | 'jia' | 'yi'

/** 与工程规格 skill_decisions.strength 一致。界面文案见 copy.ts 的 STRENGTH_LABEL。 */
export type Strength = 'default' | 'suggest' | 'off'

export interface Anchor {
  id: 'question' | 'hypothesis' | 'measure' | 'sample'
  label: string
  value: string
  confirmedAt: string
  /** 第几个动作改的。没改过就没有 */
  seq?: number
}

export interface Slot {
  id: 'strength' | 'object' | 'model'
  label: string
  value: string
}

export interface Decision {
  snippet: SnippetId
  strength: Strength
  by: 'llm' | 'code' | 'rule' | 'human'
  reason: string
  /** 前置保护命中：原话锁定了同一槽位 */
  overridden?: boolean
}

export type SnippetId = 'conservative' | 'threeLine' | 'coefReport' | 'litExpand' | 'turningPoint' | 'logUnit'

/** 正文片段。数字只能以 ref 形式出现，值从统计产物读取。 */
export type Seg = string | { ref: NumRef } | { mark: 'a' | 'b'; text: Seg[] }
export type NumRef = `${ArtifactId}.${string}`
export type ArtifactId = 't2' | 't3'

export interface Check {
  id: 'backlink' | 'claim' | 'unit'
  ok: boolean
  /** 作者把论断标成待检验假说后，红线不再阻断，但也不算通过 */
  deferred?: boolean
}

export interface Draft {
  id: 'v1' | 'v2' | 'B' | 'v3'
  branch: 'A' | 'B'
  segs: Seg[]
  decisions: Decision[]
  checks: Check[]
  adherence: 'ok' | 'drift' | 'rejudged'
  at: string
}

export interface Utterance {
  id: string
  by: Role
  text: string
  at: string
  where: string
  slots: Slot[]
  /** 甲说想法后的结果。没有录制、碰到锚点时，也随这句话留着，不会因为再说一句就丢掉 */
  outcome?: 'ok' | 'unrecorded' | 'conflict'
  /** 说这句话时的锚点。之后锚点改了，记录也不跟着变 */
  anchors?: { label: string; value: string }[]
  rule?: Decision[]
}

export type Zone = 'explore' | 'verify'
export interface StepNode {
  id: string
  title: string
  zone: Zone
  owner: Role
  reviewer?: Role
  x: number
  y: number
  /** 张老师没改锚点，另开的支线。写明试的是什么 */
  side?: string
  /** 张老师派的任务开工后自动出现的一步，对应哪条消息 */
  task?: string
  /** 由哪个想法来的 */
  idea?: string
}
export interface StepEdge {
  id: string
  source: string
  target: string
}

export type CardType = 'review' | 'signoff' | 'conflict' | 'handoff' | 'stale'
export type CardKind =
  | 'review'
  | 'abReview'
  | 'applyNote'
  | 'signoff'
  | 'anchor'
  | 'abConflict'
  | 'handoff'
  | 'handoffReturn'
  | 'stale'

export interface Card {
  id: string
  type: CardType
  kind: CardKind
  from: Role
  to: Role
  title: string
  body: string
  at: string
  status: 'draft' | 'open' | 'done'
  result?: string
  doneAt?: string
  /** handoff：发起人补充的一句话 */
  note?: string
  /** anchor：变更提议 */
  change?: { anchor: Anchor['id']; before: string; after: string; reason: string; beforeAt?: string; approvedAt?: string }
  /** stale：受影响的步骤 */
  nodeId?: string
}

export type TraceKind = 'say' | 'gate' | 'write' | 'check' | 'code' | 'recheck' | 'rejudge' | 'wait' | 'decide' | 'final'
export interface TraceEvent {
  id: string
  node: string
  kind: TraceKind
  branch: 'A' | 'B'
  by?: Role
  title: string
  detail: string
  quote?: string
  at: string
  draft?: Draft['id']
  /** 只有这几个人看得到。不写就是都能看 */
  only?: Role[]
}

export type Phase =
  | 'empty'
  | 'unrecorded'
  | 'blocked'
  | 'passed'
  | 'forked'
  | 'decided'
  | 'signoff'
  | 'final'

export type BotId = 'main' | 'write' | 'stat' | 'check' | 'gate'
/** 能发消息的一方：人或 Bot */
export type Party = Role | BotId

export interface Message {
  id: string
  from: Party
  to: Party
  text: string
  at: string
  /** task：张老师派的任务 */
  task?: 'open' | 'done'
  /** 任务对应地图上的哪一步。那一步完成，任务自动完成 */
  nodeId?: string
}

/** no：和锚点对不上，没有照做 */
export interface Steer { by: Role; kind: 'stop' | 'say' | 'go'; text: string; at: string; no?: boolean }

/** 新写的想法给谁看，由张老师定：只有本人、本人和张老师、大家 */
export type IdeaView = 'self' | 'pi' | 'all'
/** 想法。没有 open 就还没公开 */
export interface Idea {
  id: string
  by: Role
  /** 原话，记下以后谁都不能改 */
  text: string
  at: string
  /** 写下时张老师设的是“本人和张老师”。写下以后不再变 */
  pi?: boolean
  open?: { at: string; seq: number }
  /** 没公开就不想要了 */
  dropped?: boolean
  replies: { by: Role; kind: 'like' | 'add' | 'ask'; text: string; at: string; seq: number }[]
  /** 张老师说试试看 */
  tried?: { at: string; seq: number }
  /** 公开后在地图上的那一步 */
  nodeId?: string
}

/** 长期许可：批准过一次，以后同样的事不用再问 */
export type GrantId = 'stat-return'

export interface AppState {
  schema: number
  /** 每次跳转或重来都会换一个值，用来作废还没落地的回放 */
  epoch: number
  now: string
  phase: Phase
  anchors: Anchor[]
  nodes: StepNode[]
  edges: StepEdge[]
  utterances: Utterance[]
  drafts: Draft[]
  adopted: Draft['id'] | null
  hypothesis: boolean
  utest: 'none' | 'added' | 'done'
  reviewedByPeer: boolean
  /** 张老师说先不定稿 */
  held: boolean
  /** 上游更新后受影响的步骤：check 等主责人核对，rerun 主责人已决定重跑 */
  stale: Record<string, 'check' | 'rerun'>
  /** 因锚点变更受影响的步骤，锚点改回时一起清掉 */
  anchorStale: Record<string, 'check' | 'rerun'>
  cards: Card[]
  trace: TraceEvent[]
  messages: Message[]
  ideas: Idea[]
  ideaView: IdeaView
  /** 人对子 Agent 说过的话：打断、引导、接着做。键是副聊天的编号 */
  steer: Record<string, Steer[]>
  /** 人手动加的、批准 Bot 记的记忆。其余的从原话、决定和结果推导 */
  memos: { id: string; bot: BotId; text: string; by: Role; at: string; from: '手动加的' | '批准的' }[]
  /** 停用的记忆，不删除 */
  memoOff: Record<string, { at: string; why: string; undo?: Role }>
  /** Bot 想记的几条，批准了没有 */
  memoAsk: Record<string, { keep: boolean; text: string }>
  grants: Partial<Record<GrantId, { by: Role; at: string }>>
  /** 乙说先不跑检验 */
  declined: boolean
  /** 每个人在每个会话里看到第几条 */
  seen: Record<Role, Record<string, number>>
  seq: number
}
