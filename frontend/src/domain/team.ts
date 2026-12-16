/**
 * 小组之间的消息和排队。从计划和记录推导，不另存。
 * 派活要排队；问一句不用排队，但只答已经有的结果；告诉一声不用回。
 */
import { canReplayNote } from '../replay/fakeAi'
import { MEMBERS } from './copy'
import { orderOf, runsFor, sealed } from './runs'
import { changedAnchor, draftOf, piNote, robust } from './state'
import type { AppState, BotId, Party, Role } from './types'

export const KIND = { job: '派活', ask: '问一句', tell: '告诉一声' } as const
export interface Letter { id: string; order: number; from: BotId; to: BotId; kind: keyof typeof KIND; text: string; at: string; reply?: string }

export function letters(s: AppState, role: Role): Letter[] {
  const out: Letter[] = []
  for (const r of runsFor(s, role)) {
    if (r.by === 'main' && r.bot !== 'main') out.push({ id: `l-${r.id}`, order: r.order, from: 'main', to: r.bot, kind: 'job', text: r.task, at: r.at, reply: r.line })
    r.calls.forEach((c, i) => c.help && out.push({ id: `l-${r.id}-${i}`, order: r.order + 0.01, from: r.bot, to: c.help, kind: 'ask', text: c.ask, at: r.at, reply: c.got }))
  }
  const sent = s.trace.find((e) => e.title === '交接给乙')
  if (sent) out.push({ id: 'l-hand', order: orderOf(sent.id) + 0.2, from: 'main', to: 'stat', kind: 'job', text: '补一份倒 U 型检验', at: sent.at, reply: s.utest === 'done' ? (sealed(s, role) ? '跑完了，等乙批准回传' : '做完了，支持倒 U 型') : s.declined ? '乙没批准，先放着' : '收到，排上了，等乙批准' })
  const back = s.trace.find((e) => e.kind === 'decide' && e.title.endsWith('直接回传给甲')) ?? s.trace.find((e) => e.title === '批准把检验结果回传给甲')
  if (back) out.push({ id: 'l-back', order: orderOf(back.id) + 0.2, from: 'stat', to: 'write', kind: 'tell', text: '表 3 可以用了', at: back.at })
  const note = piNote(s)
  if (note) out.push({ id: 'l-note', order: orderOf(note.id) + 0.2, from: 'gate', to: 'write', kind: 'tell', text: `张老师写了批注：“${note.text}”`, at: note.at })
  const moved = changedAnchor(s)
  if (moved) for (const to of ['stat', 'write'] as const) out.push({ id: `l-stop-${to}`, order: (moved.seq ?? 0) + (to === 'stat' ? 0.1 : 0.2), from: 'main', to, kind: 'tell', text: `${moved.label}改了，手上和排着的先停下，旧结果别用`, at: moved.confirmedAt })
  return out.sort((a, b) => b.order - a.order)
}

/** doing 正在做；hold 轮到了，等人点头；wait 等别的小组 */
export interface Slot { what: string; from: Party; state: 'doing' | 'hold' | 'wait'; note: string }
export const SLOT = { doing: '正在做', hold: '等人点头', wait: '排队' } as const

/** 每个小组手上的活，做在前、排在后 */
export function queueOf(s: AppState, bot: BotId): Slot[] {
  const out: Slot[] = []
  const hand = s.cards.find((c) => c.kind === 'handoff')
  const open = hand?.status === 'open'
  const tested = s.utest === 'done'
  if (bot === 'stat') {
    const r = robust(s)
    if (!r.over) out.push({ what: '稳健性检验', from: 'yi', state: r.held && tested ? 'hold' : 'doing', note: `跑完 ${r.done} 组，还有 ${3 - r.done} 组${r.held ? `，其中 ${r.held} 组被乙叫停` : ''}` })
    if (open && !tested) out.push({ what: '倒 U 型检验', from: 'main', state: 'hold', note: s.declined ? '乙没批准，先放着，不挡别的活' : '等乙批准。甲在等，批准后下一个就做它' })
    if (open && tested) out.push({ what: '把表 3 发给甲', from: 'main', state: 'hold', note: '等乙批准' })
  }
  if (bot === 'write') {
    if (s.phase === 'blocked') out.push({ what: '用检验结果更新正文', from: 'main', state: tested && !open ? 'hold' : 'wait', note: !tested ? '等统计 Bot 算完' : open ? '等乙批准回传' : '等甲点“更新正文”' })
    if (s.phase === 'decided') out.push({ what: '照批注改', from: 'main', state: 'hold', note: '等甲点头' })
  }
  const redo = s.phase === 'blocked' || (s.phase === 'decided' && canReplayNote(piNote(s)?.text ?? '', draftOf(s, s.adopted)?.branch ?? 'A'))
  if (bot === 'check' && redo) out.push({ what: '查改好的正文', from: 'main', state: 'wait', note: '等写作 Bot 写完' })
  if (bot === 'gate') {
    if (s.phase === 'passed') out.push({ what: '把结果送给张老师', from: 'main', state: 'wait', note: '等乙复核' })
    if (s.phase === 'forked') out.push({ what: '请张老师选一版', from: 'main', state: 'hold', note: '等张老师选' })
    if (s.phase === 'decided') out.push({ what: '送老师定稿', from: 'main', state: 'wait', note: '等批注改完' })
    if (s.phase === 'signoff') out.push({ what: '送老师定稿', from: 'main', state: 'hold', note: s.held ? '张老师说先不定稿' : '等张老师批准' })
  }
  // 支线和张老师派的任务：乙的归统计 Bot，甲的归写作 Bot
  const mine = { stat: 'yi', write: 'jia' }[bot as 'stat' | 'write']
  for (const n of s.nodes) if ((n.side || (n.task && s.messages.find((m) => m.id === n.task)?.task === 'open')) && n.owner === mine) out.push({ what: n.title, from: 'pi', state: 'wait', note: `${n.side ? '张老师另开的支线' : '张老师派的任务'}。演示版没有录制，先排着` })
  for (const n of s.nodes) {
    const i = n.zone === 'verify' && s.ideas.find((x) => x.id === n.idea)
    if (i && n.owner === mine) out.push({ what: n.title, from: 'pi', state: 'wait', note: `${MEMBERS[i.by].name}的想法，张老师说试试看。演示版没有录制，先排着` })
  }
  const bad = changedAnchor(s)
  return bad ? out.map((x) => ({ ...x, state: 'hold' as const, note: `${bad.label}改了，先停下` })) : out
}

export const RULES = [
  '每个小组一次只做一趟活，新来的排在后面。一趟活里可以派几个子 Agent 同时做。',
  '手上正在做的不打断。下一个先做有人在等的，其余先到先做。',
  '“问一句”不用排队，马上答，但只答已经有的结果。要开新的活，就得排队。',
  '要批准的活先放着，不挡后面的。批准了再按先后做。',
  '同样的活只排一次。锚点改了，手上和排着的都停下。',
]
