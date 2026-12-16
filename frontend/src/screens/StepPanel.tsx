import { BOTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { homeOf, ideaOf } from '../domain/ideas'
import { runsFor } from '../domain/runs'
import { nodeStatus } from '../domain/state'
import type { Role } from '../domain/types'
import { useStore } from '../store'
import { IdeaReplies } from '../ui/Ideas'
import { Avatar, Quote } from '../ui/bits'
import { RunView } from '../ui/blocks'
import { botOf } from './MapScreen'

const ABOUT: Record<string, string> = {
  lit: '梳理已有研究，说明这篇论文补的是哪块空白。',
  baseline: '控制企业和年份，看数字经济和绿色创新的基本关系。',
  robust: '换变量、换样本、换方法，看结论是否稳定。',
  utest: '检验有没有倒 U 型关系，给出拐点和它的区间。',
  interpret: '把统计结果写成论文里的一段话。',
}
const RUNS: Record<string, (id: string) => boolean> = {
  lit: (id) => id === 'r-lit', baseline: (id) => id === 'r-base', robust: (id) => id === 'r-robust', utest: (id) => id === 'r-utest', interpret: (id) => /^r-([wc]|rule)-/.test(id),
}

/** 地图右侧：这一步是什么、谁负责、Bot 做了什么。只看，见 MAP_INTENT.md */
export function StepPanel() {
  const { s, role, route, go } = useStore()
  const n = s.nodes.find((x) => x.id === route.id) ?? s.nodes.find((x) => x.id === 'interpret')!
  const st = nodeStatus(s, n)
  const idea = ideaOf(s, n.idea)
  const done = runsFor(s, role).filter((r) => RUNS[n.id]?.(r.id)).reverse()
  return (
    <aside className="insp" aria-label={n.title}>
      <h2>{n.title}</h2>
      <p className={st.tone === 'warn' ? 'warn-t' : 'mut'}>{st.label}，{st.desc}</p>
      {!n.task && !idea && <p>{ABOUT[n.id] ?? n.side}</p>}
      {s.messages.filter((m) => m.task && m.nodeId === n.id).map((m) => <Quote key={m.id} by={m.from as Role} text={m.text} meta={`${m.at} 派的任务`} />)}
      {idea && (
        <>
          <Quote by={idea.by} text={idea.text} meta={idea.at} />
          <p className="mut">{idea.tried ? `${MEMBERS[idea.by].name}的想法，张老师 ${idea.tried.at} 说试试看，变成了正式的一步。` : '还是想法，不查红线，也不用证据。'}</p>
          {idea.replies.length > 0 && <><h3>大家的回应</h3><IdeaReplies i={idea} /></>}
          {idea.by !== role && <button className="btn sec" onClick={() => go(`bot/${homeOf(role)}/ideas-${idea.id}`)}>去回一句</button>}
        </>
      )}
      {(!idea || idea.tried) && <div className="who-row"><Avatar who={n.owner} size="sm" />{n.owner === role ? '你' : MEMBERS[n.owner].name}负责<Avatar who={botOf(n)} size="sm" />{spaced(BOTS[botOf(n)].name)}干活</div>}
      {done.length > 0 && <><h3>Bot 做过的事</h3>{done.map((r) => <RunView key={r.id} r={r} full />)}</>}
      {n.id === 'interpret' && <button className="btn pri" onClick={() => go('bot/main')}>去和总管聊这一步</button>}
    </aside>
  )
}
