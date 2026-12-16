/**
 * 调度过程和副聊天。
 * 过程按记录一步一步放出来：先想怎么安排，再派子 Agent 同时做，交活后组长收尾。
 * 副聊天是组长和一个子 Agent 的对话，从同一份记录推导，不另写。
 */
import { planOf, type Call, type Run } from './runs'
import type { BotId } from './types'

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
const HOLD = 2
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

export interface Sub { key: string; run: Run; bot: BotId; n: number; name: string; c: Call; state: Step }
const short = (t: string) => t.split(/[：，]/)[0].replace(/^第/, '读第')
/** 一趟活派出去的子 Agent。t 不写就是已经做完的记录 */
export function subsOf(r: Run, t?: number): Sub[] {
  const steps = t === undefined ? null : stepsAt(r, t)
  return r.calls.flatMap((c, i) => {
    if (!c.sub) return []
    const state: Step = steps ? steps[i] : c.wait ? (c.wait === '还在跑' ? 'run' : 'wait') : 'done'
    // 还没派出去的不显示，轮到它时才弹出来
    if (steps && state === 'wait') return []
    const same = r.calls.filter((x) => x.sub && x.tool === c.tool).length > 1
    return [{ key: `${r.id}-${c.sub}`, run: r, bot: r.bot, n: c.sub, name: same ? short(c.ask) : c.tool, c, state }]
  })
}

export interface Talk { who: 'lead' | 'sub'; text: string; call?: boolean }
/** 组长交代什么、中途问过什么、怎么交活、组长收不收 */
export function talkOf(x: Sub): Talk[] {
  const { c } = x
  const given = c.from?.filter((f) => f !== '录制回放')
  const out: Talk[] = [{ who: 'lead', text: `${c.tool}${c.ask.includes('：') ? '，' : '：'}${c.ask}。${given?.length ? `\n给你的材料：${given.join('、')}。` : ''}${c.need ? `\n这样算做好：${c.need}。` : ''}` }]
  if (x.state === 'wait') return [...out, { who: 'sub', text: `收到，${c.wait ?? '等一下再开始'}。` }]
  if (c.asked) out.push({ who: 'sub', text: c.asked.q }, { who: 'lead', text: c.asked.a })
  if (x.state === 'run') return [...out, { who: 'sub', text: '正在做……' }]
  for (const k of c.tries ?? []) out.push({ who: 'sub', text: `${k.got}。` }, { who: 'lead', text: k.say })
  return [...out, { who: 'sub', text: `做完了：${c.got}。`, call: true }, { who: 'lead', text: '核对过了，符合要求，收下。' }]
}
