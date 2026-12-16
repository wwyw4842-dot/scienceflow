import { useState } from 'react'
import { BOTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { current, subsOf, talkOf, type Sub } from '../domain/live'
import { isStopped } from '../domain/state'
import type { BotId } from '../domain/types'
import { useLive, useRuns, useStore } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'
import { CallRow } from './blocks'

export const subHref = (x: Pick<Sub, 'bot' | 'key'>) => `#/bot/${x.bot}/sub-${x.key}`

/** 这个 Bot 派过的子 Agent，新的在上面，正在派的也在里面。here：只要当前这趟活的，就是左边 Bot 下面显示的那些 */
export function useSubs(bot: BotId): { all: Sub[]; here: Sub[]; busy: boolean } {
  const { s } = useStore()
  const runs = useRuns()
  const live = useLive().filter((x) => x.r.bot === bot)
  const ids = new Set(live.map((x) => x.r.id))
  const list = [...runs.filter((r) => r.bot === bot && !ids.has(r.id)), ...live.map((x) => x.r)]
  const stop = (key: string) => isStopped(s, key)
  const pick = (rs: typeof list) => rs.map((r) => subsOf(r, live.find((x) => x.r.id === r.id)?.t, stop)).reverse().flat()
  return { all: pick(list), here: pick(current(list)), busy: live.length > 0 }
}

/** 子 Agent 的头像：组长的颜色，写着第几个 */
const SubAvatar = ({ x }: { x: Sub }) => <span className={`av sm bot sub-av a-${x.bot}`} aria-hidden="true">{x.n}</span>
const STATE: Record<Sub['state'], string> = { done: '交活了', run: '正在做', wait: '等着', stop: '停下了' }

/** 副聊天：组长和一个子 Agent 的对话。Bot 的主人能随时打断、插话引导，别人只能看 */
export function SubChat({ bot, id }: { bot: BotId; id: string }) {
  const { s, role, act, go } = useStore()
  const { all, here } = useSubs(bot)
  const [text, setText] = useState('')
  const x = all.find((k) => k.key === id)
  const lead = BOTS[bot].name
  const owner = BOTS[bot].owner
  if (!x) return <div className="chat"><div className="files-w"><p className="mut">这个副聊天不在了，可能是演示进度变了。</p><button className="btn sec" onClick={() => go(`bot/${bot}`)}>回主聊天</button></div></div>
  const old = !here.some((k) => k.key === id)
  const can = owner === role && x.state !== 'done'
  const say = () => { if (text.trim() && act({ type: 'subSay', as: role, key: id, text })) setText('') }
  return (
    <div className="chat">
      <div className="sub-h">
        <button className="btn sec" onClick={() => go(old ? `trace/${bot}` : `bot/${bot}`)}><Icon name="back" small />{old ? '过程追溯' : '主聊天'}</button>
        <span><b>{x.name}</b><em>子 Agent {x.n}，{x.run.at}，为了“{x.run.task}”</em></span>
        <span className={`q-s st-${x.state}`}>{STATE[x.state]}</span>
        {can && (x.state === 'stop'
          ? <button className="btn pri" onClick={() => act({ type: 'subGo', as: role, key: id })}>接着做</button>
          : <button className="btn sec stop" onClick={() => act({ type: 'subStop', as: role, key: id })}>打断</button>)}
      </div>
      <div className="log">
        <div className="log-in" aria-live="polite">
          {talkOf(x, s.steer[id]).map((l, i) => l.who === 'man'
            ? l.by === role ? <div key={i} className="mine"><div className="words">{l.text}</div></div>
              : <div key={i} className="said"><Avatar who={l.by!} size="sm" /><div className="said-b"><b className="nm">{MEMBERS[l.by!].name}</b><div className="words">{l.text}</div></div></div>
            : (
              <div key={i} className={l.who === 'sub' ? 'said by-sub' : 'said'}>
                {l.who === 'lead' ? <Avatar who={bot} size="sm" /> : <SubAvatar x={x} />}
                <div className="said-b"><b className="nm">{l.who === 'lead' ? `${lead}（组长）` : `子 Agent ${x.n}`}</b><div className="words">{l.text}</div>{l.call && <CallRow c={x.c} n={1} open />}</div>
              </div>
            ))}
        </div>
      </div>
      {can ? (
        <form className="composer" onSubmit={(e) => { e.preventDefault(); say() }}>
          <p className="mut sub-n">{x.state === 'stop' ? '停下了。说完怎么改，它就接着做。' : '不用先打断，也能直接插话。'}这里的话大家都看得到。演示版的结果是录好的，不会跟着变。</p>
          <div className="comp-row">
            <textarea rows={1} aria-label="引导它怎么做" placeholder="引导它怎么做，比如：只看 2015 年以后的文献" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); say() } }} />
            <button className="send" aria-label="发送" disabled={!text.trim()}><Icon name="send" /></button>
          </div>
        </form>
      ) : <div className="sub-f"><Icon name="lock" small />{old ? '这趟活已经过去了，只能看。' : owner !== role ? `${owner ? `只有${MEMBERS[owner].name}能打断和引导，` : ''}你可以看。` : `它已经交活了。还要改，在主聊天跟${spaced(lead)}说。`}</div>}
    </div>
  )
}
