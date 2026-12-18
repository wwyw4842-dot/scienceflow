import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fold, tidy, type Ev } from '../src/domain/fold'
import { handsOf, subsOf, talkOf, thoughtTip } from '../src/domain/live'
import { crewOf, maySteer, planOf } from '../src/domain/runs'
import { initialState } from '../src/domain/state'
import { num } from '../src/domain/stats'
import { letters } from '../src/domain/team'

/** 仓库里那份真跑的录制 */
const real: Ev[] = readFileSync(join(import.meta.dirname, '../../backend/recordings/example.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
let seq = 0
const ev = (kind: string, data: Ev['data'] = {}, sub: number | null = null, run = 'r1', to = ''): Ev => ({ seq: ++seq, run, kind, at: `2026-12-16T07:10:${String(seq % 60).padStart(2, '0')}+00:00`, sub, data, to })
const start = (more: Ev['data'] = {}, run = 'r1', to = '') => ev('start', { bot: 'main', by: 'jia', who: 'jia', line: '补一段机制分析', ...more }, null, run, to)
const spawn = (n: number, more: Ev['data'] = {}, run = 'r1') => ev('spawn', { name: `第 ${n} 件`, do: '查一查', done: '写明出处', times: 1, ...more }, n, run)

describe('真跑的事件折成一趟活', () => {
  const [r] = fold(real)
  it('样本里三个子 Agent 都认得出，用过的工具一条条都在', () => {
    expect(fold(real)).toHaveLength(1)
    expect(crewOf(r)).toBe(3)
    expect(subsOf(r).map((x) => x.name)).toEqual(['查规范', '查文献', '查统计表'])
    expect(r.calls.find((c) => c.sub === 3)!.steps!.map((c) => c.tool)).toEqual(['读记忆', '查笔记', '读统计表'])
    expect(planOf(r)).toContain('派了 3 个子 Agent')
  })
  it('做完的没有一步还写着“正在做”；正文和结果都在；先后按序号排', () => {
    expect(r).toMatchObject({ status: 'ok', bot: 'write', by: 'main', who: 'jia' })
    expect(JSON.stringify(r)).not.toContain('正在做')
    expect(r.wrote).toBe(real.filter((e) => e.kind === 'para' && e.data.how !== 'note').length)
    expect(r.order).toBe(1e6 + real[0].seq)
  })
  it('放到一半就看得到谁还在做', () => {
    const half = fold(real.slice(0, real.findIndex((e) => e.kind === 'handin') + 1))[0]
    expect(half.status).toBe('run')
    expect(subsOf(half).map((x) => x.state)).toEqual(['run', 'done', 'run'])
    expect(half.calls[0].steps!.length).toBeGreaterThan(0)
  })
  it('交来的话里，数字引用换成数字，表格符号去掉', () => {
    expect(tidy('系数为 {"ref":"t2.b"}，**显著**')).toBe(`系数为 ${num('t2.b')}，显著`)
    expect(tidy('| 条目 | 出处 |\n|---|---|\n| 标准误 | 规范库 |')).toBe('条目　出处\n标准误　规范库')
    expect(tidy('{"ref":"文献笔记第1条"}')).toBe('文献笔记第1条')
    expect(talkOf(subsOf(r)[2]).map((l) => l.text).join()).not.toContain('"ref"')
  })
})

describe('人打断、插话、提醒', () => {
  it('停一个：只停那一个；插话以后接着做，提醒写在旁边', () => {
    const list = [start(), spawn(1), spawn(2), ev('stop', { who: 'jia' }, 1)]
    expect(subsOf(fold(list)[0]).map((x) => x.state)).toEqual(['stop', 'run'])
    const r = fold([...list, ev('say', { who: 'jia', words: '样本用 2015 年以后的', warn: '和主样本对不上' }, 1)])[0]
    expect(subsOf(r)[0].state).toBe('run')
    const talk = talkOf(subsOf(r)[0])
    expect(talk.filter((l) => l.who === 'man').map((l) => l.text)).toEqual(['先停一下。', '样本用 2015 年以后的'])
    expect(talk.some((l) => l.text.startsWith('收到，照做。提醒一句：和主样本对不上'))).toBe(true)
  })
  it('没写第几个，就是管一整趟', () => {
    const r = fold([start(), ev('stop', { who: 'jia' })])[0]
    expect(r.notes!.map((k) => k.kind)).toEqual(['stop'])
    expect(fold([start(), ev('stop', { who: 'jia' }), ev('say', { who: 'jia', words: '先写第二段' })])[0].notes!.map((k) => k.kind)).toEqual(['stop', 'say', 'go'])
  })
  it('课题组成员都能打断和插话引导', () => {
    const r = fold([start({ bot: 'stat' })])[0]
    expect((['pi', 'jia', 'yi'] as const).filter((x) => maySteer(r, x))).toEqual(['pi', 'jia', 'yi'])
  })
})

describe('照实说', () => {
  it('没做成的，写明为什么、是哪件事', () => {
    expect(fold([start(), ev('end', { ok: false, line: '后端重启了，这趟活没做完' })])[0]).toMatchObject({ status: 'warn', line: '后端重启了，这趟活没做完：补一段机制分析' })
  })
  it('没做成、没收齐、要留意的都列出来，活照样算交了', () => {
    const r = fold([start(), spawn(1), ev('failed', { why: '表里没有这一列' }, 1), ev('end', { ok: true, line: '写好了', segs: ['一句话'], missing: ['第 1 件'], warn: '0.5 没有出处', waiting: '甲' })])[0]
    expect(r.status).toBe('ok')
    expect(r.lacks).toEqual(['没做成：第 1 件', '0.5 没有出处', '在等甲点头'])
    expect(r.calls[0]).toMatchObject({ bad: true, got: '表里没有这一列' })
  })
  it('同一个接着改：上次交的留着；组长不收的写明为什么', () => {
    const r = fold([start(), spawn(1), ev('handin', { text: '第一次' }, 1), ev('accept', { ok: false, why: '缺出处' }, 1), spawn(1, { do: '补上出处', times: 2 }), ev('handin', { text: '第二次' }, 1)])[0]
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0]).toMatchObject({ got: '第二次', tries: [{ got: '第一次', say: '补上出处' }] })
    const no = fold([start(), spawn(1), ev('handin', { text: '第一次' }, 1), ev('accept', { ok: false, why: '缺出处' }, 1)])[0]
    expect(talkOf(subsOf(no)[0]).at(-1)!.text).toBe('这份先不用：缺出处')
  })
  it('交给别的 Bot 的，看得出找了谁；那边另是一趟，交回来的只显示那句话', () => {
    const list = fold([start(), spawn(1, { bot: 'stat', child: 'r1/1.1' }), start({ bot: 'stat', by: 'main', line: '跑检验' }, 'r1/1.1'), ev('end', { ok: true, line: '算好了' }, null, 'r1/1.1'), ev('handin', { text: '算好了', child: 'r1/1.1' }, 1)])
    expect(list.map((r) => [r.id, r.bot, r.by])).toEqual([['r1', 'main', 'jia'], ['r1/1.1', 'stat', 'main']])
    expect(list[0].calls[0]).toMatchObject({ help: 'stat', got: '算好了' })
    // 小组协作里也有这一句，只出现一次
    expect(letters(initialState(), list).filter((l) => l.from === 'main')).toMatchObject([{ to: 'stat', kind: 'job', text: '跑检验', reply: '算好了' }])
  })
  it('从私下聊天派的，标着只有本人看得到，记得是哪个对话里的；放录制的写明是录好的', () => {
    const r = fold([{ ...start({ bot: 'stat' }, 'r2', 'jia'), thread: 't2' }])[0]
    expect(r).toMatchObject({ only: true, thread: 't2' })
    expect(fold([start({ recorded: true })])[0].recorded).toBe(true)
  })
  it('跑的代码、输出、出来的文件都在；跑错了的标出来，没跑完的不再转圈', () => {
    const files = [{ id: 'f1', name: '结果.csv', src: '/api/file/f1' }]
    const r = fold([start(), ev('run', { id: 1, title: '看数据', skill: '', code: 'print(1)' }), ev('ran', { id: 1, ok: true, out: '1', files }), ev('run', { id: 2, title: '画图', code: 'x' }, 1), ev('ran', { id: 2, ok: false, out: '没有 x', files: [] }, 1), ev('run', { id: 3, title: '再画', code: 'y' })])[0]
    expect(r.labs!.map((x) => [x.title, x.out, x.wait, !!x.bad])).toEqual([['看数据', '1', false, false], ['画图', '没有 x', false, true], ['再画', '', true, false]])
    expect(r.labs![0].files).toEqual(files)
  })
  it('用了外面接进来的 MCP，写明是哪一个；只来了一半的事件不会出错', () => {
    const r = fold([start(), ev('use', { id: 1, tool: 'find_paper', mcp: 'zotero', args: { words: '绿色创新' } }), ev('step', { id: 1, tool: 'find_paper', mcp: 'zotero', ok: true, line: '找到 3 篇', source: 'zotero' })])[0]
    expect(r.calls[0]).toMatchObject({ tool: 'find_paper', mcp: 'zotero', ask: '绿色创新', got: '找到 3 篇', wait: undefined })
    expect(fold([ev('handin', { text: 'x' }, 1), ev('step', { id: 9 })])).toEqual([])
  })
  it('流式思考过程按顺序并入时间线，且运行中状态实时展示最新思考句与工具耗时', () => {
    const r = fold([
      start({ bot: 'write' }),
      ev('thought', { text: '**核对规范**\n先读记忆' }),
      ev('thought', { text: '和规范库' }),
      ev('use', { id: 1, tool: 'read_memory', mcp: 'memory', args: {} }),
      ev('step', { id: 1, tool: 'read_memory', mcp: 'memory', ok: true, ms: 12, line: '读到 4 条锚点', source: '课题记忆' }),
      ev('thought', { text: '**整理结论**\n准备回复' }),
    ])[0]
    expect(r.feed!.map((x) => x.kind)).toEqual(['thought', 'tool', 'thought'])
    expect(r.feed![0]).toMatchObject({ kind: 'thought', text: '**核对规范**\n先读记忆和规范库' })
    expect(r.calls[0]).toMatchObject({ ms: 12, got: '读到 4 条锚点' })
    expect(thoughtTip(r)).toBe('准备回复')
    expect(handsOf(r).at(-1)!.now).toBe('准备回复')
  })
})
