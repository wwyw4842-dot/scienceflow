/**
 * 小组之间的消息和排队。从计划和记录推导，不另存。
 * 派活要排队；问一句不用排队，但只答已经有的结果；告诉一声不用回。
 */
import { MEMBERS } from './copy'
import { orderOf, runs } from './runs'
import { OLD, autoStep, changedAnchor, robust } from './state'
import type { AppState, BotId, Party } from './types'

export const KIND = { job: '派活', ask: '问一句', tell: '告诉一声' } as const
export interface Letter { id: string; order: number; from: BotId; to: BotId; kind: keyof typeof KIND; text: string; at: string; reply?: string }

/** list：全部的活，接了 Codex 就连真跑的一起给 */
export function letters(s: AppState, list = runs(s)): Letter[] {
  const out: Letter[] = []
  for (const r of list) {
    if (r.by === 'main') out.push({ id: `l-${r.id}`, order: r.order, from: 'main', to: r.bot, kind: 'job', text: r.task, at: r.at, reply: r.status === 'run' ? undefined : r.line })
    // 真跑的，交给别的 Bot 就是另一趟活，上面已经有了
    if (!r.began) r.calls.forEach((c, i) => c.help && out.push({ id: `l-${r.id}-${i}`, order: r.order + 0.01, from: r.bot, to: c.help, kind: 'ask', text: c.ask, at: r.at, reply: c.got }))
    if (r.id === 'r-utest') out.push({ id: 'l-back', order: r.order + 0.2, from: 'stat', to: 'write', kind: 'tell', text: '表 3 可以用了。乙还没看过', at: r.at })
  }
  for (const u of s.utterances) if (u.where === '批注') out.push({ id: `l-${u.id}`, order: orderOf(u.id) + 0.2, from: 'gate', to: 'write', kind: 'tell', text: `张老师写了批注：“${u.text}”`, at: u.at })
  const moved = changedAnchor(s)
  if (moved) for (const to of ['stat', 'write'] as const) out.push({ id: `l-old-${to}`, order: (moved.seq ?? 0) + (to === 'stat' ? 0.1 : 0.2), from: 'main', to, kind: 'tell', text: `${moved.label}改了。手上的接着做，旧结果标上“${OLD}”`, at: moved.confirmedAt })
  return out.sort((a, b) => b.order - a.order)
}

/** doing 正在做；wait 排着 */
export interface Slot { what: string; from: Party; state: 'doing' | 'wait'; note: string }
export const SLOT = { doing: '正在做', wait: '排队' } as const

/** 每个小组手上的活，做在前、排在后 */
export function queueOf(s: AppState, bot: BotId): Slot[] {
  const out: Slot[] = []
  const next = autoStep(s)
  if (bot === 'stat') {
    const r = robust(s)
    if (!r.over) out.push({ what: '稳健性检验', from: 'yi', state: 'doing', note: `跑完 ${r.done} 组，还有 ${3 - r.done} 组${r.held ? `，其中 ${r.held} 组被叫停` : ''}` })
    if (next === 'test') out.push({ what: '补倒 U 型检验', from: 'main', state: 'doing', note: 'Orchestrator 直接派来的' })
  }
  if (bot === 'write') {
    if (next === 'test' || next === 'draft') out.push({ what: '用表 3 写新的一稿', from: 'main', state: next === 'draft' ? 'doing' : 'wait', note: next === 'draft' ? '初稿留着' : '等 Analyst 算完' })
    if (next === 'note') out.push({ what: '照张老师的批注写新的一稿', from: 'gate', state: 'doing', note: '上一稿留着' })
  }
  if (bot === 'check' && next) out.push({ what: '查新的一稿', from: 'main', state: 'wait', note: '等 Writer 写完' })
  // 支线和张老师派的任务：乙的归统计 Bot，甲的归写作 Bot
  const mine = { stat: 'yi', write: 'jia' }[bot as 'stat' | 'write']
  for (const n of s.nodes) if ((n.side || (n.task && s.messages.find((m) => m.id === n.task)?.task === 'open')) && n.owner === mine) out.push({ what: n.title, from: 'pi', state: 'wait', note: `${n.side ? '张老师另开的支线' : '张老师派的任务'}。演示版没有录制，先排着` })
  for (const n of s.nodes) {
    const i = n.zone === 'verify' && s.ideas.find((x) => x.id === n.idea)
    if (i && n.owner === mine) out.push({ what: n.title, from: 'pi', state: 'wait', note: `${MEMBERS[i.by].name}的想法，张老师说试试看。演示版没有录制，先排着` })
  }
  return out
}

export const RULES = [
  '派活不用先问谁。Orchestrator 直接派，主人看得到，随时能叫停、改方向。',
  'Orchestrator 不排队。每个小组同时最多做 3 趟，多的排着。',
  '“问一句”不用排队，马上答。',
  '新算的、新写的都另存一份，旧的不动。',
  '锚点改了，手上的接着做，旧结果标上“按旧锚点算的”。',
]
