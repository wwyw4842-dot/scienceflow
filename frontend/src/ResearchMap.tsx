import {
  Background,
  BackgroundVariant,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import './research.css'
import {
  DEMO_PROJECT_ID,
  TONE_DOT,
  buildResearchMap,
  mapStorageKey,
  projectStorageKey,
  resolveMapChoice,
  taskTone,
  uniqueTaskFiles,
  type MapSelection,
  type ResearchAnchorRailData,
  type ResearchAsset,
  type ResearchData,
  type ResearchMessageCardData,
  type ResearchProject,
  type ResearchProjectSummary,
  type ResearchTaskCardData,
} from './researchModel'
import { useStore } from './store'
import { Icon } from './ui/Icon'

const ZONE_TITLE = { explore: '探索区', verify: '校验区' } as const
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const fitOf = (ids: string[]) => ({
  padding: { top: '18px', left: '24px', right: '24px', bottom: '76px' } as const,
  maxZoom: 1,
  nodes: ids.map((id) => ({ id })),
})

function TaskCard({ data }: NodeProps<Node<ResearchTaskCardData>>) {
  const { task, tone, assignee, anchorLabel, fileCount, latestNote, selected, onSelect } = data
  return (
    <button
      type="button"
      className={`node rmap-card ${selected ? 'sel' : ''}`}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        e.stopPropagation()
        onSelect({ kind: 'task', id: task.id })
      }}
    >
      <Handle type="target" id="t" position={Position.Top} />
      <div className={`node-st ${tone === 'warn' ? 'warn' : ''}`}>
        <i className={`dot ${TONE_DOT[tone]}`} />
        <span>{task.state}</span>
        <span className="rmap-chip">{anchorLabel}</span>
      </div>
      <div className="node-t">{task.title}</div>
      <div className="node-d rmap-clamp">{latestNote}</div>
      <div className="node-f">
        <span className="rmap-who">{assignee}</span>
        <span className="when">{fileCount > 0 ? `${fileCount} 份附件` : '无附件'}</span>
      </div>
      <Handle type="source" id="b" position={Position.Bottom} />
    </button>
  )
}

function ExploreCard({ data }: NodeProps<Node<ResearchMessageCardData>>) {
  const { message, author, selected, onSelect } = data
  return (
    <button
      type="button"
      className={`node idea rmap-card ${selected ? 'sel' : ''}`}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        e.stopPropagation()
        onSelect({ kind: 'message', id: message.id })
      }}
    >
      <div className="node-st">
        <i className="dot p" />
        <span>项目讨论</span>
      </div>
      <div className="node-t rmap-clamp">{message.text}</div>
      <div className="node-f">
        <span className="rmap-who">{author}</span>
        <span className="when">{new Date(message.at).toLocaleDateString()}</span>
      </div>
      <Handle type="source" id="b" position={Position.Bottom} />
    </button>
  )
}

function AnchorRail({ data }: NodeProps<Node<ResearchAnchorRailData>>) {
  const { anchors, railWidth, slots, selectedAnchorId, onSelect } = data
  return (
    <div className="rail rmap-rail" style={{ width: railWidth }}>
      {slots.map((p, i) => (
        <Handle key={`t${i}`} type="target" id={`t${i}`} position={Position.Top} style={{ left: `${p * 100}%` }} />
      ))}
      <div className="rail-h">
        <Icon name="lock" />
        锚点
      </div>
      {anchors.length === 0 ? (
        <span className="rmap-rail-empty">暂未设置研究锚点</span>
      ) : (
        <div className="rmap-pins">
          {anchors.map((a) => (
            <button
              key={a.id}
              type="button"
              className={`pin nopan rmap-pin ${selectedAnchorId === a.id ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                onSelect({ kind: 'anchor', id: a.id })
              }}
            >
              <small>{a.kind || '研究锚点'}</small>
              <span>{a.text || '（待补充）'}</span>
            </button>
          ))}
        </div>
      )}
      {slots.map((p, i) => (
        <Handle key={`b${i}`} type="source" id={`b${i}`} position={Position.Bottom} style={{ left: `${p * 100}%` }} />
      ))}
    </div>
  )
}

function Band() {
  return <div className="band" />
}

function ZoneLabel({ data }: NodeProps<Node<{ zone: 'explore' | 'verify' }>>) {
  return (
    <div className={`band-label ${data.zone}`}>
      <b>{ZONE_TITLE[data.zone]}</b>
    </div>
  )
}

const nodeTypes = {
  task: TaskCard,
  explore: ExploreCard,
  anchors: AnchorRail,
  band: Band,
  label: ZoneLabel,
}

function ZoomBar({ fitKey }: { fitKey: string }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const fit = useMemo(() => fitOf(fitKey.split(',')), [fitKey])
  useEffect(() => {
    let t = window.setTimeout(() => fitView(fit), 100)
    const onResize = () => {
      clearTimeout(t)
      t = window.setTimeout(() => fitView(fit), 120)
    }
    addEventListener('resize', onResize)
    return () => {
      clearTimeout(t)
      removeEventListener('resize', onResize)
    }
  }, [fitView, fit])
  const { zoom } = useViewport()
  return (
    <Panel position="bottom-right" className="float zoom">
      <button type="button" aria-label="缩小" onClick={() => zoomOut()}>
        −
      </button>
      <button type="button" aria-label="适合窗口" onClick={() => fitView(fit)}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" aria-label="放大" onClick={() => zoomIn()}>
        +
      </button>
    </Panel>
  )
}

function ResearchCanvas({
  project,
  people,
  selection,
  onSelect,
}: {
  project: ResearchProject
  people: Record<string, string>
  selection: MapSelection
  onSelect: (sel: MapSelection) => void
}) {
  const built = useMemo(
    () => buildResearchMap(project, people, selection, onSelect),
    [project, people, selection, onSelect],
  )
  const [nodes, setNodes] = useState<Node[]>(built.nodes)
  useEffect(() => {
    setNodes((old) =>
      built.nodes.map((n) => ({
        ...n,
        measured: old.find((o) => o.id === n.id)?.measured,
      })),
    )
  }, [built.nodes])

  const fitKey = built.fitIds.join(',')
  const empty = project.anchors.length === 0 && project.tasks.length === 0 && project.messages.length === 0

  return (
    <div className="canvas rmap-canvas">
      <ReactFlow
        nodes={nodes}
        edges={built.edges}
        nodeTypes={nodeTypes}
        onNodesChange={(c) => setNodes((ns) => c.applyTo(ns))}
        onNodeClick={() => {}}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        fitView
        fitViewOptions={fitOf(built.fitIds)}
        attributionPosition="bottom-center"
        minZoom={0.4}
        maxZoom={1.6}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="rgba(0,0,0,.1)" />
        {empty && (
          <Panel position="top-center" className="rmap-empty-tip">
            当前项目暂无锚点、讨论或任务，可在科研工作台创建后自动呈现在地图上。
          </Panel>
        )}
        <Panel position="bottom-left" className="float legend">
          <span className="k">
            <i className="dot g" />
            已定稿
          </span>
          <span className="k">
            <i className="dot b" />
            进行中 / 待审核
          </span>
          <span className="k">
            <i className="dot a" />
            需调整
          </span>
          <span className="k">
            <i className="dot x" />
            待领取
          </span>
          <span className="k">
            <i className="dot p" />
            项目讨论
          </span>
        </Panel>
        <ZoomBar fitKey={fitKey} />
      </ReactFlow>
    </div>
  )
}

export function ResearchMap({
  project,
  people,
  mentor,
  onDownload,
  onJumpWorkbench,
  embedded = false,
}: {
  project: ResearchProject
  people: Record<string, string>
  mentor: boolean
  onDownload: (asset: ResearchAsset) => void
  onJumpWorkbench: (tab: number) => void
  embedded?: boolean
}) {
  const nameOf = (id: string) => people[id] ?? '原成员'
  const stamp = (by: string, at: string) => `${nameOf(by)} · ${new Date(at).toLocaleString()}`

  const defaultSel: MapSelection = project.tasks[0]
    ? { kind: 'task', id: project.tasks[0].id }
    : project.anchors[0]
      ? { kind: 'anchor', id: project.anchors[0].id }
      : project.messages[0]
        ? { kind: 'message', id: project.messages[0].id }
        : null

  const [selection, setSelection] = useState<MapSelection>(defaultSel)

  useEffect(() => {
    setSelection((cur) => {
      if (cur?.kind === 'task' && project.tasks.some((t) => t.id === cur.id)) return cur
      if (cur?.kind === 'anchor' && project.anchors.some((a) => a.id === cur.id)) return cur
      if (cur?.kind === 'message' && project.messages.some((m) => m.id === cur.id)) return cur
      return defaultSel
    })
  }, [project.id, project.rev])

  const selectedTask = selection?.kind === 'task' ? project.tasks.find((t) => t.id === selection.id) : undefined
  const selectedAnchor = selection?.kind === 'anchor' ? project.anchors.find((a) => a.id === selection.id) : undefined
  const selectedMessage = selection?.kind === 'message' ? project.messages.find((m) => m.id === selection.id) : undefined

  return (
    <div className={embedded ? 'rmap-embedded' : 'rmap-split'}>
      <ol className="step-list">
        {project.tasks.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className={`rmap-step-btn ${selection?.kind === 'task' && selection.id === t.id ? 'on' : ''}`}
              onClick={() => setSelection({ kind: 'task', id: t.id })}
            >
              <i className={`dot ${TONE_DOT[taskTone(t.state)]}`} />
              <b>{t.title}</b>
              <span>{t.state}</span>
            </button>
          </li>
        ))}
      </ol>
      <ReactFlowProvider key={project.id}>
        <ResearchCanvas project={project} people={people} selection={selection} onSelect={setSelection} />
      </ReactFlowProvider>
      <aside className="insp rmap-insp" aria-label="项目节点详情">
        {selectedTask ? (
          <>
            <div className="rmap-insp-head">
              <h2>{selectedTask.title}</h2>
              <span className={`rmap-badge st-${taskTone(selectedTask.state)}`}>{selectedTask.state}</span>
            </div>
            <p className="mut">
              关联锚点：{project.anchors.find((a) => a.id === selectedTask.anchor)?.kind || selectedTask.source || '独立任务'}
              {' · '}负责人：{selectedTask.person ? nameOf(selectedTask.person) : '开放领取'}
            </p>
            {(() => {
              const anc = project.anchors.find((a) => a.id === selectedTask.anchor)
              return anc?.text ? <div className="quote rmap-quote">{anc.text}</div> : null
            })()}
            {(() => {
              const attached = uniqueTaskFiles(selectedTask, project.files)
              return attached.length > 0 ? (
                <div className="rmap-block">
                  <h3>关联共享文件</h3>
                  <div className="rmap-files">
                    {attached.map((f) => (
                      <button key={f.id} type="button" className="btn sec rmap-file-btn" onClick={() => onDownload(f)}>
                        <Icon name="file" small />
                        <span>
                          {f.name} v{f.version} ↓
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null
            })()}
            <div className="rmap-block">
              <h3>进展与审核记录</h3>
              {selectedTask.history.length === 0 ? (
                <p className="mut">尚无进展记录。</p>
              ) : (
                <ul className="rmap-hist">
                  {selectedTask.history.map((h, i) => (
                    <li key={`${h.at}-${i}`}>
                      <small className="mut">
                        {stamp(h.by, h.at)} · {h.state}
                      </small>
                      <div className="rmap-hist-row">
                        {h.text && <span>{h.text}</span>}
                        {h.files.length > 0 && (
                          <span className="rmap-hist-files">
                            {h.files.map((fid) => {
                              const f = project.files.find((x) => x.id === fid)
                              return (
                                f && (
                                  <button key={fid} type="button" className="btn sec rmap-file-btn" onClick={() => onDownload(f)}>
                                    {f.name} v{f.version} ↓
                                  </button>
                                )
                              )
                            })}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button type="button" className="btn pri" onClick={() => onJumpWorkbench(2)}>
              去科研工作台处理任务 ↗
            </button>
          </>
        ) : selectedAnchor ? (
          <>
            <div className="rmap-insp-head">
              <h2>{selectedAnchor.kind || '研究锚点'}</h2>
              <span className="rmap-badge st-run">研究锚点</span>
            </div>
            <p className="mut">{stamp(selectedAnchor.by, selectedAnchor.at)}</p>
            <div className="quote rmap-quote">{selectedAnchor.text || '锚点内容暂留空。'}</div>
            <div className="rmap-block">
              <h3>关联任务</h3>
              {(() => {
                const linked = project.tasks.filter((t) => t.anchor === selectedAnchor.id)
                return linked.length === 0 ? (
                  <p className="mut">暂无关联此锚点的任务。</p>
                ) : (
                  <ul className="rmap-linked">
                    {linked.map((t) => (
                      <li key={t.id}>
                        <button type="button" className="btn sec" onClick={() => setSelection({ kind: 'task', id: t.id })}>
                          <i className={`dot ${TONE_DOT[taskTone(t.state)]}`} />
                          <span>{t.title}</span>
                          <small className="mut">{t.state}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              })()}
            </div>
            <button type="button" className="btn sec" onClick={() => onJumpWorkbench(0)}>
              {mentor ? '去工作台编辑锚点 ↗' : '去工作台查看锚点 ↗'}
            </button>
          </>
        ) : selectedMessage ? (
          <>
            <div className="rmap-insp-head">
              <h2>项目讨论</h2>
              <span className="rmap-badge st-idle">探索区</span>
            </div>
            <p className="mut">{stamp(selectedMessage.by, selectedMessage.at)}</p>
            <div className="quote rmap-quote">{selectedMessage.text}</div>
            <button type="button" className="btn sec" onClick={() => onJumpWorkbench(4)}>
              去项目讨论查看 ↗
            </button>
          </>
        ) : (
          <>
            <h2>{project.title}</h2>
            <p className="mut">{project.direction || '研究方向待补充'}</p>
            <p className="mut">这是一个空白科研项目，尚未添加研究锚点或任务。地图只读展示真实进展，请在科研工作台添加内容。</p>
            <div className="rmap-actions">
              <button type="button" className="btn pri" onClick={() => onJumpWorkbench(0)}>
                {mentor ? '去添加研究锚点 ↗' : '去查看研究锚点 ↗'}
              </button>
              <button type="button" className="btn sec" onClick={() => onJumpWorkbench(2)}>
                {mentor ? '去发布任务 ↗' : '去查看任务 ↗'}
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

export function TeamMapScreen({
  user,
  group,
  mentor,
  children,
}: {
  user: string
  group: string
  mentor: boolean
  children: ReactNode
}) {
  const { research } = useStore()
  const storeKey = mapStorageKey(group, user)
  const [projects, setProjects] = useState<ResearchProjectSummary[]>([])
  const [choice, setChoice] = useState<string>(() => localStorage.getItem(storeKey) || DEMO_PROJECT_ID)
  const [detail, setDetail] = useState<ResearchData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const ticket = useRef(0)

  const load = useCallback(
    async (target: string) => {
      const id = ++ticket.current
      setLoading(true)
      setError('')
      try {
        const res = await research(user, group, {
          op: 'list',
          ...(target !== DEMO_PROJECT_ID ? { project: target } : {}),
        })
        const json = await res.json()
        if (id !== ticket.current) return
        if (!res.ok) {
          // 缓存的项目被删或被移出权限时，自动回退拉取列表并切回演示项目
          if (target !== DEMO_PROJECT_ID && res.status === 404) {
            localStorage.setItem(storeKey, DEMO_PROJECT_ID)
            setChoice(DEMO_PROJECT_ID)
            setDetail(null)
            const retry = await research(user, group, { op: 'list' })
            const retryJson = await retry.json()
            if (id === ticket.current && retry.ok) setProjects(retryJson.projects ?? [])
            return
          }
          throw Error(json.error || '加载项目失败')
        }
        const list: ResearchProjectSummary[] = json.projects ?? []
        setProjects(list)
        const resolved = resolveMapChoice(target, list)
        setChoice(resolved)
        localStorage.setItem(storeKey, resolved)
        if (resolved === DEMO_PROJECT_ID) {
          setDetail(null)
        } else if (json.project?.id === resolved) {
          setDetail(json)
        }
      } catch (e) {
        if (id === ticket.current) setError(errText(e))
      } finally {
        if (id === ticket.current) setLoading(false)
      }
    },
    [research, user, group, storeKey],
  )

  useEffect(() => {
    const saved = localStorage.getItem(storeKey) || DEMO_PROJECT_ID
    setChoice(saved)
    void load(saved)
  }, [storeKey, load])

  const onSwitch = (next: string) => {
    setChoice(next)
    localStorage.setItem(storeKey, next)
    if (next === DEMO_PROJECT_ID) {
      setDetail(null)
      setError('')
    } else {
      void load(next)
    }
  }

  const jumpWorkbench = (tab?: number) => {
    if (choice !== DEMO_PROJECT_ID) {
      localStorage.setItem(projectStorageKey(group, user), choice)
    }
    const query = tab !== undefined ? `?research&tab=${tab}` : '?research'
    location.href = `/${query}`
  }

  const onDownload = async (asset: ResearchAsset) => {
    if (!detail?.project) return
    setError('')
    try {
      const response = await research(user, group, { op: 'download', project: detail.project.id, id: asset.id })
      if (!response.ok) throw Error((await response.json()).error || '下载失败')
      const blob = await response.blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = asset.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (e) {
      setError(errText(e))
    }
  }

  return (
    <div className="rmap-shell">
      <div className="rmap-bar">
        <label className="rmap-pick">
          <span>当前项目</span>
          <select aria-label="切换研究地图项目" value={choice} onChange={(e) => onSwitch(e.target.value)}>
            <option value={DEMO_PROJECT_ID}>数字经济与绿色创新（演示项目）</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <span className="mut rmap-meta">
          {loading
            ? '正在同步项目…'
            : choice === DEMO_PROJECT_ID
              ? `演示地图（已授权 ${projects.length} 个真实项目）`
              : detail?.project?.direction || '真实科研项目（只读地图）'}
        </span>
        <div className="rmap-bar-ops">
          {choice !== DEMO_PROJECT_ID && (
            <button type="button" className="btn sec" onClick={() => void load(choice)}>
              刷新
            </button>
          )}
          <button type="button" className="btn sec rmap-go" onClick={() => jumpWorkbench()}>
            进入科研工作台 ↗
          </button>
        </div>
      </div>
      {error && (
        <div className="rmap-alert" role="alert">
          {error}
        </div>
      )}
      <div className="rmap-body">
        {choice === DEMO_PROJECT_ID ? (
          children
        ) : detail?.project ? (
          <ResearchMap
            project={detail.project}
            people={detail.people}
            mentor={mentor}
            onDownload={onDownload}
            onJumpWorkbench={(tab) => jumpWorkbench(tab)}
          />
        ) : (
          <div className="blank">{loading ? '正在加载项目研究地图…' : '暂无可显示的项目内容。'}</div>
        )}
      </div>
    </div>
  )
}
