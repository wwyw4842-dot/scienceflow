import {
  Background, BackgroundVariant, Handle, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react'
import { useEffect, useMemo, useState } from 'react'
import { MEMBERS, ZONE } from '../domain/copy'
import { autoStep, nodeStatus } from '../domain/state'
import type { Anchor, AppState, BotId, StepNode } from '../domain/types'
import { useRuns, useStore } from '../store'
import { Icon } from '../ui/Icon'
import { Avatar, Dialog, Quote } from '../ui/bits'
import { TeamMapScreen } from '../ResearchMap'
import { StepPanel } from './StepPanel'

/*
 * 研究地图只看不改：步骤、位置、连线和状态都从进度来，没有任何手动编辑。
 * 原因见 MAP_INTENT.md 的 MAP-01。要改锚点走总管，老师给方向走消息。
 */

/** 这一步由哪个 Bot 干活 */
export const workerOf = (n: StepNode): BotId => (n.owner === 'yi' ? 'stat' : 'write')

const W = 200
// 只按主要节点取景，背景色块不参与；底部给图例留位
const fitOf = (ids: string[]) => ({ padding: { top: '10px', left: '24px', right: '24px', bottom: '70px' } as const, maxZoom: 1, nodes: ['lab-ex', 'anchors', ...ids].map((id) => ({ id })) })
const ANCHOR = { x: 24, y: 272, w: 752 }
const SLOTS = [0.16, 0.38, 0.62, 0.84]
const TONE = { ok: 'g', run: 'b', warn: 'a', idle: 'x', idea: 'p' } as const

type StepData = { step: StepNode; selected: boolean }
type AnchorData = { onPick: (id: Anchor['id']) => void }

function StepCard({ data }: NodeProps<Node<StepData>>) {
  const { s } = useStore()
  const { step, selected } = data
  const st = nodeStatus(s, step, useRuns().find((r) => r.id === step.run))
  return (
    <a href={`#/map/${step.id}`} draggable={false} aria-current={selected ? 'true' : undefined} className={`node ${selected ? 'sel' : ''} ${st.tone === 'idea' ? 'idea' : ''}`}>
      <Handle type="target" id="t" position={Position.Top} />
      <Handle type="target" id="l" position={Position.Left} />
      <div className={`node-st ${st.tone === 'warn' ? 'warn' : ''}`}><i className={`dot ${TONE[st.tone]}`} />{st.label}</div>
      <div className="node-t">{step.title}</div>
      <div className="node-d">{st.desc}</div>
      <div className="node-f">
        <Avatar who={step.owner} size="sm" /><Avatar who={workerOf(step)} size="sm" />
        <span className="when">{st.when}</span>
      </div>
      <Handle type="source" id="b" position={Position.Bottom} />
      <Handle type="source" id="r" position={Position.Right} />
    </a>
  )
}

function AnchorRail({ data }: NodeProps<Node<AnchorData>>) {
  const { s } = useStore()
  const last = s.anchors.map((a) => a.confirmedAt).find((x) => x !== '12 月 9 日') ?? '12 月 9 日'
  return (
    <div className="rail" style={{ width: ANCHOR.w }}>
      {SLOTS.map((p, i) => <Handle key={`t${i}`} type="target" id={`t${i}`} position={Position.Top} style={{ left: `${p * 100}%` }} />)}
      <div className="rail-h"><Icon name="lock" />锚点</div>
      {s.anchors.map((a) => (
        <button key={a.id} className="pin nopan" onClick={(e) => { e.stopPropagation(); data.onPick(a.id) }}>
          <small>{a.label}</small><span>{a.value}</span>
        </button>
      ))}
      <div className="by"><Avatar who="pi" size="sm" />{last} 确认</div>
      {SLOTS.map((p, i) => <Handle key={`b${i}`} type="source" id={`b${i}`} position={Position.Bottom} style={{ left: `${p * 100}%` }} />)}
    </div>
  )
}

function Band() {
  return <div className="band" />
}
function ZoneLabel({ data }: NodeProps<Node<{ zone: 'explore' | 'verify' }>>) {
  return <div className={`band-label ${data.zone}`}><b>{ZONE[data.zone]}</b></div>
}
function Ghost() {
  return (
    <a href="#/bot/main" draggable={false} className="node ghost">
      <Handle type="target" id="l" position={Position.Left} />
      <div className="node-st warn">正在补</div>
      <div className="node-t">倒 U 型检验</div>
      <div className="node-d">结论要说“倒 U 型”，需要它</div>
      <Handle type="source" id="r" position={Position.Right} />
    </a>
  )
}
const nodeTypes = { step: StepCard, anchors: AnchorRail, band: Band, label: ZoneLabel, ghost: Ghost }

const nearest = (x: number) =>
  SLOTS.reduce((best, p, i) => (Math.abs(ANCHOR.x + p * ANCHOR.w - x) < Math.abs(ANCHOR.x + SLOTS[best] * ANCHOR.w - x) ? i : best), 0)

function toEdges(s: AppState, ghost: boolean): Edge[] {
  const at = (id: string) => s.nodes.find((n) => n.id === id)
  const list: Edge[] = s.edges.map((e) => {
    const a = at(e.source)
    const b = at(e.target)
    const idea = a && nodeStatus(s, a).tone === 'idea'
    // 左右错开就走侧边，上下错开就走顶底
    const side = a && b && b.x > a.x + W
    return {
      ...e,
      sourceHandle: a ? (side ? 'r' : 'b') : `b${nearest((b?.x ?? 0) + W / 2)}`,
      targetHandle: b ? (side ? 'l' : 't') : `t${nearest((a?.x ?? 0) + W / 2)}`,
      className: idea ? 'edge-idea' : '',
    }
  })
  if (ghost)
    list.push(
      { id: 'g1', source: 'baseline', sourceHandle: 'r', target: 'ghost', targetHandle: 'l', className: 'edge-ghost' },
      { id: 'g2', source: 'ghost', sourceHandle: 'r', target: 'interpret', targetHandle: 'l', className: 'edge-ghost' },
    )
  return list
}

function ZoomBar({ ids }: { ids: string }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const fit = useMemo(() => fitOf(ids.split(',')), [ids])
  // 多了一步、窗口变窄或转屏后，重新取景，不用人去拖
  useEffect(() => {
    let t = window.setTimeout(() => fitView(fit), 120)
    const on = () => { clearTimeout(t); t = window.setTimeout(() => fitView(fit), 120) }
    addEventListener('resize', on)
    return () => { clearTimeout(t); removeEventListener('resize', on) }
  }, [fitView, fit])
  const { zoom } = useViewport()
  return (
    <Panel position="bottom-right" className="float zoom">
      <button aria-label="缩小" onClick={() => zoomOut()}>−</button>
      <button aria-label="适合窗口" onClick={() => fitView(fit)}>{Math.round(zoom * 100)}%</button>
      <button aria-label="放大" onClick={() => zoomIn()}>+</button>
    </Panel>
  )
}

function Canvas() {
  const { s, route } = useStore()
  const [anchor, setAnchor] = useState<Anchor['id'] | null>(null)
  const ghost = autoStep(s) === 'test'
  const selected = route.id ?? 'interpret'

  const built = useMemo<Node[]>(() => [
    { id: 'band', type: 'band', position: { x: -1200, y: -900 }, data: {}, zIndex: -2 },
    { id: 'lab-ex', type: 'label', position: { x: 28, y: Math.min(...s.nodes.filter((n) => n.zone === 'explore').map((n) => n.y)) - 52 }, data: { zone: 'explore' }, zIndex: -1 },
    { id: 'lab-ve', type: 'label', position: { x: 300, y: 372 }, data: { zone: 'verify' }, zIndex: -1 },
    { id: 'anchors', type: 'anchors', position: { x: ANCHOR.x, y: ANCHOR.y }, data: { onPick: setAnchor }, zIndex: 3 },
    ...s.nodes.map((n) => ({ id: n.id, type: 'step', position: { x: n.x, y: n.y }, data: { step: n, selected: n.id === selected }, zIndex: 2 })),
    ...(ghost ? [{ id: 'ghost', type: 'ghost', position: { x: 320, y: 604 }, data: {}, zIndex: 2 }] : []),
  ], [s, selected, ghost])
  // 只用来接住 React Flow 量到的尺寸，位置一律以状态为准
  const [nodes, setNodes] = useState(built)
  useEffect(() => setNodes((old) => built.map((n) => ({ ...n, measured: old.find((o) => o.id === n.id)?.measured }))), [built])
  const edges = useMemo(() => toEdges(s, ghost), [s, ghost])
  const ids = s.nodes.map((n) => n.id).join(',')

  return (
    <div className="canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={(c) => setNodes((ns) => c.applyTo(ns))}
        // 只是让卡片接得住点击，跳转由卡片自己的链接完成
        onNodeClick={() => {}}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        fitView
        fitViewOptions={fitOf(s.nodes.map((n) => n.id))}
        attributionPosition="bottom-center"
        minZoom={0.4}
        maxZoom={1.6}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="rgba(0,0,0,.1)" />
        <Panel position="bottom-left" className="float legend">
          <span className="k"><i className="dot g" />已完成</span>
          <span className="k"><i className="dot b" />运行中</span>
          <span className="k"><i className="dot a" />要留意</span>
          <span className="k"><i className="dot x" />未开始</span>
          <span className="k"><Avatar who="jia" size="sm" />负责人</span>
          <span className="k"><Avatar who="write" size="sm" />干活的 Bot</span>
        </Panel>
        <ZoomBar ids={ids} />
      </ReactFlow>
      {anchor && <AnchorInfo id={anchor} onClose={() => setAnchor(null)} />}
    </div>
  )
}

/** 锚点现在是什么、谁定的。只看；要改去找总管 */
function AnchorInfo({ id, onClose }: { id: Anchor['id']; onClose: () => void }) {
  const { s, role, go } = useStore()
  const a = s.anchors.find((x) => x.id === id)!
  const pending = s.cards.find((c) => c.kind === 'anchor' && c.status === 'open' && c.change?.anchor === id)
  const origin = id === 'sample' ? s.utterances.find((u) => u.by === 'pi' && u.where === '锚点确认') : undefined
  return (
    <Dialog title={`锚点：${a.label}`} onClose={onClose}>
      <div className="anchor-now"><b>{a.value}</b><span>张老师，{a.confirmedAt} 确认</span></div>
      {origin && <Quote by="pi" text={origin.text} meta={`${origin.at}，${origin.where}`} />}
      {pending && <p className="mut">{`${MEMBERS[pending.from].name}已提议改为“${pending.change!.after}”，等${role === 'pi' ? '你' : '张老师'}决定。`}</p>}
      {(role === 'pi' || !pending) && <div className="dialog-a"><button className="btn sec" onClick={() => { onClose(); go(`bot/main/anchor-${id}`) }}>{role === 'pi' ? '去 Orchestrator 那里改' : '去 Orchestrator 那里提议'}</button></div>}
    </Dialog>
  )
}

/** 手机上画布太小，改成一列步骤 */
function StepList() {
  const { s, route } = useStore()
  const runs = useRuns()
  return (
    <ol className="step-list">
      {s.nodes.map((n) => { const st = nodeStatus(s, n, runs.find((r) => r.id === n.run)); return <li key={n.id}><a href={`#/map/${n.id}`} className={(route.id ?? 'interpret') === n.id ? 'on' : ''}><i className={`dot ${TONE[st.tone]}`} /><b>{n.title}</b><span>{st.label}</span></a></li> })}
    </ol>
  )
}

export function MapScreen() {
  const { team } = useStore()
  const demo = (
    <>
      <StepList />
      <ReactFlowProvider><Canvas /></ReactFlowProvider>
      <StepPanel />
    </>
  )
  if (team?.on && team.person && team.group) {
    return (
      <TeamMapScreen user={team.person.id} group={team.group} mentor={team.person.can.includes('anchor.change')}>
        {demo}
      </TeamMapScreen>
    )
  }
  return demo
}
