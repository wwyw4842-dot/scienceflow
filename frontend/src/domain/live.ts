/**
 * 调度过程，和谁在干什么。
 * 过程按记录一步一步放出来：先想怎么安排，再派子 Agent 同时做，交活后组长收尾。
 * 聊天里一个人一行：谁、正在干什么、干完打勾。点开一行，看组长怎么交代、它交回了什么，从同一份记录推导，不另写。
 */
import { botOf } from './bots'
import { BUILT_IN, mcpOf } from './mcp'
import { planOf, runs, type Call, type Run } from './runs'
import { halted } from './state'
import type { AppState, BotId, Role, Steer } from './types'

export type Step = 'wait' | 'run' | 'done'

/** 连着的几步都是子 Agent 做的，就是同时做的一组 */
export function groups(calls: Call[]) {
  const out: { crew: boolean; list: { c: Call; i: number }[] }[] = []
  calls.forEach((c, i) => {
    const crew = !!c.sub
    if (out.at(-1)?.crew !== crew) out.push({ crew, list: [] })
    out.at(-1)!.list.push({ c, i })
  })
  return out
}
/** 同时做的几个，谁先交活：重试过的最后交，其余中间的先交，看得出不是一个接一个 */
const rank = (list: { c: Call }[]) => {
  const order = list.map((x, k) => ({ k, late: (x.c.tries ? 100 : 0) + ((k + 1) % list.length) })).sort((a, b) => a.late - b.late)
  return list.map((_, k) => order.findIndex((o) => o.k === k))
}
/** 第 0 拍在想，第 1 拍定下怎么安排，之后开始做 */
const START = 2
/** 子 Agent 一起开工后，多停几拍再陆续交活，不然看不清是同时在做 */
const HOLD = 5
/** 一趟活要放几拍，最后留一拍显示结果 */
export const ticksOf = (r: Run) => START + r.calls.length + HOLD * groups(r.calls).filter((g) => g.crew).length + 1
/** 第 t 拍时，每一步是等着、在做，还是做完了 */
export function stepsAt(r: Run, t: number): Step[] {
  const out: Step[] = []
  let at = START
  for (const g of groups(r.calls)) {
    const late = rank(g.list)
    g.list.forEach((x, k) => {
      const begin = g.crew ? at : at + k
      const end = g.crew ? at + HOLD + 1 + late[k] : begin + 1
      out[x.i] = t < begin ? 'wait' : t < end ? 'run' : 'done'
    })
    at += g.list.length + (g.crew ? HOLD : 0)
  }
  return out
}
export const isOver = (r: Run, t: number) => t >= ticksOf(r) - 1
export const planAt = (r: Run, t: number) => (t < 1 ? null : planOf(r))
/** 几趟活一趟接一趟。返回每一趟自己走到第几拍，还没轮到的是 -1 */
export function spread(list: Run[], tick: number): number[] {
  let left = tick
  return list.map((r) => { const mine = left; left -= ticksOf(r); return mine < 0 ? -1 : Math.min(mine, ticksOf(r) - 1) })
}

/* ---------- 副聊天 ---------- */

export interface Sub { key: string; run: Run; bot: BotId; n: number; name: string; c: Call; state: Step | 'stop' }
const short = (t: string) => t.split(/[：，]/)[0].replace(/^第/, '读第')
/** 一趟活派出去的子 Agent。t 不写就是已经做完的记录。stopped：哪些被人叫停了 */
export function subsOf(r: Run, t?: number, stopped: (key: string) => boolean = () => false): Sub[] {
  const steps = t === undefined ? null : stepsAt(r, t)
  return r.calls.flatMap((c, i) => {
    if (!c.sub) return []
    const state: Step = steps ? steps[i] : c.wait ? (c.wait === '等前三组' ? 'wait' : 'run') : 'done'
    // 还没派出去的不显示，轮到它时才弹出来
    if (steps && state === 'wait') return []
    const same = r.calls.filter((x) => x.sub && x.tool === c.tool).length > 1
    const key = `${r.id}-${c.sub}`
    return [{ key, run: r, bot: r.bot, n: c.sub, name: same ? short(c.ask) : c.tool, c, state: state === 'run' && (stopped(key) || halted(c.notes)) ? 'stop' as const : state }]
  })
}

/** 已经交活了，不能再打断 */
export const isHandedIn = (s: AppState, key: string) => runs(s).some((r) => subsOf(r).some((x) => x.key === key && x.state === 'done'))
/** 放到下一拍时，有没有哪个被叫停的会交活。有就先等着，别的照做 */
export const held = (list: Run[], tick: number, stopped: (key: string) => boolean) => {
  const now = spread(list, tick), next = spread(list, tick + 1)
  return list.some((r, i) => next[i] >= 0 && subsOf(r, next[i]).some((x) => x.state === 'done' && stopped(x.key) && !subsOf(r, Math.max(now[i], 0)).some((y) => y.key === x.key && y.state === 'done')))
}
/* ---------- 谁在干什么 ---------- */

/** 一行：一个子 Agent，或者组长自己。now：正在干什么，干完了就是交回了什么 */
export interface Hand { key: string; name: string; bot: BotId; lead?: boolean; state: Sub['state'] | 'bad'; now: string; sub?: Sub }
const first = (t: string) => t.replace(/[“”「」*`]/g, '').split(/\n/).map((x) => x.replace(/^(?:[\s\-•·#]|\d+[.、])+/, '').trim()).find(Boolean)?.split(/[。！？；]/)[0] ?? ''
/** 最新思考摘要句（取最后一段非空行或小标题） */
export function thoughtTip(r: Run): string {
  const th = [...(r.feed ?? [])].reverse().find((x) => x.kind === 'thought' && !x.sub)
  if (!th || th.kind !== 'thought') return ''
  const lines = th.text.split(/\n/).map((l) => l.replace(/[*`]/g, '').replace(/^[\s\-•·\d.#、]+/, '').trim()).filter(Boolean)
  const raw = lines.at(-1) ?? ''
  return raw.length > 48 ? raw.slice(0, 48) + '…' : raw
}
/** 工具的本名不给人看 */
const doing = (c?: Call) => (!c ? '' : BUILT_IN.includes(c.code) || mcpOf(c.code) || c.tool !== c.code ? `正在${c.tool}` : '正在用接进来的工具')
/** kid：交给别的 Bot 的那一趟。t：录好的放到第几拍 */
export function handsOf(r: Run, t?: number, stopped?: (key: string) => boolean, kid?: (id: string) => Run | undefined): Hand[] {
  const steps = t === undefined ? r.calls.map((c): Step => (c.wait ? 'run' : 'done')) : stepsAt(r, t)
  const out = subsOf(r, t, stopped).map((x): Hand => {
    const deep = [...(x.c.steps ?? []), ...(kid?.(x.c.child ?? '')?.calls ?? [])].findLast((c) => c.wait && !c.sub)
    return {
      key: x.key, name: x.name, bot: x.c.help ?? r.bot, sub: x, state: x.c.bad ? 'bad' : x.state,
      now: x.state === 'stop' ? '停下了' : x.state === 'wait' ? '还没轮到' : x.state === 'run' ? doing(deep) || first(x.c.ask) : first(x.c.got) || '做完了',
    }
  })
  const over = t === undefined ? r.status !== 'run' : isOver(r, t)
  const own = r.calls.map((c, i) => ({ c, s: steps[i] })).filter((x) => !x.c.sub)
  const busy = out.some((h) => h.state === 'run' || h.state === 'stop')
  const now = own.findLast((x) => x.s === 'run')?.c
  const doneOwn = own.filter((x) => x.s === 'done').length
  const tip = thoughtTip(r)
  const lead: Hand = { key: `${r.id}-0`, name: botOf(r.bot).name, bot: r.bot, lead: true, state: halted(r.notes) && !over ? 'stop' : over ? (r.status === 'warn' && !!r.began ? 'bad' : 'done') : busy ? 'wait' : 'run',
    now: over ? (r.wrote ? `写了 ${r.wrote} 段` : own.length ? own.at(-1)!.c.got : '合起来了') : halted(r.notes) ? '停下了' : busy ? '等大家交回来' : doing(now) || (tip ? tip : (r.talks?.length ?? 0) > 1 ? first(r.talks!.at(-1)!) : doneOwn ? `已完成 ${doneOwn} 步 · 正在思考` : out.length ? '正在合起来' : r.talks?.length || r.why ? '正在做' : '正在思考') }
  return [...out, lead]
}

export interface Talk { who: 'lead' | 'sub' | 'man'; by?: Role; text: string; call?: boolean; steps?: Call[] }
/** 组长交代什么、中途问过什么、怎么交活、组长收不收 */
export function talkOf(x: Sub, notes: Steer[] = x.c.notes ?? []): Talk[] {
  const { c } = x
  const real = !!x.run.began
  const given = c.from?.filter((f) => f !== '录制回放')
  const out: Talk[] = [{ who: 'lead', text: `${c.tool}${c.ask.includes('：') ? '，' : '：'}${c.ask}。${given?.length ? `\n给你的材料：${given.join('、')}。` : ''}${c.need ? `\n这样算做好：${c.need}。` : ''}` }]
  if (x.state === 'wait') return [...out, { who: 'sub', text: `收到，${c.wait ?? '等一下再开始'}。` }]
  if (c.asked) out.push({ who: 'sub', text: c.asked.q }, { who: 'lead', text: c.asked.a })
  // 人插的话，原样放进来
  notes.forEach((k, i) => {
    if (k.kind === 'stop') out.push({ who: 'man', by: k.by, text: '先停一下。' }, { who: 'sub', text: '停下了，等你说。' })
    else if (k.kind === 'say') out.push({ who: 'man', by: k.by, text: k.text }, { who: 'sub', text: k.warn ? `收到，照做。提醒一句：${k.warn}，结果会单独标出来。` : '收到，接着做。' })
    else if (notes[i - 1]?.kind !== 'say') out.push({ who: 'man', by: k.by, text: '接着做吧。' }, { who: 'sub', text: '好，接着做。' })
  })
  if (c.steps?.length) out.push({ who: 'sub', text: x.state === 'done' ? '用了这些工具。' : '正在用这些工具。', steps: c.steps })
  if (x.state === 'stop') return out
  if (x.state === 'run') return [...out, { who: 'sub', text: '正在做……' }]
  for (const k of c.tries ?? []) out.push({ who: 'sub', text: `${k.got}。` }, { who: 'lead', text: k.say })
  if (real) return [...out, { who: 'sub', text: c.got }, ...(c.verdict === undefined ? [] : [{ who: 'lead' as const, text: c.verdict ? `这份先不用：${c.verdict}` : '收下了。' }])]
  return [...out, { who: 'sub', text: `做完了：${c.got}。`, call: true }, { who: 'lead', text: notes.some((k) => k.kind === 'say') ? '核对过了，收下。演示版的结果是录好的，没有跟着你们插的话变。' : '核对过了，符合要求，收下。' }]
}
