import { useEffect, useRef, useState } from 'react'
import { BOTS, spaced } from '../domain/bots'
import { partyName } from '../domain/feed'
import { groups, isOver, planAt, stepsAt, ticksOf, type Step } from '../domain/live'
import type { Run } from '../domain/runs'
import type { BotId } from '../domain/types'
import { isStopped } from '../domain/state'
import { useLive, useStore, type Job } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

const SAY: Record<Step, string> = { wait: '还没轮到', run: '正在做', done: '做完了' }

/** 一趟活放到第 t 拍的样子：怎么想的、派给谁、谁先交活 */
function LiveRun({ r, t, real }: { r: Run; t: number; real?: boolean }) {
  const { s, role, act, go } = useStore()
  const own = real && BOTS[r.bot].owner === role
  const over = isOver(r, t)
  const steps = stepsAt(r, t)
  const plan = planAt(r, t)
  return (
    <div className={`run live ${over ? r.status : ''}`}>
      <div className="run-h"><Avatar who={r.bot} size="sm" /><span className="run-t">{over ? r.line : r.task}</span>{over ? <span className="run-m">{r.status === 'warn' ? '!' : '✓'}</span> : <span className="spin sm" />}</div>
      {!over && (
        <div className="run-x">
          <div className="run-by">{partyName(r.by)}让它做的</div>
          <p className="plan"><b>怎么安排：</b>{plan ?? '正在判断，自己做还是派子 Agent……'}</p>
          {plan && groups(r.calls).map((g) => {
            const rows = g.list.map(({ c, i }) => {
              const key = `${r.id}-${c.sub}`
              const stop = !!c.sub && steps[i] === 'run' && !!real && isStopped(s, key)
              return (
              <div key={i} className={`lv st-${stop ? 'stop' : steps[i]}`}>
                <span className="call-ic">{stop ? '‖' : steps[i] === 'run' ? <span className="spin sm" /> : steps[i] === 'done' ? '✓' : i + 1}</span>
                <span className="call-t"><b>{c.tool}</b><span>{c.ask}</span></span>
                {c.sub && <span className="call-w">子 Agent {c.sub}{steps[i] === 'done' ? '，交活了' : stop ? '，停下了' : ''}</span>}
                {own && c.sub && steps[i] === 'run' && (stop ? <button className="link" onClick={() => go(`bot/${r.bot}/sub-${key}`)}>说怎么改</button> : <button className="link" onClick={() => act({ type: 'subStop', as: role, key })}>打断</button>)}
                {c.help && <span className="call-w"><Avatar who={c.help} size="sm" />{BOTS[c.help].name}</span>}
                <span className="sr">{stop ? '停下了' : SAY[steps[i]]}</span>
              </div>
              )
            })
            return g.crew ? <div key={g.list[0].i} className="crew">{rows}</div> : rows
          })}
        </div>
      )}
    </div>
  )
}

/** 正在干活：一趟接一趟放出来。only：只看这个 Bot 的 */
export function LiveJob({ job, only }: { job: Job; only?: BotId }) {
  const { skip } = useStore()
  const shown = useLive().filter((x) => !only || x.r.bot === only)
  return (
    <div className="live-j">
      <div className="typing"><span className="spin sm" /><span role="status">{shown.length ? `${spaced(BOTS[shown.at(-1)!.r.bot].name)}正在做（播放录好的示例）` : job.title}</span>{job.ids.length > 0 && <button className="link" onClick={skip}>不看过程，直接看结果</button>}</div>
      {shown.map((x) => <LiveRun key={x.r.id} r={x.r} t={x.t} real />)}
    </div>
  )
}

/** 做完以后重放一遍 */
export function Replay({ r, onEnd }: { r: Run; onEnd: () => void }) {
  const [t, setT] = useState(0)
  const last = ticksOf(r) - 1
  useEffect(() => {
    if (t > last) return onEnd()
    const id = setTimeout(() => setT(t + 1), t === last ? 700 : 420)
    return () => clearTimeout(id)
  }, [t, last, onEnd])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  return <div ref={box} tabIndex={-1} className="re"><LiveRun r={r} t={Math.min(t, last)} /></div>
}

/** 不在聊天页时，右下角告诉一声正在干活 */
export function LiveBar() {
  const { job, go, route } = useStore()
  const now = useLive().at(-1)?.r
  // 聊天页里本来就看得到过程，别的页面才提示
  // 副聊天里也不放，免得盖住“打断”；那里和左边都写着它的状态
  const chat = route.page === 'bot' && ((!route.sub && ((route.id ?? 'main') === 'main' || route.id === now?.bot)) || !!route.sub?.startsWith('sub-'))
  if (!job || chat) return null
  return <div className="live-bar" role="status"><span className="spin sm" /><span>{now ? `${spaced(BOTS[now.bot].name)}正在做：${now.task}` : job.title}</span><button className="link" onClick={() => go('bot/main')}>看过程<Icon name="right" small /></button></div>
}
