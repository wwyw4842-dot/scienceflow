/** 角色标识与后端约定一致：?as=pi|jia|yi */
export type Role = 'pi' | 'jia' | 'yi' | `${number}`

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
}

export interface Draft {
  /** A 版按先后是 v1、v2、v3……，乙另写的是 B。新的往后加，旧的都留着 */
  id: string
  branch: 'A' | 'B'
  /** 为什么有这一稿：甲说了一句、补上了检验、乙另写、张老师写了批注、Codex 写的 */
  cause: 'say' | 'test' | 'peer' | 'note' | 'codex'
  /** 照哪一句写的 */
  said?: string
  /** 从哪一稿改来的 */
  base?: string
  segs: Seg[]
  decisions: Decision[]
  checks: Check[]
  adherence: 'ok' | 'drift' | 'rejudged'
  at: string
  /** 写出来时，后端的事件收到第几号。写作台靠它排先后 */
  after?: number
}

export interface Utterance {
  id: string
  by: Role
  text: string
  at: string
  where: string
  slots: Slot[]
  /** 写出来了，还是没有录制。张老师的批注没有这一项，就是还没照着改 */
  outcome?: 'ok' | 'unrecorded'
  /** 和主样本对不上。照样记、照样写，另外告诉张老师 */
  clash?: boolean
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
  /** 接了 Codex，这一步是后端的哪趟活 */
  run?: string
}
export interface StepEdge {
  id: string
  source: string
  target: string
}

export interface Card {
  id: string
  kind: 'review' | 'anchor' | 'stale'
  from: Role
  to: Role
  title: string
  at: string
  status: 'open' | 'done'
  result?: string
  /** anchor：甲的原话带出来的，不是专门提议的 */
  said?: boolean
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

/** 这一段走到哪了。从稿子推出来，只用来显示，不用来拦人 */
export type Phase = 'empty' | 'untested' | 'ready' | 'forked' | 'chosen' | 'final'

/** 固定的五个预置模块席位 */
export type CoreBot = 'main' | 'write' | 'stat' | 'check' | 'gate'
/** 可选挂载的 7 大业务能力模块（toolbox 始终内置挂载） */
export type ModuleId = 'memory' | 'norms' | 'notes' | 'stats' | 'tables' | 'checks' | 'messages'
/** 自己建的，编号由后端给。只有建它的人看得到 */
export type OwnId = string & { readonly own: true }
export type BotId = CoreBot | OwnId
export interface PresetOverride {
  id: CoreBot
  name?: string
  mark?: string
  job?: string
  soul?: string
  modules?: ModuleId[]
  canWriteDraft?: boolean
  canSaveTable?: boolean
}
export interface OwnBot {
  id: OwnId
  name: string
  mark?: string
  job: string
  who: Role
  at: string
  color?: string
  soul?: string
  modules?: ModuleId[]
  canWriteDraft?: boolean
  canSaveTable?: boolean
  off?: boolean
}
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
  /** 说这句话时，后端的事件收到第几号。后来开工的排在它后面 */
  after?: number
  /** 在哪个对话里说的。没有就是第一个 */
  thread?: string
  /** 说了这句，后端开的是哪趟活 */
  run?: string
  /** 说这句话时带上的稿子，按段号排。Bot 说“第 2 段”，就是这里的第 2 个 */
  paras?: string[]
}

/** 跟一个 Bot 的一个对话。id 空着是第一个。没开过口的不存 */
export interface Chat { id: string; bot: BotId; by: Role; name?: string; order: number; off?: boolean; /** 第一个对话删不掉，只把这之前的收起来 */ cut?: { seq: number; t: number } }
/** 人动过稿子：改了一段，或者用回旧的一稿 */
export interface Pen { id: string; by: Role; part: string; at: string; after: number; slot?: string; text?: string; back?: string; /** 只有本人看得到的段落，改了也只有本人看得到 */ only?: Role }
/** 放过的录制。没接 Codex 时用。t：哪一刻开始放的 */
export interface Show { id: string; by: Role; bot: BotId; thread?: string; what: 'write' | 'edit' | 'lab'; say: string; t: number; after: number; at: string; paras: string[] }

/** warn：照做了，附一句提醒，比如和锚点对不上 */
export interface Steer { by: Role; kind: 'stop' | 'say' | 'go'; text: string; at: string; warn?: string }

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

export interface AppState {
  schema: number
  /** 每次跳转或重来都会换一个值，用来作废还没落地的回放 */
  epoch: number
  now: string
  anchors: Anchor[]
  nodes: StepNode[]
  edges: StepEdge[]
  utterances: Utterance[]
  drafts: Draft[]
  /** 张老师选的那一稿。又写了新的，就清空，等他再选；没选时看最新一稿 */
  adopted: Draft['id'] | null
  /** 最近一次定稿的是哪一稿。以后再改也不动它 */
  final: Draft['id'] | null
  /** 倒 U 型检验跑过了，表 3 已经有了 */
  tested: boolean
  /** 乙看过表 3 和正文了 */
  looked: boolean
  /** 上游更新后受影响的步骤：check 等主责人核对，rerun 主责人已决定重跑 */
  stale: Record<string, 'check' | 'rerun'>
  /** 因锚点变更受影响的步骤，锚点改回时一起清掉 */
  anchorStale: Record<string, 'check' | 'rerun'>
  cards: Card[]
  trace: TraceEvent[]
  messages: Message[]
  chats: Chat[]
  pens: Pen[]
  shows: Show[]
  ideas: Idea[]
  ideaView: IdeaView
  /** 人对子 Agent 说过的话：打断、引导、接着做。键是副聊天的编号 */
  steer: Record<string, Steer[]>
  /** 人手动加的记忆。其余的从原话、决定和结果推导 */
  memos: { id: string; bot: BotId; text: string; by: Role; at: string }[]
  /** 停用的记忆，不删除 */
  memoOff: Record<string, { at: string; why: string; undo?: Role }>
  /** 每个人在每个会话里看到第几条 */
  seen: Record<Role, Record<string, number>>
  seq: number
}

/** 成员目录只带显示名和角色。仅有固定 Bot 的账号需要 owner。 */
export interface TeamMember { name: string; role: 'mentor' | 'member'; me: boolean; owner?: Role }

/** 张老师看每个人有没有 key。永远只有最后四位 */
export interface KeyRow { person: Role; set: boolean; tail?: string | null }

/** 全组的一份资料。bot 空着就是人传的；v：同名的第几版 */
export interface TeamFile { id: string; name: string; who: Role; bot: BotId | ''; size: number; v: number; at: string; src: string }
