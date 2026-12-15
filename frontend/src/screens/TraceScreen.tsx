import { useState } from 'react'
import { BOTS, BOT_IDS, isBot, spaced } from '../domain/bots'
import { runs } from '../domain/runs'
import { useStore } from '../store'
import { Avatar } from '../ui/bits'
import { RunView, isLookup } from '../ui/blocks'

/** 以 Bot 为中心：每一趟活，展开就是它调用的工具和查到的东西 */
export function TraceScreen() {
  const { s, route, go } = useStore()
  const [only, setOnly] = useState(false)
  const bot = route.id && isBot(route.id) ? route.id : null
  const all = runs(s)
  const list = all.filter((r) => (!bot || r.bot === bot) && (!only || r.calls.some(isLookup))).reverse()
  const calls = list.reduce((n, r) => n + (only ? r.calls.filter(isLookup) : r.calls).length, 0)
  let day = ''
  return (
    <div className="page">
      <div className="page-in">
        <div className="trace-f">
          <div className="chips" role="group" aria-label="看哪个 Bot">
            <button className={bot ? 'chip' : 'chip on'} aria-pressed={!bot} onClick={() => go('trace')}>全部</button>
            {BOT_IDS.map((b) => <button key={b} className={bot === b ? 'chip on' : 'chip'} aria-pressed={bot === b} onClick={() => go(`trace/${b}`)}><Avatar who={b} size="sm" />{BOTS[b].name}<i>{all.filter((r) => r.bot === b).length}</i></button>)}
          </div>
          <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />只看查了什么</label>
        </div>
        <p className="mut">{list.length} 趟活，{calls} 次工具调用，最新的在上面。点开每一步，能看到查到了什么、来自哪里。</p>
        {list.map((r, i) => {
          const d = r.at.split(' ')[0]
          const sep = d !== day
          day = d
          return <div key={r.id + only}>{sep && <h2 className="day-h">{d}</h2>}<RunView r={r} open={i === 0 || only} only={only ? isLookup : undefined} /></div>
        })}
        {list.length === 0 && <p className="mut">{bot ? `${spaced(BOTS[bot].name)}还没有干过活。` : '还没有记录。'}</p>}
      </div>
    </div>
  )
}
