import {
  Background, BackgroundVariant, Handle, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport,
  type Connection, type Edge, type Node, type NodeProps,
} from '@xyflow/react'
import { useEffect, useMemo, useState } from 'react'
import { ZONE } from '../domain/copy'
import { nodeStatus } from '../domain/state'
import type { Anchor, AppState, BotId, StepNode } from '../domain/types'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/bits'
import { AddStepDialog, AnchorDialog } from './MapDialogs'
import { StepPanel } from './StepPanel'

/** 这一步由哪个 Bot 干活 */
export const botOf = (id: string): BotId => (['baseline', 'robust', 'utest'].includes(id) ? 'stat' : 'write')

const W = 200
// 只按主要节点取景，背景色块不参与；底部给图例留位
const FIT = { padding: { top: '10px', left: '24px', right: '24px', bottom: '70px' } as const, maxZoom: 1, nodes: ['lab-ex', 'anchors', 'lit', 'idea', 'baseline', 'robust', 'interpret'].map((id) => ({ id })) }
const ANCHOR = { x: 24, y: 272, w: 752 }
const SLOTS = [0.16, 0.38, 0.62, 0.84]
const TONE = { ok: 'g', run: 'b', warn: 'a', idle: 'x', idea: 'p' } as const

type StepData = { step: StepNode; selected: boolean }
type AnchorData = { onPick: (id: Anchor['id']) => void }

function StepCard({ data }: NodeProps<Node<StepData>>) {
  const { s } = useStore()
  const { step, selected } = data
  const st = nodeStatus(s, step)
  return (
    <div className={`node ${selected ? 'sel' : ''} ${st.tone === 'idea' ? 'idea' : ''}`}>
      <Handle type="target" id="t" position={Position.Top} />
      <Handle type="target" id="l" position={Position.Left} />
      <div className={`node-st ${st.tone === 'warn' ? 'warn' : ''}`}><i className={`dot ${TONE[st.tone]}`} />{st.label}</div>
      <div className="node-t">{step.title}</div>
      <div className="node-d">{st.desc}</div>
      <div className="node-f">
        <Avatar who={step.owner} size="sm" /><Avatar who={botOf(step.id)} size="sm" />
        <span className="when">{st.when}</span>
      </div>
      <Handle type="source" id="b" position={Position.Bottom} />
      <Handle type="source" id="r" position={Position.Right} />
    </div>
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
        <button key={a.id} className="pin nodrag nopan" onClick={(e) => { e.stopPropagation(); data.onPick(a.id) }}>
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
  return <div className={`band-label ${data.zone}`}><b>{ZONE[data.zone].name}</b><span>{ZONE[data.zone].note}</span></div>
}
function Ghost() {
  return (
    <div className="node ghost">
      <Handle type="target" id="l" position={Position.Left} />
      <div className="node-st warn">还没有这一步</div>
      <div className="node-t">非线性 U 型检验</div>
      <div className="node-d">结论要说“倒 U 型”，需要它</div>
      <Handle type="source" id="r" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { step: StepCard, anchors: AnchorRail, band: Band, label: ZoneLabel, ghost: Ghost }

const fixed = { draggable: false, selectable: false, deletable: false, connectable: false, focusable: false }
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
      deletable: e.source !== 'anchors' && e.target !== 'anchors',
    }
  })
  if (ghost)
    list.push(
      { id: 'g1', source: 'baseline', sourceHandle: 'r', target: 'ghost', targetHandle: 'l', className: 'edge-ghost', deletable: false },
      { id: 'g2', source: 'ghost', sourceHandle: 'r', target: 'interpret', targetHandle: 'l', className: 'edge-ghost', deletable: false },
    )
  return list
}

function ZoomBar() {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  // 窗口变窄或转屏后重新取景
  useEffect(() => {
    let t = 0
    const on = () => { clearTimeout(t); t = window.setTimeout(() => fitView(FIT), 120) }
    addEventListener('resize', on)
    return () => { clearTimeout(t); removeEventListener('resize', on) }
  }, [fitView])
  const { zoom } = useViewport()
  return (
    <Panel position="bottom-right" className="float zoom">
      <button aria-label="缩小" onClick={() => zoomOut()}>−</button>
      <button aria-label="适合窗口" onClick={() => fitView(FIT)}>{Math.round(zoom * 100)}%</button>
      <button aria-label="放大" onClick={() => zoomIn()}>+</button>
    </Panel>
  )
}

function Canvas() {
  const { s, route, act, go, notify } = useStore()
  const [adding, setAdding] = useState(false)
  const [anchor, setAnchor] = useState<Anchor['id'] | null>(null)
  const ghost = s.phase === 'blocked' && s.utest === 'none'
  const selected = route.id ?? 'interpret'

  const built = useMemo<Node[]>(() => {
    const steps: Node[] = s.nodes.map((n) => ({
      id: n.id, type: 'step', position: { x: n.x, y: n.y }, data: { step: n, selected: n.id === selected }, deletable: false, ariaLabel: n.title, zIndex: 2,
    }))
    return [
      { id: 'band', type: 'band', position: { x: -1200, y: -900 }, data: {}, zIndex: -2, ...fixed },
      { id: 'lab-ex', type: 'label', position: { x: 28, y: 12 }, data: { zone: 'explore' }, zIndex: -1, ...fixed },
      { id: 'lab-ve', type: 'label', position: { x: 300, y: 372 }, data: { zone: 'verify' }, zIndex: -1, ...fixed },
      { id: 'anchors', type: 'anchors', position: { x: ANCHOR.x, y: ANCHOR.y }, data: { onPick: setAnchor }, zIndex: 3, ...fixed, connectable: true },
      ...steps,
      ...(ghost ? [{ id: 'ghost', type: 'ghost', position: { x: 320, y: 604 }, data: {}, zIndex: 2, ...fixed } satisfies Node] : []),
    ]
  }, [s, selected, ghost])
  // 拖动过程只改本地位置，松手才写回状态
  const [nodes, setNodes] = useState(built)
  useEffect(() => setNodes((old) => built.map((n) => ({ ...n, measured: old.find((o) => o.id === n.id)?.measured }))), [built])
  const builtEdges = useMemo(() => toEdges(s, ghost), [s, ghost])
  const [edges, setEdges] = useState(builtEdges)
  useEffect(() => setEdges(builtEdges), [builtEdges])

  const onConnect = (c: Connection) => {
    if (c.source === 'ghost' || c.target === 'ghost') return
    if (s.edges.some((e) => e.source === c.source && e.target === c.target)) return notify('这两步已经连上了')
    if (act({ type: 'addEdge', source: c.source, target: c.target })) notify('已连线。选中连线后按 Delete 可以删掉')
  }

  return (
    <div className="canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={(c) => setNodes((ns) => c.applyTo(ns))}
        onEdgesChange={(c) => setEdges((es) => c.applyTo(es))}
        onNodeDragStop={(_, n) => act({ type: 'moveNode', id: n.id, x: n.position.x, y: n.position.y })}
        onNodeClick={(_, n) => {
          if (n.id === 'ghost') {
            go('bot/main')
          } else if (s.nodes.some((x) => x.id === n.id)) go(`map/${n.id}`)
        }}
        onConnect={onConnect}
        onEdgesDelete={(list) => list.forEach((e) => act({ type: 'removeEdge', id: e.id }))}
        deleteKeyCode={['Delete', 'Backspace']}
        fitView
        fitViewOptions={FIT}
        attributionPosition="bottom-center"
        minZoom={0.4}
        maxZoom={1.6}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="rgba(0,0,0,.1)" />
        <Panel position="top-right"><button className="btn sec" onClick={() => setAdding(true)}><Icon name="plus" small />新增步骤</button></Panel>
        <Panel position="bottom-left" className="float legend">
          <span className="k"><i className="dot g" />已完成</span>
          <span className="k"><i className="dot b" />运行中</span>
          <span className="k"><i className="dot a" />需要处理</span>
          <span className="k"><i className="dot x" />未开始</span>
          <span className="k"><Avatar who="jia" size="sm" />负责人</span>
          <span className="k"><Avatar who="write" size="sm" />干活的 Bot</span>
        </Panel>
        <ZoomBar />
      </ReactFlow>
      {adding && <AddStepDialog onClose={() => setAdding(false)} />}
      {anchor && <AnchorDialog id={anchor} onClose={() => setAnchor(null)} />}
    </div>
  )
}

/** 手机上画布太小，改成一列步骤 */
function StepList() {
  const { s, route } = useStore()
  return (
    <ol className="step-list">
      {s.nodes.map((n) => { const st = nodeStatus(s, n); return <li key={n.id}><a href={`#/map/${n.id}`} className={(route.id ?? 'interpret') === n.id ? 'on' : ''}><i className={`dot ${TONE[st.tone]}`} /><b>{n.title}</b><span>{st.label}</span></a></li> })}
    </ol>
  )
}

export function MapScreen() {
  return (
    <>
      <StepList />
      <ReactFlowProvider><Canvas /></ReactFlowProvider>
      <StepPanel />
    </>
  )
}
