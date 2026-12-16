/** 录好的两趟活：自己建的 Bot 写一段引言、只改第二段。没接 Codex 时照着放，和后端推来的是同一种事件 */
import edit from './edit.jsonl?raw'
import lab from './lab.jsonl?raw'
import write from './write.jsonl?raw'
import type { Ev } from '../domain/fold'
import type { Show } from '../domain/types'

const TAPE: Record<Show['what'], Ev[]> = { write: read(write), edit: read(edit), lab: read(lab) }
function read(t: string): Ev[] { return t.trim().split('\n').map((l) => JSON.parse(l) as Ev) }

/** 换成这个人、这个 Bot、这个对话的。upto：放到第几条 */
export function reel(show: Show, upto = Infinity): Ev[] {
  const list = TAPE[show.what]
  const began = Date.parse(list[0].at)
  return list.slice(0, upto).map((e, i) => ({
    ...e, seq: i + 1, run: show.id, at: new Date(show.t + Date.parse(e.at) - began).toISOString(), to: show.by, thread: show.thread ?? '',
    data: { ...e.data, recorded: true, ...(e.kind === 'start' && { bot: show.bot, by: show.by, who: show.by, line: show.say, words: show.say }) },
  }))
}
/** 放到第 n 条要等多久。录的时候等得太久的，缩短一点 */
export const gap = (what: Show['what'], n: number) => Math.min(3200, Math.max(120, Date.parse(TAPE[what][n].at) - Date.parse(TAPE[what][n - 1].at)))
export const lengthOf = (what: Show['what']) => TAPE[what].length
