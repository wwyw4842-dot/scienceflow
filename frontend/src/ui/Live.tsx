import { useEffect, useState } from 'react'
import { BOTS, spaced } from '../domain/bots'
import { partyName } from '../domain/feed'
import { groups, isOver, planAt, spread, stepsAt, ticksOf, type Step } from '../domain/live'
import type { Run } from '../domain/runs'
import type { BotId } from '../domain/types'
import { useStore, type Job } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

const SAY: Record<Step, string> = { wait: '还没轮到', run: '正在做', done: '做完了' }

/** 一趟活放到第 t 拍的样子：怎么想的、派给谁、谁先交活 */
function LiveRun({ r, t }: { r: Run; t: number }) {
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
            const rows = g.list.map(({ c, i }) => (
              <div key={i} className={`lv st-${steps[i]}`}>
                <span className="call-ic">{steps[i] === 'run' ? <span className="spin sm" /> : steps[i] === 'done' ? '✓' : i + 1}</span>
                <span className="call-t"><b>{c.tool}</b><span>{c.ask}</span></span>
                {c.sub && <span className="call-w">子 Agent {c.sub}{steps[i] === 'done' ? '，交活了' : ''}</span>}
                {c.help && <span className="call-w"><Avatar who={c.help} size="sm" />{BOTS[c.help].name}</span>}
                <span className="sr">{SAY[steps[i]]}</span>
              </div>
            ))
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
  const at = spread(job.runs, job.tick)
  const shown = job.runs.map((r, i) => ({ r, t: at[i] })).filter((x) => x.t >= 0 && (!only || x.r.bot === only))
  return (
    <div className="live-j">
      <div className="typing"><span className="spin sm" /><span role="status">{job.title}</span>{job.runs.length > 0 && <button className="link" onClick={skip}>不看过程，直接看结果</button>}</div>
      {shown.map((x) => <LiveRun key={x.r.id} r={x.r} t={x.t} />)}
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
  return <LiveRun r={r} t={Math.min(t, last)} />
}

/** 不在聊天页时，右下角告诉一声正在干活 */
export function LiveBar() {
  const { job, go, route } = useStore()
  if (!job || route.page === 'bot') return null
  const at = spread(job.runs, job.tick)
  const now = job.runs.findLast((_, i) => at[i] >= 0)
  return <div className="live-bar" role="status"><span className="spin sm" /><span>{now ? `${spaced(BOTS[now.bot].name)}正在做：${now.task}` : job.title}</span><button className="link" onClick={() => go('bot/main')}>看过程<Icon name="right" small /></button></div>
}
