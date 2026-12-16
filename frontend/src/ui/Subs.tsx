import { BOTS, spaced } from '../domain/bots'
import { spread, subsOf, talkOf, type Sub } from '../domain/live'
import { runsFor } from '../domain/runs'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'
import { CallRow } from './blocks'

export const subHref = (x: Pick<Sub, 'bot' | 'key'>) => `#/bot/${x.bot}/sub-${x.key}`

/** 这个 Bot 派过的子 Agent，新的在上面。正在派的也在里面 */
export function useSubs(bot: BotId): Sub[] {
  const { s, role, job } = useStore()
  const at = job ? spread(job.runs, job.tick) : []
  const live = (job?.runs ?? []).flatMap((r, i) => (r.bot === bot && at[i] >= 0 ? [subsOf(r, at[i])] : []))
  const done = runsFor(s, role).filter((r) => r.bot === bot).map((r) => subsOf(r))
  return [...done, ...live].reverse().flat()
}

/** 子 Agent 的头像：组长的颜色，写着第几个 */
const SubAvatar = ({ x }: { x: Sub }) => <span className={`av sm bot sub-av a-${x.bot}`} aria-hidden="true">{x.n}</span>

/** 副聊天：组长和一个子 Agent 的对话。只能看，有话跟组长说 */
export function SubChat({ bot, id }: { bot: BotId; id: string }) {
  const { go } = useStore()
  const x = useSubs(bot).find((k) => k.key === id)
  const lead = BOTS[bot].name
  if (!x) return <div className="chat"><div className="files-w"><p className="mut">这个副聊天不在了，可能是演示进度变了。</p><button className="btn sec" onClick={() => go(`bot/${bot}`)}>回主聊天</button></div></div>
  return (
    <div className="chat">
      <div className="sub-h">
        <button className="btn sec" onClick={() => go(`bot/${bot}`)}><Icon name="back" small />主聊天</button>
        <span><b>{x.name}</b><em>子 Agent {x.n}，{x.run.at}，为了“{x.run.task}”</em></span>
        <span className={`q-s st-${x.state}`}>{x.state === 'done' ? '交活了' : x.state === 'run' ? '正在做' : '等着'}</span>
      </div>
      <div className="log">
        <div className="log-in" aria-live="polite">
          {talkOf(x).map((l, i) => (
            <div key={i} className={l.who === 'sub' ? 'said by-sub' : 'said'}>
              {l.who === 'lead' ? <Avatar who={bot} size="sm" /> : <SubAvatar x={x} />}
              <div className="said-b"><b className="nm">{l.who === 'lead' ? `${lead}（组长）` : `子 Agent ${x.n}`}</b><div className="words">{l.text}</div>{l.call && <CallRow c={x.c} n={1} open />}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="sub-f"><Icon name="lock" small />这里只能看。子 Agent 只听组长的，有话在主聊天里跟{spaced(lead)}说。</div>
    </div>
  )
}
