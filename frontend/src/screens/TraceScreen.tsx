import { useState } from 'react'
import { botOf, BOT_IDS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { mcp, mcpOf } from '../domain/mcp'
import { crewOf, orderOf, type Call, type Run } from '../domain/runs'
import type { BotId, TraceEvent } from '../domain/types'
import { useRuns, useStore } from '../store'
import { Avatar } from '../ui/bits'
import { RunView, isLookup } from '../ui/blocks'

/** 以 Bot 为中心：每一趟活，展开就是它调用的工具和查到的东西 */
export function TraceScreen() {
  const { s, role, route, go, mine } = useStore()
  const ids: BotId[] = [...BOT_IDS, ...mine.map((b) => b.id)]
  const [only, setOnly] = useState(false)
  const bot = route.id ? ids.find((b) => b === route.id) ?? null : null
  const via = route.id === 'mcp' ? mcp(route.sub ?? '') : undefined
  const keep = via ? (c: Call) => mcpOf(c.code) === via : only ? isLookup : undefined
  const all = useRuns()
  const list = all.filter((r) => (!bot || r.bot === bot) && (!keep || r.calls.some(keep))).reverse()
  const shown = list.map((r) => (keep ? r.calls.filter(keep) : r.calls))
  const calls = shown.reduce((n, x) => n + x.length, 0)
  const crew = shown.reduce((n, x) => n + crewOf({ calls: x }), 0)
  // 人做的决定也插进来，看得出 Bot 交的东西后来怎样了
  const people = bot || keep ? [] : s.trace.filter((e) => e.by && (e.kind === 'decide' || e.kind === 'final') && (!e.only || e.only.includes(role)))
  const rows: { order: number; at: string; r?: Run; e?: TraceEvent }[] = [...list.map((r) => ({ order: r.order, at: r.at, r })), ...people.map((e) => ({ order: orderOf(e.id), at: e.at, e }))].sort((a, b) => b.order - a.order)
  const first = rows.findIndex((x) => x.r)
  let day = ''
  return (
    <div className="page">
      <div className="page-in">
        <div className="trace-f">
          <div className="chips" role="group" aria-label="看哪个 Bot">
            <button className={bot || via ? 'chip' : 'chip on'} aria-pressed={!bot && !via} onClick={() => go('trace')}>全部</button>
            {via && <button className="chip on" aria-pressed="true" onClick={() => go('trace')}>只看 {via.name} MCP ×</button>}
            {ids.map((b) => <button key={b} className={bot === b ? 'chip on' : 'chip'} aria-pressed={bot === b} onClick={() => go(`trace/${b}`)}><Avatar who={b} size="sm" />{botOf(b).name}<i>{all.filter((r) => r.bot === b).length}</i></button>)}
          </div>
          {!via && <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />只看查了什么</label>}
        </div>
        <p className="mut">{list.length} 趟活，{calls} 次工具调用{crew > 0 && `，派过 ${crew} 个子 Agent`}</p>
        {rows.map((x, i) => {
          const d = x.at.split(' ')[0]
          const sep = d !== day
          day = d
          return (
            <div key={(x.r?.id ?? x.e!.id) + only + (via?.id ?? '')}>
              {sep && <h2 className="day-h">{d}</h2>}
              {x.r ? <RunView r={x.r} open={i === first || !!keep} only={keep} />
                : <div className="did wide"><Avatar who={x.e!.by!} size="sm" /><span>{x.e!.title.startsWith(MEMBERS[x.e!.by!].name) ? '' : MEMBERS[x.e!.by!].name}{x.e!.title}{x.e!.quote && `：“${x.e!.quote}”`}</span><time>{x.at}</time></div>}
            </div>
          )
        })}
        {list.length === 0 && <p className="mut">{bot ? `${spaced(botOf(bot).name)}还没有干过活。` : '还没有记录。'}</p>}
      </div>
    </div>
  )
}
