import { describe, expect, it } from 'vitest'
import {
  DEMO_PROJECT_ID,
  buildResearchMap,
  mapStorageKey,
  resolveMapChoice,
  taskTone,
  uniqueTaskFiles,
  type ResearchProject,
} from '../src/researchModel'

const noop = () => {}

const emptyProject: ResearchProject = {
  id: 'p-empty',
  title: '林地物种多样性',
  direction: '独立样区调查',
  members: ['m1'],
  rev: 1,
  anchors: [],
  folders: [],
  files: [],
  tasks: [],
  messages: [],
}

const fullProject: ResearchProject = {
  id: 'p-wetland',
  title: '城市湿地与候鸟迁徙',
  direction: '比较春季水位变化与停歇鸟群数量的关系',
  members: ['m1', 'm2'],
  rev: 5,
  anchors: [
    { id: 'a1', by: 'm1', at: '2026-12-17T06:00:00Z', kind: '研究问题', text: '浅滩面积变化能否解释鸟群停留时间差异？' },
    { id: 'a2', by: 'm1', at: '2026-12-17T06:05:00Z', kind: '假说 01', text: '浅水区面积越大，停歇时间越长。' },
  ],
  folders: [{ id: 'd1', by: 'm1', at: '2026-12-17T06:10:00Z', name: '观测记录' }],
  files: [
    { id: 'f1', by: 'm2', at: '2026-12-17T06:20:00Z', name: '观测.csv', folder: 'd1', version: 1, size: 14 },
    { id: 'f2', by: 'm2', at: '2026-12-17T06:25:00Z', name: '观测.csv', folder: 'd1', version: 2, size: 14 },
  ],
  tasks: [
    {
      id: 't1',
      by: 'm1',
      at: '2026-12-17T06:30:00Z',
      title: '汇总春季浅滩观测记录',
      anchor: 'a1',
      source: '研究问题',
      person: 'm2',
      state: '已定稿',
      history: [
        { id: 'h1', by: 'm2', at: '2026-12-17T06:35:00Z', state: '待审核', text: '初版提交', files: ['f1'] },
        { id: 'h2', by: 'm1', at: '2026-12-17T06:40:00Z', state: '需调整', text: '请补单位', files: [] },
        { id: 'h3', by: 'm2', at: '2026-12-17T06:45:00Z', state: '待审核', text: '已补充', files: ['f2', 'f1'] },
        { id: 'h4', by: 'm1', at: '2026-12-17T06:50:00Z', state: '已定稿', text: '已复核', files: [] },
      ],
    },
    {
      id: 't2',
      by: 'm1',
      at: '2026-12-17T06:55:00Z',
      title: '补充样方气候对照',
      anchor: '',
      source: '',
      person: '',
      state: '待领取',
      history: [],
    },
  ],
  messages: [{ id: 'msg1', by: 'm2', at: '2026-12-17T06:15:00Z', text: '建议增加水位观测点 B' }],
}

describe('多项目研究地图模型', () => {
  it('项目选择按课题组与用户隔离缓存，失效或无权项目自动回退演示项目', () => {
    expect(mapStorageKey('preview', 'pi')).not.toBe(mapStorageKey('preview', '20269999'))
    expect(mapStorageKey('preview', 'pi')).not.toBe(mapStorageKey('other', 'pi'))
    const authorized = [{ id: 'p-wetland', title: '城市湿地与候鸟迁徙' }]
    expect(resolveMapChoice(null, authorized)).toBe(DEMO_PROJECT_ID)
    expect(resolveMapChoice(DEMO_PROJECT_ID, authorized)).toBe(DEMO_PROJECT_ID)
    expect(resolveMapChoice('p-wetland', authorized)).toBe('p-wetland')
    expect(resolveMapChoice('p-revoked', authorized)).toBe(DEMO_PROJECT_ID)
  })

  it('任务状态语义颜色映射到既有主题语义', () => {
    expect(taskTone('已定稿')).toBe('ok')
    expect(taskTone('需调整')).toBe('warn')
    expect(taskTone('待领取')).toBe('idle')
    expect(taskTone('待执行')).toBe('run')
    expect(taskTone('进行中')).toBe('run')
    expect(taskTone('待审核')).toBe('run')
  })

  it('空白科研项目不混入旧演示内容，且仍保留锚点条与分区', () => {
    const graph = buildResearchMap(emptyProject, { m1: '林老师' }, null, noop)
    const dump = JSON.stringify(graph)
    expect(dump).not.toMatch(/数字经济|绿色专利|倒 U 型|制造业/)
    expect(graph.nodes.map((n) => n.id)).toEqual(['band', 'lab-ex', 'lab-ve', 'anchors'])
    expect(graph.edges).toEqual([])
    expect(graph.defaultSelection).toBeNull()
  })

  it('真实科研项目按锚点、讨论和任务动态建图且不重叠，附件按最新优先去重', () => {
    const people = { m1: '林老师', m2: '陈同学' }
    const graph = buildResearchMap(fullProject, people, null, noop)
    const taskNodes = graph.nodes.filter((n) => n.type === 'task')
    const exploreNodes = graph.nodes.filter((n) => n.type === 'explore')
    expect(taskNodes).toHaveLength(2)
    expect(exploreNodes).toHaveLength(1)
    expect(taskNodes[0].data).toMatchObject({
      assignee: '陈同学',
      anchorLabel: '研究问题',
      tone: 'ok',
      fileCount: 2,
    })
    expect(taskNodes[1].data).toMatchObject({
      assignee: '开放领取',
      anchorLabel: '独立任务',
      tone: 'idle',
      fileCount: 0,
    })
    expect(graph.edges).toEqual([
      expect.objectContaining({ source: 'msg-msg1', target: 'anchors', className: 'edge-idea' }),
      expect.objectContaining({ source: 'anchors', sourceHandle: 'b0', target: 'task-t1', className: '' }),
      expect.objectContaining({ source: 'anchors', target: 'task-t2', className: 'edge-idea' }),
    ])
    expect(uniqueTaskFiles(fullProject.tasks[0], fullProject.files).map((f) => f.id)).toEqual(['f2', 'f1'])
    expect(graph.defaultSelection).toEqual({ kind: 'task', id: 't1' })
  })
})
