import { useEffect, useState } from 'react'
import { BOTS, BOT_IDS, CATEGORIES, FLOWS, SKILLS, isBot, placeOf, skill, skillsOf, usedIn } from '../domain/bots'
import { REDLINES, STRENGTH_LABEL, SNIPPETS, usedLabel } from '../domain/copy'
import { DRAFT_NAME } from '../domain/runs'
import { blockedCount, snippetStats } from '../domain/state'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { BotFiles } from '../ui/BotFiles'
import { Avatar, Dialog } from '../ui/bits'

export function LibraryScreen() {
  const { route, go } = useStore()
  const byBot = route.id === 'bot'
  const pick = route.id === 'skill' && route.sub && SKILLS.some((k) => k.id === route.sub) ? route.sub : null
  const [open, setOpen] = useState<string | null>(pick)
  useEffect(() => setOpen(pick), [pick])
  return (
    <div className="page">
      <div className="page-in wide">
        <div className="seg view" role="group" aria-label="怎么看">
          <button className={byBot ? '' : 'on'} aria-pressed={!byBot} onClick={() => go('library')}>按类别</button>
          <button className={byBot ? 'on' : ''} aria-pressed={byBot} onClick={() => go('library/bot')}>按 Bot</button>
        </div>
        {byBot ? <ByBot id={route.sub && isBot(route.sub) ? route.sub : 'main'} onSkill={setOpen} /> : <ByCategory onSkill={setOpen} />}
      </div>
      {open && <SkillDialog id={open} onClose={() => { setOpen(null); if (pick) go('library') }} />}
    </div>
  )
}

/** 先选一条配方，再按类别看它用到的技能 */
function ByCategory({ onSkill }: { onSkill: (id: string) => void }) {
  const [flow, setFlow] = useState<string | null>(null)
  const f = FLOWS.find((x) => x.id === flow)
  return (
    <>
      <div className="chips" role="group" aria-label="选一条流程">
        <button className={flow ? 'chip' : 'chip on'} aria-pressed={!flow} onClick={() => setFlow(null)}>全部流程</button>
        {FLOWS.map((x) => <button key={x.id} className={flow === x.id ? 'chip on' : 'chip'} aria-pressed={flow === x.id} onClick={() => setFlow(x.id)}>{x.name}</button>)}
      </div>
      {f && (
        <ol className="flow" aria-label={`${f.name}的步骤`}>
          {f.steps.map((x, i) => <li key={x.name}><i>{i + 1}</i><b>{x.name}</b><span>{x.bot && <Avatar who={x.bot} size="sm" />}{x.bot && BOTS[x.bot].name}</span>{x.human && <em>{x.human}</em>}</li>)}
        </ol>
      )}
      {CATEGORIES.map((c) => {
        const list = SKILLS.filter((k) => k.cat === c.id && (!f || usedIn(k.id).some((u) => u.flow === f)))
        return list.length > 0 && (
          <section key={c.id} className="cat">
            <h2>{c.name}<span>{c.note}</span></h2>
            <div className="grid">
              {list.map((k) => {
                const at = usedIn(k.id).filter((u) => !f || u.flow === f)
                return (
                  <button key={k.id} className="sk" onClick={() => onSkill(k.id)}>
                    <b>{k.name}</b><span>{k.desc}</span>
                    <span className="sk-f">{[...new Set(at.map((u) => u.step.bot!))].map((b) => <Avatar key={b} who={b} size="sm" />)}{f ? `第 ${at.map((u) => u.n).join('、')} 步` : at.length > 3 ? `${new Set(at.map((u) => u.flow)).size} 条流程都用到` : placeOf(k.id)}</span>
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
    </>
  )
}

function ByBot({ id, onSkill }: { id: BotId; onSkill: (id: string) => void }) {
  const { go } = useStore()
  return (
    <div className="bybot">
      <div className="bb-l" role="group" aria-label="选一个 Bot">
        {BOT_IDS.map((b) => (
          <button key={b} className={b === id ? 'bot-row on' : 'bot-row'} aria-pressed={b === id} onClick={() => go(`library/bot/${b}`)}>
            <Avatar who={b} /><span className="bot-b"><b>{BOTS[b].name}</b><span>{skillsOf(b).length} 个技能</span></span>
          </button>
        ))}
      </div>
      <div className="bb-r"><BotFiles key={id} id={id} onSkill={onSkill} /></div>
    </div>
  )
}

function SkillDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { s, go } = useStore()
  const k = skill(id)
  const st = k.snippet && snippetStats(s, k.snippet)
  const users = [...new Set(usedIn(id).map((u) => u.step.bot!))]
  const log = k.snippet ? s.drafts.map((d) => ({ d, x: d.decisions.find((y) => y.snippet === k.snippet)! })) : []
  return (
    <Dialog title={k.name} onClose={onClose}>
      <p>{k.desc}</p>
      <h3>用在哪里</h3>
      <ul className="plain">{usedIn(id).map((u) => <li key={u.flow.id + u.n}>{u.flow.name}，第 {u.n} 步「{u.step.name}」，{BOTS[u.step.bot!].name}</li>)}</ul>
      {k.snippet && st && (
        <>
          <h3>什么时候用</h3>
          <p>探索想法时默认{STRENGTH_LABEL[SNIPPETS[k.snippet].explore]}，写正文时默认{STRENGTH_LABEL[SNIPPETS[k.snippet].verify]}。{st.overridden > 0 && `因为和原话冲突，让位过 ${st.overridden} 次。`}{st.rejudged > 0 && `复核的人要求用回来 ${st.rejudged} 次。`}</p>
        </>
      )}
      {log.length > 0 && <><h3>这篇里用了没有</h3><ul className="plain">{log.map(({ d, x }) => <li key={d.id}>{DRAFT_NAME[d.id]}：{usedLabel(x)}。{x.by === 'human' ? `乙要求的，“${x.reason}”` : x.reason}</li>)}</ul></>}
      {k.redline && <p>{blockedCount(s, k.redline, REDLINES[k.redline].seed) > 0 ? `这周拦下过 ${blockedCount(s, k.redline, REDLINES[k.redline].seed)} 次。` : '这周还没拦下过。'}</p>}
      <div className="dialog-a"><button className="btn sec" onClick={() => { onClose(); go(users.length > 1 ? 'trace' : `trace/${users[0]}`) }}>看 Bot 怎么用它</button></div>
    </Dialog>
  )
}
