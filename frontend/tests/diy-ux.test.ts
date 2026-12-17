import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addMcp, fetchResearchTables } from '../api'
import { setOwnBots } from '../src/domain/bots'
import { runRedlines } from '../src/domain/checks'
import { availableArtifacts, initialState } from '../src/domain/state'
import { artifactOf, lookup, num, setLiveArtifacts } from '../src/domain/stats'
import type { OwnId } from '../src/domain/types'
import { Result } from '../src/screens/Result'
import { firstMark } from '../src/ui/BotFiles'
import { addMcpNotice, parseArgs } from '../src/ui/Made'
import { permissionsOf } from '../src/ui/Memory'

afterEach(() => {
  setOwnBots([], {})
  setLiveArtifacts({})
  vi.restoreAllMocks()
})

describe('DIY 权限与角标封装', () => {
  it('firstMark 保留完整 emoji 代理对并转大写', () => {
    expect(firstMark('🔬Lab')).toBe('🔬')
    expect(firstMark('  ab')).toBe('A')
    expect(firstMark('算子')).toBe('算')
    expect(firstMark('   ')).toBe('')
  })

  it('permissionsOf 同时校验 canSaveTable 与 tables 模块挂载状态', () => {
    const id = 'b999999' as OwnId
    setOwnBots([{
      id,
      name: 'LabRunner',
      mark: '🧪',
      job: '跑实验和统计表',
      who: 'yi',
      at: '2026-12-17T00:00:00Z',
      modules: ['memory', 'stats', 'tables'],
      canWriteDraft: false,
      canSaveTable: true,
    }])

    const p = permissionsOf(id)
    expect(p.mods.map((x) => x.split('：')[0])).toEqual(['课题记忆', '统计与实验计算', '结果表与溯源'])
    expect(p.writes).toContain('只读论文正文，不能直接改写正文')
    expect(p.writes).toContain('允许存统计结果表（旧表自动保留，不覆盖）')
    expect(p.free.some((x) => x.startsWith('写稿、改稿'))).toBe(false)
    expect(p.never.some((x) => x.includes('论文正文'))).toBe(true)

    // 勾选了 canSaveTable 但未挂载 tables 模块时，不误报允许存表
    setOwnBots([], {
      write: { id: 'write', modules: ['memory', 'checks'], canWriteDraft: false, canSaveTable: true },
    })
    const w = permissionsOf('write')
    expect(w.mods.map((x) => x.split('：')[0])).toEqual(['课题记忆', '质检与红线'])
    expect(w.writes).toContain('只读论文正文，不能直接改写正文')
    expect(w.writes).toContain('已勾选存表权限，但未挂载「结果表与溯源」模块，当前无法存表')
    expect(w.never.some((x) => x.includes('结果表'))).toBe(true)

    // 未勾选 canSaveTable 且未挂载 tables 模块
    setOwnBots([], {
      write: { id: 'write', modules: ['memory'], canWriteDraft: true, canSaveTable: false },
    })
    expect(permissionsOf('write').writes).toContain('未挂载「结果表与溯源」模块，不能读写统计结果表')
  })

  it('parseArgs 支持双引号、单引号与转义参数', () => {
    expect(parseArgs('')).toEqual([])
    expect(parseArgs('  -m my.mod "path with spaces/script.py" \'arg two\'  ')).toEqual([
      '-m',
      'my.mod',
      'path with spaces/script.py',
      'arg two',
    ])
    expect(parseArgs('--msg "hello \\"world\\"" --flag\\ value')).toEqual([
      '--msg',
      'hello "world"',
      '--flag value',
    ])
  })

  it('addMcpNotice 在 missingKey 时给出明确警告，并支持从 library.mcps 回退识别', () => {
    const warnRes = addMcpNotice('zotero', { ok: true, mcp: { name: 'zotero', key: 'ZOTERO_API_KEY', missingKey: true } })
    expect(warnRes.warn).toBe(true)
    expect(warnRes.text).toContain('ZOTERO_API_KEY')
    expect(warnRes.text).toContain('未设置')

    // 当 res.mcp 未携带 missingKey 时，从 res.library.mcps 匹配条目回退识别
    const fallbackRes = addMcpNotice('zotero', {
      ok: true,
      mcp: { name: 'zotero' },
      library: { mcps: [{ name: 'zotero', key: 'ZOTERO_API_KEY', missingKey: true }] },
    })
    expect(fallbackRes.warn).toBe(true)
    expect(fallbackRes.text).toContain('ZOTERO_API_KEY')
    expect(fallbackRes.text).toContain('未设置')

    const okRes = addMcpNotice('hpc-jobs', { ok: true, mcp: { name: 'hpc-jobs', missingKey: false } })
    expect(okRes).toEqual({ warn: false, text: '已添加 MCP hpc-jobs' })
  })

  it('addMcp 按约定契约调用 POST /api/tools/mcp/add', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true, name: 'hpc-jobs', mcp: { name: 'hpc-jobs', key: 'SLURM_TOKEN', missingKey: true } }),
    } as Response)

    const res = await addMcp('yi', {
      name: 'hpc-jobs',
      kind: 'stdio',
      url: '',
      command: 'python3',
      args: parseArgs('"backend/tools/sci_templates/async_job_mcp.py" --mode local'),
      key: 'SLURM_TOKEN',
      scope: 'team',
    })

    expect(res).toEqual({ ok: true, name: 'hpc-jobs', mcp: { name: 'hpc-jobs', key: 'SLURM_TOKEN', missingKey: true } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/tools/mcp/add?as=yi')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({
      who: 'yi',
      name: 'hpc-jobs',
      kind: 'stdio',
      url: '',
      command: 'python3',
      args: ['backend/tools/sci_templates/async_job_mcp.py', '--mode', 'local'],
      key: 'SLURM_TOKEN',
      scope: 'team',
    })
  })

  it('stats.ts lookup/num 严格隔离演示表 t2/t3 与真实运行表 lt* 及原型链属性', () => {
    // 演示表正常解析
    expect(lookup('t2.b')?.field.value).toBe('0.118')
    expect(lookup('t2.b')?.live).toBe(false)

    // 未注册的真实表 lt*、多段 ref、原型链属性不被演示表劫持
    expect(lookup('lt1.b')).toBeNull()
    expect(num('lt1.b')).toBe('缺失')
    expect(lookup('t2.b.extra')).toBeNull()
    expect(lookup('t2.toString')).toBeNull()
    expect(lookup('constructor.name')).toBeNull()

    // 注册真实运行表后优先解析真实表，且不污染演示表
    setLiveArtifacts({
      lt1: {
        name: '实跑表 1',
        title: '实验回归',
        hash: '#live1',
        by: 'Analyst',
        fields: { b: { label: '处理效应', value: '0.521' } },
      },
      t2: {
        name: '实跑表 t2',
        title: '覆盖验证',
        hash: '#live2',
        by: 'Analyst',
        fields: { b: { label: '实跑系数', value: '0.999' } },
      },
    })
    expect(lookup('lt1.b')).toMatchObject({ id: 'lt1', live: true, field: { value: '0.521' } })
    expect(num('lt1.b')).toBe('0.521')
    expect(lookup('t2.b')).toMatchObject({ id: 't2', live: true, field: { value: '0.999' } })
    // 真实 t2 不存在的字段不会悄悄跌回演示表 t2.se
    expect(lookup('t2.se')).toBeNull()
  })

  it('fetchResearchTables 拉取 /api/research/tables 并接入 setLiveArtifacts，离线时静默返回空对象', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      json: async () => ({
        tables: {
          lt1: {
            name: '表 lt1',
            title: '实跑 OLS',
            hash: '#abc1',
            by: 'Analyst',
            fields: { b: { label: '系数', value: 0.742 } },
          },
        },
      }),
    } as Response)

    const tables = await fetchResearchTables('jia')
    expect(fetchMock).toHaveBeenCalledWith('/api/research/tables?as=jia', { method: 'GET', cache: 'no-store' })
    setLiveArtifacts(tables)
    expect(num('lt1.b')).toBe('0.742')
    expect(lookup('lt1.b')?.live).toBe(true)

    // 离线/异常时静默返回 {}
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect(await fetchResearchTables('jia')).toEqual({})
  })

  it('Result 渲染真实 lt1 结果表与缺失 ID 时均不崩溃', () => {
    setLiveArtifacts({
      lt1: {
        name: '表 lt1',
        title: '实跑倒 U 检验',
        hash: '#live9',
        by: 'Analyst，刚刚',
        fields: {
          b1: { label: '一次项系数', value: '0.625' },
          b2: { label: '二次项系数', value: '-0.210' },
        },
      },
    })
    expect(artifactOf('lt1')?.live).toBe(true)
    const html = renderToStaticMarkup(createElement(Result, { id: 'lt1' }))
    expect(html).toContain('表 lt1')
    expect(html).toContain('实跑倒 U 检验')
    expect(html).toContain('0.625')
    expect(html).toContain('b1')
    expect(html).toContain('真实计算结果')

    // 缺失/未知 ID 安全降级，不抛异常
    const missingHtml = renderToStaticMarkup(createElement(Result, { id: 'lt_missing' }))
    expect(missingHtml).toContain('未找到结果表')
    expect(missingHtml).toContain('lt_missing')
  })

  it('runRedlines 放行已注册的真实 lt* 引用，不误报无出处', () => {
    setLiveArtifacts({
      lt1: {
        name: '表 lt1',
        title: '实跑回归',
        hash: '#live1',
        by: 'Analyst',
        fields: { b: { label: '系数', value: '0.418' } },
      },
    })
    const avail = availableArtifacts(initialState())
    const ok = runRedlines(['系数为 ', { ref: 'lt1.b' as never }, '，在 5% 水平上显著。'], avail)
    expect(ok.find((c) => c.id === 'backlink')?.ok).toBe(true)

    // 未注册的 lt9.b 仍应判为无出处
    const bad = runRedlines(['系数为 ', { ref: 'lt9.b' as never }, '。'], avail)
    expect(bad.find((c) => c.id === 'backlink')?.ok).toBe(false)
  })
})
