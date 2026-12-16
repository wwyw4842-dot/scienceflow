import { useEffect, useRef, useState } from 'react'
import { BOTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { partyName } from '../domain/feed'
import { groups, isOver, planAt, stepsAt, ticksOf, type Step } from '../domain/live'
import { maySteer, type Run } from '../domain/runs'
import type { BotId } from '../domain/types'
import { halted, isStopped } from '../domain/state'
import { useLive, useRuns, useStore, type Job } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

const SAY: Record<Step, string> = { wait: '还没轮到', run: '正在做', done: '做完了' }

/** 一趟正在做的活：怎么想的、派给谁、谁先交活。steps：每一步到哪了；live：现在真的在做，能打断，不是重放 */
function Doing({ r, steps, plan, over, live }: { r: Run; steps: Step[]; plan: string | null; over?: boolean; live?: boolean }) {
  const { s, role, steer, go } = useStore()
  const own = live && maySteer(r, role)
  // 整趟也能打断、插话。录好的那条线只能管到子 Agent
  const lead = own && !!r.began
  const held = halted(r.notes)
  return (
    <div className={`run live ${over ? r.status : ''}`}>
      <div className="run-h"><Avatar who={r.bot} size="sm" /><span className="run-t">{over ? r.line : r.task}</span>{over ? <span className="run-m">{r.status === 'warn' ? '!' : '✓'}</span> : <>{lead && <button className="link" onClick={() => steer(`${r.id}-0`, held ? 'go' : 'stop')}>{held ? '接着做' : '打断'}</button>}{held ? <span className="run-m">停下了</span> : <span className="spin sm" />}</>}</div>
      {!over && (
        <div className="run-x">
          <div className="run-by">{partyName(r.by)}让它做的{r.only && '，只有你看得到'}</div>
          <p className="plan"><b>怎么安排：</b>{plan ?? '正在判断，自己做还是派子 Agent……'}</p>
          {groups(plan || r.began ? r.calls : []).map((g) => {
            const rows = g.list.map(({ c, i }) => {
              const key = `${r.id}-${c.sub}`
              const stop = !!c.sub && steps[i] === 'run' && !!live && (isStopped(s, key) || halted(c.notes))
              return (
              <div key={i} className={`lv st-${stop ? 'stop' : steps[i]}`}>
                <span className="call-ic">{stop ? '‖' : steps[i] === 'run' ? <span className="spin sm" /> : steps[i] === 'done' ? '✓' : i + 1}</span>
                <span className="call-t"><b>{c.tool}</b><span>{c.ask}</span>{!!c.steps?.length && <ul className="lv-s">{c.steps.map((x, k) => <li key={k} className={x.wait ? 'on' : ''}>{x.tool}{x.ask && `：${x.ask}`}{!x.wait && `，${x.got}`}</li>)}</ul>}</span>
                {c.sub && <span className="call-w">子 Agent {c.sub}{steps[i] === 'done' ? '，交活了' : stop ? '，停下了' : ''}</span>}
                {own && c.sub && steps[i] === 'run' && (stop ? <button className="link" onClick={() => go(`bot/${r.bot}/sub-${key}`)}>说怎么改</button> : <button className="link" onClick={() => steer(key, 'stop')}>打断</button>)}
                {c.help && <span className="call-w"><Avatar who={c.help} size="sm" />{BOTS[c.help].name}</span>}
                <span className="sr">{stop ? '停下了' : SAY[steps[i]]}</span>
              </div>
              )
            })
            return g.crew ? <div key={g.list[0].i} className="crew">{rows}</div> : rows
          })}
          {r.notes?.filter((k) => k.kind === 'say').map((k, i) => <p key={i} className="lv-n words"><b>{MEMBERS[k.by]?.name}：</b>{k.text}{k.warn && <span className="warn-t">（{k.warn}）</span>}</p>)}
          {lead && !r.id.includes('/') && <Say onSay={(t) => steer(`${r.id}-0`, 'say', t)} />}
        </div>
      )}
    </div>
  )
}

/** 边做边插一句 */
function Say({ onSay }: { onSay: (t: string) => void }) {
  const [text, setText] = useState('')
  return (
    <form className="memo-f" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSay(text); setText('') } }}>
      <input aria-label="插一句" placeholder="插一句，它照着改" value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn sec">发送</button>
    </form>
  )
}

/** 录好的一趟活，放到第 t 拍的样子 */
const LiveRun = ({ r, t, live }: { r: Run; t: number; live?: boolean }) => <Doing r={r} steps={stepsAt(r, t)} plan={planAt(r, t)} over={isOver(r, t)} live={live} />
/** 真在跑的一趟，直接摊开 */
export const RealRun = ({ r }: { r: Run }) => <Doing r={r} steps={r.calls.map((c) => (c.wait ? 'run' : 'done'))} plan={r.why || null} live />

/** 正在干活：一趟接一趟放出来。only：只看这个 Bot 的 */
export function LiveJob({ job, only }: { job: Job; only?: BotId }) {
  const { skip } = useStore()
  const shown = useLive().filter((x) => !only || x.r.bot === only)
  return (
    <div className="live-j">
      <div className="typing"><span className="spin sm" /><span role="status">{shown.length ? `${spaced(BOTS[shown.at(-1)!.r.bot].name)}正在做（播放录好的示例）` : job.title}</span>{job.ids.length > 0 && <button className="link" onClick={skip}>不看过程，直接看结果</button>}</div>
      {shown.map((x) => <LiveRun key={x.r.id} r={x.r} t={x.t} live />)}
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
  const shown = useLive().at(-1)?.r
  const real = useRuns().findLast((r) => r.began && r.status === 'run')
  const now = shown ?? real
  // 聊天页里本来就看得到过程，别的页面才提示
  // 副聊天里也不放，免得盖住“打断”；那里和左边都写着它的状态
  const here = route.id ?? 'main'
  const chat = route.page === 'bot' && ((!route.sub && (here === 'main' ? !now?.only || now.chat === 'main' : here === now?.bot || here === now?.chat)) || !!route.sub?.startsWith('sub-'))
  if ((!job && !now) || chat) return null
  return <div className="live-bar" role="status"><span className="spin sm" /><span>{now ? `${spaced(BOTS[now.bot].name)}正在做：${now.task}` : job!.title}</span><button className="link" onClick={() => go(`bot/${now?.only ? (now.chat ?? now.bot) : 'main'}`)}>看过程<Icon name="right" small /></button></div>
}
