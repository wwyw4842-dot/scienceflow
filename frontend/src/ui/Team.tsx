import { BOTS, BOT_IDS, spaced } from '../domain/bots'
import { partyName } from '../domain/feed'
import { KIND, RULES, SLOT, letters, queueOf } from '../domain/team'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

/** 小组协作：每个小组手上的活怎么排，小组之间说了什么 */
export function Team({ id }: { id: BotId }) {
  const { s, role } = useStore()
  const main = id === 'main'
  const bots = main ? BOT_IDS.filter((b) => b !== 'main') : [id]
  const list = letters(s, role).filter((l) => main || l.from === id || l.to === id)
  return (
    <div className="files team">
      <h2>手上的活</h2>
      <div className={main ? 'q-grid' : ''}>
        {bots.map((b) => {
          const q = queueOf(s, b)
          return (
            <section key={b} className="q" aria-label={`${spaced(BOTS[b].name)}手上的活`}>
              {main && <h3><Avatar who={b} size="sm" />{BOTS[b].name}</h3>}
              {q.length === 0 && <p className="mut">空着，随时能接活。</p>}
              <ol>{q.map((x, i) => <li key={x.what} className={x.state}><i>{i + 1}</i><span><b>{x.what}</b><em>{x.note}</em></span><span className="q-s">{SLOT[x.state]}</span></li>)}</ol>
            </section>
          )
        })}
      </div>
      <details className="rules"><summary>排队的规矩<Icon name="down" small /></summary><ol>{RULES.map((x) => <li key={x}>{x}</li>)}</ol></details>
      <h2>小组之间的消息</h2>
      {list.length === 0 && <p className="mut">还没有。需要的时候它们才会互相发。</p>}
      <ul className="letters">
        {list.map((l) => (
          <li key={l.id}>
            <div className="l-h"><Avatar who={l.from} size="sm" />{partyName(l.from)}<span aria-label="发给">→</span><Avatar who={l.to} size="sm" />{partyName(l.to)}<span className={`tag k-${l.kind}`}>{KIND[l.kind]}</span><time>{l.at}</time></div>
            <p className="words">{l.text}</p>
            {l.reply && <p className="l-r words"><b>{BOTS[l.to].name}：</b>{l.reply}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}
