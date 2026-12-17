import { botOf, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { homeOf, ideaOf } from '../domain/ideas'
import { nodeStatus } from '../domain/state'
import type { Role } from '../domain/types'
import { useRuns, useStore } from '../store'
import { IdeaReplies } from '../ui/Ideas'
import { Avatar, Quote } from '../ui/bits'
import { RunView } from '../ui/blocks'
import { workerOf } from './MapScreen'

const RUNS: Record<string, (id: string) => boolean> = {
  lit: (id) => id === 'r-lit', baseline: (id) => id === 'r-base', robust: (id) => id === 'r-robust', utest: (id) => id === 'r-utest', interpret: (id) => /^r-([wc]|rule)-/.test(id),
}

/** 地图右侧：这一步是什么、谁负责、Bot 做了什么。只看，见 MAP_INTENT.md */
export function StepPanel() {
  const { s, role, route, go } = useStore()
  const n = s.nodes.find((x) => x.id === route.id) ?? s.nodes.find((x) => x.id === 'interpret')!
  const runs = useRuns()
  const st = nodeStatus(s, n, runs.find((r) => r.id === n.run))
  const idea = ideaOf(s, n.idea)
  const done = runs.filter((r) => RUNS[n.id]?.(r.id) || (n.run && r.id.split('/')[0] === n.run)).reverse()
  return (
    <aside className="insp" aria-label={n.title}>
      <h2>{n.title}</h2>
      <p className={st.tone === 'warn' ? 'warn-t' : 'mut'}>{st.label}，{st.desc}</p>
      {n.side && <p>{n.side}</p>}
      {s.messages.filter((m) => m.task && m.nodeId === n.id).map((m) => <Quote key={m.id} by={m.from as Role} text={m.text} meta={`${m.at} 派的任务`} />)}
      {idea && (
        <>
          <Quote by={idea.by} text={idea.text} meta={idea.at} />
          {idea.tried && <p className="mut">张老师 {idea.tried.at} 说试试看</p>}
          {idea.replies.length > 0 && <><h3>大家的回应</h3><IdeaReplies i={idea} /></>}
          {idea.by !== role && <button className="btn sec" onClick={() => go(`bot/${homeOf(role)}/ideas-${idea.id}`)}>去回一句</button>}
        </>
      )}
      {(!idea || idea.tried) && <div className="who-row"><Avatar who={n.owner} size="sm" />{n.owner === role ? '你' : MEMBERS[n.owner].name}负责<Avatar who={workerOf(n)} size="sm" />{spaced(botOf(workerOf(n)).name)}干活</div>}
      {done.length > 0 && <><h3>Bot 做过的事</h3>{done.map((r) => <RunView key={r.id} r={r} />)}</>}
      {n.id === 'interpret' && <button className="btn pri" onClick={() => go('bot/main')}>去和 Orchestrator 聊这一步</button>}
    </aside>
  )
}
