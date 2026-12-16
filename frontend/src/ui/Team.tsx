import { botOf, BOT_IDS, spaced } from '../domain/bots'
import { partyName } from '../domain/feed'
import { isOver } from '../domain/live'
import { KIND, RULES, SLOT, letters, queueOf, type Slot } from '../domain/team'
import type { BotId } from '../domain/types'
import { useLive, useRuns, useStore } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

/** 小组协作：每个小组手上的活怎么排，小组之间说了什么 */
export function Team({ id }: { id: BotId }) {
  const { s } = useStore()
  const live = useLive()
  const runs = useRuns()
  const main = id === 'main'
  const bots = main ? BOT_IDS.filter((b) => b !== 'main') : [id]
  const list = letters(s, runs).filter((l) => main || l.from === id || l.to === id)
  return (
    <div className="files team">
      <h2>手上的活</h2>
      <div className={main ? 'q-grid' : ''}>
        {bots.map((b) => {
          // 正在放过程、状态里还没有的那趟，排在最前
          const now = live.findLast((x) => x.r.bot === b && !isOver(x.r, x.t))?.r
          const had = [...runs.filter((r) => r.bot === b && r.began && r.status === 'run').map((r): Slot => ({ what: r.task, from: r.by, state: 'doing', note: `${partyName(r.by)}派的` })), ...queueOf(s, b)]
          const q: Slot[] = now && !had.some((x) => x.what === now.task) ? [{ what: now.task, from: now.by, state: 'doing', note: '刚开始做' }, ...had] : had
          return (
            <section key={b} className="q" aria-label={`${spaced(botOf(b).name)}手上的活`}>
              {main && <h3><Avatar who={b} size="sm" />{botOf(b).name}</h3>}
              {q.length === 0 && <p className="mut">空着</p>}
              <ol>{q.map((x, i) => <li key={i} className={x.state}><i>{i + 1}</i><span><b>{x.what}</b><em>{x.note}</em></span><span className="q-s">{SLOT[x.state]}</span></li>)}</ol>
            </section>
          )
        })}
      </div>
      <details className="rules"><summary>排队的规矩<Icon name="down" small /></summary><ol>{RULES.map((x) => <li key={x}>{x}</li>)}</ol></details>
      <h2>小组之间的消息</h2>
      {list.length === 0 && <p className="mut">还没有。</p>}
      <ul className="letters">
        {list.map((l) => (
          <li key={l.id}>
            <div className="l-h"><Avatar who={l.from} size="sm" />{partyName(l.from)}<span aria-label="发给">→</span><Avatar who={l.to} size="sm" />{partyName(l.to)}<span className={`tag k-${l.kind}`}>{KIND[l.kind]}</span><time>{l.at}</time></div>
            <p className="words">{l.text}</p>
            {l.reply && <p className="l-r words"><b>{botOf(l.to).name}：</b>{l.reply}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}
