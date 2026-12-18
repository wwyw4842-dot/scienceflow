/**
 * 把后端推来的事件折成“一趟活”，和录好的是同一种形状，界面不分两套。
 * 纯函数。事件长什么样，见 backend/agents/events.py。
 */
import { halted } from './state'
import { toolName } from './mcp'
import type { Call, FeedItem, Run } from './runs'
import { num, lookup } from './stats'
import type { BotId, NumRef, Party, Role, Steer } from './types'

export interface Ev { seq: number; run: string; kind: string; at: string; sub: number | null; data: Record<string, unknown>; /** 只给谁看。空着就是大家都能看 */ to?: string; /** 哪个对话。空着是第一个 */ thread?: string }

export const when = (iso: string | number) => { const d = new Date(iso); return `周${'日一二三四五六'[d.getDay()]} ${[d.getHours(), d.getMinutes()].map((x) => String(x).padStart(2, '0')).join(':')}` }
const str = (x: unknown) => (typeof x === 'string' ? x : '')
/** Agent 交来的话：数字引用换成数字，表格和加粗的符号去掉 */
export const tidy = (t: string) =>
  t.replace(/`?\{\s*"ref"\s*:\s*"([^"]+)"\s*\}`?/g, (_, r: string) => (lookup(r as NumRef) ? num(r as NumRef) : r))
    .split('\n').filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map((l) => (/^\s*\|.*\|\s*$/.test(l) ? l.trim().slice(1, -1).split('|').map((x) => x.trim()).join('　') : l.replace(/^#+\s*/, ''))).join('\n')
    .replace(/\*\*(.+?)\*\*|`([^`]+)`/g, '$1$2').trim()
const argsOf = (x: unknown) => Object.values((x ?? {}) as object).filter((v) => typeof v === 'string' && v).join('，')

export function fold(events: Ev[]): Run[] {
  const out = new Map<string, Run>()
  const used = new Map<string, Call>()
  for (const { seq, run, kind, at, sub, data: d, to, thread } of events) {
    if (kind === 'start') {
      out.set(run, { id: run, order: 1e6 + seq, bot: (str(d.bot) || 'main') as BotId, by: (str(d.by) || 'main') as Party, who: str(d.who) as Role, task: str(d.line), why: '', line: str(d.line), at: when(at), began: Date.parse(at), status: 'run', calls: [], feed: [], ...(d.words ? { words: str(d.words) } : {}), ...(to && { only: true }), ...(thread && { thread }), ...(d.recorded ? { recorded: true } : {}) })
      continue
    }
    const r = out.get(run)
    if (!r) continue
    const c = sub ? r.calls.find((x) => x.sub === sub) : undefined
    if (d.recorded) r.recorded = true
    // 没写第几个，就是跟组长说的，管一整趟
    const heard = sub ? c : r
    const note = (x: Pick<Steer, 'kind'> & Partial<Steer>) => heard && (heard.notes ??= []).push({ by: str(d.who) as Role, text: '', at: when(at), ...x })
    const feed = (r.feed ??= [])
    const pushFeed = (item: FeedItem) => feed.push(item)
    switch (kind) {
      case 'thought': {
        const raw = str(d.text)
        if (!raw.trim()) break
        const subId = sub ?? undefined
        if (!subId) (r.thoughts ??= []).push(raw.trim())
        const last = feed.at(-1)
        if (last && last.kind === 'thought' && last.sub === subId) last.text += raw
        else pushFeed({ kind: 'thought', id: `th-${seq}`, text: raw, ...(subId ? { sub: subId } : {}) })
        break
      }
      case 'talk': {
        const text = tidy(str(d.text))
        if (text) {
          const subId = sub ?? undefined
          if (!subId) (r.talks ??= []).push(text)
          pushFeed({ kind: 'talk', id: `tk-${seq}`, text, ...(subId ? { sub: subId } : {}) })
        }
        break
      }
      case 'para': {
        if (d.how === 'note') break
        const root = out.get(run.split('/')[0])
        for (const x of new Set([r, root])) if (x) x.wrote = (x.wrote ?? 0) + 1
        break
      }
      case 'run':
        (r.labs ??= []).push({ id: Number(d.id), title: str(d.title), skill: str(d.skill), code: str(d.code), out: '', wait: true, files: [] })
        break
      case 'ran': {
        const x = r.labs?.find((k) => k.id === d.id)
        if (x) Object.assign(x, { out: str(d.out), files: d.files ?? [], wait: false, ...(d.ok === false && { bad: true }) })
        break
      }
      case 'plan':
        r.why = str(d.why) || r.why
        break
      case 'spawn': {
        const help = { ...(str(d.bot) && d.bot !== r.bot && { help: d.bot as BotId }), ...(str(d.child) && { child: str(d.child) }) }
        if (!c) r.calls.push({ tool: str(d.name), code: 'dispatch', ask: str(d.do), got: '', need: str(d.done), sub: sub!, wait: '正在做', steps: [], ...help })
        // 同一个又派了一次：接着上次交的改
        else Object.assign(c, { tries: [...(c.tries ?? []), { got: c.got, then: '组长让它接着改', say: str(d.do) }], got: '', bad: undefined, verdict: undefined, wait: '正在做', ...help })
        pushFeed({ kind: 'dispatch', id: `sp-${seq}`, sub: sub!, name: str(d.name), ...(help.help ? { bot: help.help } : {}), ...(help.child ? { child: help.child } : {}), ask: str(d.do), ...(str(d.done) ? { done: str(d.done) } : {}) })
        break
      }
      case 'use': {
        const call: Call = { tool: toolName(str(d.tool)), code: str(d.tool), ask: argsOf(d.args), got: '', wait: '正在做', mcp: str(d.mcp) }
        used.set(`${run} ${d.id}`, call)
        ;(c ? (c.steps ??= []) : r.calls).push(call)
        pushFeed({ kind: 'tool', id: `u-${seq}`, call, ...(sub ? { sub } : {}) })
        break
      }
      case 'step': {
        const call = used.get(`${run} ${d.id}`)
        if (call) Object.assign(call, { wait: undefined, got: tidy(str(d.line)) || (d.ok ? '做完了' : '没做成'), bad: !d.ok, from: d.source ? [str(d.source)] : undefined, warn: str(d.warn) || undefined, ...(typeof d.ms === 'number' ? { ms: d.ms } : {}) })
        break
      }
      case 'failed':
      case 'handin':
        if (c) Object.assign(c, { wait: undefined, got: tidy(str(kind === 'handin' ? d.text : d.why)), bad: kind === 'failed' || undefined })
        pushFeed({ kind: 'handin', id: `hi-${seq}`, sub: sub!, name: c?.tool || `子任务 ${sub}`, ...(c?.help ? { bot: c.help } : {}), text: tidy(str(kind === 'handin' ? d.text : d.why)), ok: kind === 'handin' })
        break
      case 'accept':
        if (c) c.verdict = d.ok ? '' : str(d.why) || '这份先不用'
        break
      case 'stop':
        note({ kind: 'stop' })
        break
      case 'go':
        note({ kind: 'go' })
        break
      case 'say': {
        const stopped = halted(heard?.notes)
        note({ kind: 'say', text: str(d.words), ...(d.warn ? { warn: str(d.warn) } : {}) })
        // 停着的，说完就接着做
        if (stopped) note({ kind: 'go' })
        break
      }
      case 'end':
        Object.assign(r, { status: d.ok ? 'ok' : 'warn', line: d.ok ? tidy(str(d.line)) || r.task : `${tidy(str(d.line)) || '没做成'}：${r.task}`, lacks: [...((d.missing as string[]) ?? []).map((x) => `没做成：${x}`), ...(d.warn ? [str(d.warn)] : []), ...(d.waiting ? [`在等${str(d.waiting)}点头`] : [])], cost: `${Math.max(1, Math.round((Date.parse(at) - r.began!) / 1000))} 秒` })
        for (const x of r.labs ?? []) x.wait = false
        for (const x of r.calls.flatMap((k) => [k, ...(k.steps ?? [])])) if (x.wait) Object.assign(x, { wait: undefined, got: x.got || '没做完，停了' })
    }
  }
  return [...out.values()]
}
