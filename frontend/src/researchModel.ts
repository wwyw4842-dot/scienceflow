import type { Edge, Node } from '@xyflow/react'

export type ResearchRow = { id: string; by: string; at: string }
export type ResearchAsset = ResearchRow & { name: string; folder: string; version: number; size: number }
export type ResearchAnchor = ResearchRow & { kind: string; text: string }
export type ResearchMessage = ResearchRow & { text: string }
export type ResearchHistory = ResearchRow & { text: string; files: string[]; state: string }
export type ResearchTask = ResearchRow & {
  title: string
  state: string
  person: string
  anchor: string
  source: string
  history: ResearchHistory[]
}
export type ResearchProjectSummary = { id: string; title: string }
export type ResearchProject = {
  id: string
  title: string
  direction: string
  members: string[]
  rev: number
  anchors: ResearchAnchor[]
  folders: (ResearchRow & { name: string })[]
  files: ResearchAsset[]
  tasks: ResearchTask[]
  messages: ResearchMessage[]
}
export type ResearchData = {
  projects: ResearchProjectSummary[]
  project: ResearchProject | null
  people: Record<string, string>
  me: string
  bots: { id: string; name: string; job: string }[]
  chat: { question: string; answer: string; bot: string }[]
}

export type TaskTone = 'ok' | 'run' | 'warn' | 'idle'

export type MapSelection =
  | { kind: 'task'; id: string }
  | { kind: 'anchor'; id: string }
  | { kind: 'message'; id: string }
  | null

export const DEMO_PROJECT_ID = 'demo'

export const projectStorageKey = (group: string, user: string) => `research.${group}.${user}`
export const mapStorageKey = (group: string, user: string) => `research.map.${group}.${user}`

export function resolveMapChoice(saved: string | null, projects: ResearchProjectSummary[]): string {
  if (!saved || saved === DEMO_PROJECT_ID) return DEMO_PROJECT_ID
  return projects.some((p) => p.id === saved) ? saved : DEMO_PROJECT_ID
}

export function taskTone(state: string): TaskTone {
  if (state === '已定稿') return 'ok'
  if (state === '需调整') return 'warn'
  if (state === '待领取') return 'idle'
  return 'run'
}

export const TONE_DOT: Record<TaskTone, string> = {
  ok: 'g',
  run: 'b',
  warn: 'a',
  idle: 'x',
}

export function uniqueTaskFiles(task: ResearchTask, files: ResearchAsset[]): ResearchAsset[] {
  const seen = new Set<string>()
  const result: ResearchAsset[] = []
  for (let i = task.history.length - 1; i >= 0; i--) {
    for (const fid of task.history[i].files) {
      if (seen.has(fid)) continue
      const asset = files.find((f) => f.id === fid)
      if (asset) {
        seen.add(fid)
        result.push(asset)
      }
    }
  }
  return result
}

export type ResearchTaskCardData = {
  task: ResearchTask
  tone: TaskTone
  assignee: string
  anchorLabel: string
  fileCount: number
  latestNote: string
  selected: boolean
  onSelect: (sel: MapSelection) => void
}

export type ResearchMessageCardData = {
  message: ResearchMessage
  author: string
  selected: boolean
  onSelect: (sel: MapSelection) => void
}

export type ResearchAnchorRailData = {
  anchors: ResearchAnchor[]
  railWidth: number
  slots: number[]
  selectedAnchorId: string | null
  onSelect: (sel: MapSelection) => void
}

const CARD_W = 212
const COL_GAP = 24
const ROW_GAP = 148
const MAX_COLS = 3
const ANCHOR_X = 24
const ANCHOR_Y = 272

function slotPositions(count: number): number[] {
  const n = Math.max(1, count)
  if (n === 1) return [0.5]
  return Array.from({ length: n }, (_, i) => 0.14 + (0.72 * i) / (n - 1))
}

export function buildResearchMap(
  project: ResearchProject,
  people: Record<string, string>,
  selection: MapSelection,
  onSelect: (sel: MapSelection) => void,
): {
  nodes: Node[]
  edges: Edge[]
  fitIds: string[]
  railWidth: number
  defaultSelection: MapSelection
} {
  const nameOf = (id: string) => people[id] ?? '原成员'
  const anchorCount = project.anchors.length
  const slots = slotPositions(Math.max(anchorCount, 3))
  const cols = Math.min(MAX_COLS, Math.max(3, project.tasks.length, project.messages.length))
  const gridWidth = cols * CARD_W + (cols - 1) * COL_GAP
  const railWidth = Math.max(720, gridWidth, anchorCount * 176 + 150)

  const anchorIndex = new Map<string, number>()
  project.anchors.forEach((a, idx) => anchorIndex.set(a.id, idx))

  const nodes: Node[] = []
  const edges: Edge[] = []
  const fitIds: string[] = ['lab-ex', 'anchors', 'lab-ve']

  // Explore zone (project discussions) grows upward above anchor rail
  const msgCount = project.messages.length
  const msgRows = msgCount ? Math.ceil(msgCount / MAX_COLS) : 0
  const exploreTopY = msgRows ? ANCHOR_Y - 82 - msgRows * ROW_GAP : 122

  nodes.push({ id: 'band', type: 'band', position: { x: -1200, y: ANCHOR_Y - 1172 }, data: {}, zIndex: -2 })
  nodes.push({ id: 'lab-ex', type: 'label', position: { x: ANCHOR_X + 4, y: exploreTopY - 40 }, data: { zone: 'explore' }, zIndex: -1 })
  nodes.push({ id: 'lab-ve', type: 'label', position: { x: ANCHOR_X + 4, y: ANCHOR_Y + 94 }, data: { zone: 'verify' }, zIndex: -1 })

  nodes.push({
    id: 'anchors',
    type: 'anchors',
    position: { x: ANCHOR_X, y: ANCHOR_Y },
    data: {
      anchors: project.anchors,
      railWidth,
      slots,
      selectedAnchorId: selection?.kind === 'anchor' ? selection.id : null,
      onSelect,
    } satisfies ResearchAnchorRailData,
    zIndex: 3,
  })

  project.messages.forEach((m, i) => {
    const col = i % MAX_COLS
    const row = Math.floor(i / MAX_COLS)
    const id = `msg-${m.id}`
    const x = ANCHOR_X + col * (CARD_W + COL_GAP)
    const y = exploreTopY + row * ROW_GAP
    nodes.push({
      id,
      type: 'explore',
      position: { x, y },
      data: {
        message: m,
        author: nameOf(m.by),
        selected: selection?.kind === 'message' && selection.id === m.id,
        onSelect,
      } satisfies ResearchMessageCardData,
      zIndex: 2,
    })
    fitIds.push(id)
    const targetSlot = Math.min(slots.length - 1, Math.floor(((col + 0.5) / MAX_COLS) * slots.length))
    edges.push({
      id: `e-${id}`,
      source: id,
      sourceHandle: 'b',
      target: 'anchors',
      targetHandle: `t${targetSlot}`,
      className: 'edge-idea',
    })
  })

  const verifyTopY = ANCHOR_Y + 132
  project.tasks.forEach((t, i) => {
    const col = i % MAX_COLS
    const row = Math.floor(i / MAX_COLS)
    const id = `task-${t.id}`
    const x = ANCHOR_X + col * (CARD_W + COL_GAP)
    const y = verifyTopY + row * ROW_GAP
    const anchorObj = project.anchors.find((a) => a.id === t.anchor)
    const anchorLabel = anchorObj?.kind || t.source || '独立任务'
    const attached = uniqueTaskFiles(t, project.files)
    const latest = t.history.at(-1)
    const latestNote = latest?.text || (latest ? `${nameOf(latest.by)} · ${latest.state}` : '等待开始')

    nodes.push({
      id,
      type: 'task',
      position: { x, y },
      data: {
        task: t,
        tone: taskTone(t.state),
        assignee: t.person ? nameOf(t.person) : '开放领取',
        anchorLabel,
        fileCount: attached.length,
        latestNote,
        selected: selection?.kind === 'task' && selection.id === t.id,
        onSelect,
      } satisfies ResearchTaskCardData,
      zIndex: 2,
    })
    fitIds.push(id)
    const idx = t.anchor && anchorIndex.has(t.anchor) ? anchorIndex.get(t.anchor)! : Math.floor(slots.length / 2)
    edges.push({
      id: `e-${id}`,
      source: 'anchors',
      sourceHandle: `b${Math.min(idx, slots.length - 1)}`,
      target: id,
      targetHandle: 't',
      className: t.anchor && anchorIndex.has(t.anchor) ? '' : 'edge-idea',
    })
  })

  const defaultSelection: MapSelection = project.tasks[0]
    ? { kind: 'task', id: project.tasks[0].id }
    : project.anchors[0]
      ? { kind: 'anchor', id: project.anchors[0].id }
      : project.messages[0]
        ? { kind: 'message', id: project.messages[0].id }
        : null

  return { nodes, edges, fitIds, railWidth, defaultSelection }
}
