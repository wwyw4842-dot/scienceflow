import { useEffect, useState } from 'react'
import { BOTS, BOT_IDS, CATEGORIES, FLOWS, SKILLS, isBot, placeOf, skill, skillsOf, spaced, usedIn, type Skill } from '../domain/bots'
import { REDLINES, STRENGTH_LABEL, SNIPPETS, usedLabel } from '../domain/copy'
import { MCPS, botsOfMcp, botsOfSkill, callsOf, mcp, mcpsOfBot, mcpsOfSkill, search, skillsOfMcp, type Mcp } from '../domain/mcp'
import { DRAFT_NAME } from '../domain/runs'
import { blockedCount, snippetStats } from '../domain/state'
import type { BotId } from '../domain/types'
import { useStore } from '../store'
import { BotFiles, type Open } from '../ui/BotFiles'
import { Icon } from '../ui/Icon'
import { Avatar, Dialog } from '../ui/bits'

/** 三种看法，同一份东西：技能、Bot、MCP 互相连着，点到哪里都能跳到相关的 */
export function LibraryScreen() {
  const { route, go } = useStore()
  const tab = route.id === 'bot' || route.id === 'mcp' ? route.id : 'skill'
  const linked: Open | null = route.id === 'skill' && SKILLS.some((k) => k.id === route.sub) ? { t: 'skill', id: route.sub! } : route.id === 'mcp' && mcp(route.sub ?? '') ? { t: 'mcp', id: route.sub! } : null
  const key = linked && linked.t + linked.id
  const [open, setOpen] = useState<Open | null>(linked)
  const [q, setQ] = useState('')
  // 只在地址变了时跟着换，自己点开的不受影响
  useEffect(() => setOpen(linked), [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { setOpen(null); if (linked) go(linked.t === 'mcp' ? 'library/mcp' : 'library') }
  const toBot = (b: BotId) => { setOpen(null); setQ(''); go(`library/bot/${b}`) }
  const links = { onOpen: setOpen, onBot: toBot }
  return (
    <div className="page">
      <div className="page-in wide">
        <div className="lib-top">
          <div className="seg view" role="group" aria-label="怎么看">
            <button className={tab === 'skill' ? 'on' : ''} aria-pressed={tab === 'skill'} onClick={() => { setQ(''); go('library') }}>按技能</button>
            <button className={tab === 'bot' ? 'on' : ''} aria-pressed={tab === 'bot'} onClick={() => { setQ(''); go('library/bot') }}>按 Bot</button>
            <button className={tab === 'mcp' ? 'on' : ''} aria-pressed={tab === 'mcp'} onClick={() => { setQ(''); go('library/mcp') }}>按 MCP</button>
          </div>
          <label className="find"><Icon name="search" small /><input type="search" aria-label="搜技能、Bot 和 MCP" placeholder="搜技能、Bot 和 MCP，比如：拐点" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        </div>
        {q.trim() ? <Found q={q} {...links} />
          : tab === 'bot' ? <ByBot id={route.sub && isBot(route.sub) ? route.sub : 'main'} onOpen={setOpen} />
            : tab === 'mcp' ? <ByMcp {...links} />
              : <BySkill {...links} />}
      </div>
      {open?.t === 'skill' && <SkillDialog key={open.id} id={open.id} onClose={close} {...links} />}
      {open?.t === 'mcp' && <McpDialog key={open.id} m={mcp(open.id)!} onClose={close} {...links} />}
    </div>
  )
}

interface Links { onOpen: (o: Open) => void; onBot: (b: BotId) => void }
const BotChip = ({ b, onBot, tiny }: { b: BotId; onBot: Links['onBot']; tiny?: boolean }) => <button type="button" className={tiny ? 'lk av-only' : 'lk'} title={BOTS[b].name} aria-label={`看${spaced(BOTS[b].name)}的档案`} onClick={() => onBot(b)}><Avatar who={b} size="sm" />{!tiny && BOTS[b].name}</button>
const McpChip = ({ m, onOpen }: { m: Mcp; onOpen: Links['onOpen'] }) => <button type="button" className="lk mcp" onClick={() => onOpen({ t: 'mcp', id: m.id })}><Icon name="plug" small />{m.name}</button>
const SkillChip = ({ k, onOpen }: { k: Skill; onOpen: Links['onOpen'] }) => <button type="button" className="lk" onClick={() => onOpen({ t: 'skill', id: k.id })}>{k.name}</button>

function SkillCard({ k, place, onOpen, onBot }: { k: Skill; place: string } & Links) {
  const ms = mcpsOfSkill(k)
  return (
    <div className="sk">
      <button type="button" className="sk-m" onClick={() => onOpen({ t: 'skill', id: k.id })}><b>{k.name}</b><span>{k.desc}</span><em>{place}</em></button>
      <div className="lks">{botsOfSkill(k.id).map((b) => <BotChip key={b} b={b} onBot={onBot} tiny />)}{ms.map((m) => <McpChip key={m.id} m={m} onOpen={onOpen} />)}{ms.length === 0 && <span className="mut">不用 MCP</span>}</div>
    </div>
  )
}
function McpCard({ m, onOpen, onBot }: { m: Mcp } & Links) {
  const ks = skillsOfMcp(m)
  return (
    <div className="sk">
      <button type="button" className="sk-m" onClick={() => onOpen({ t: 'mcp', id: m.id })}><b><Icon name="plug" small />{m.name}<i className="on-t">已挂载</i></b><span>{m.desc}</span><em>{m.tools.length} 个工具，{ks.length} 个技能在用</em></button>
      <div className="lks">{botsOfMcp(m).map((b) => <BotChip key={b} b={b} onBot={onBot} tiny />)}{ks.slice(0, 3).map((k) => <SkillChip key={k.id} k={k} onOpen={onOpen} />)}{ks.length > 3 && <button type="button" className="lk" onClick={() => onOpen({ t: 'mcp', id: m.id })}>还有 {ks.length - 3} 个</button>}</div>
    </div>
  )
}
const placeText = (k: Skill) => (usedIn(k.id).length > 3 ? `${new Set(usedIn(k.id).map((u) => u.flow)).size} 条流程都用到` : placeOf(k.id))

/** 搜索：对上的放前面，再列出和它们有关的 */
function Found({ q, ...links }: { q: string } & Links) {
  const r = search(q)
  if (r.none) return <p className="mut pad">没有找到“{q.trim()}”。换个词试试，比如“检验”“数字”“消息”。</p>
  const cards = (title: string, list: React.ReactNode[]) => list.length > 0 && <section className="cat"><h2>{title}<span>{list.length} 个</span></h2><div className="grid">{list}</div></section>
  return (
    <div className="found" role="region" aria-label="搜索结果">
      {cards('技能', r.skills.map((k) => <SkillCard key={k.id} k={k} place={placeText(k)} {...links} />))}
      {cards('MCP', r.mcps.map((m) => <McpCard key={m.id} m={m} {...links} />))}
      {r.bots.length > 0 && <section className="cat"><h2>Bot<span>{r.bots.length} 个</span></h2><div className="lks">{r.bots.map((b) => <BotChip key={b} b={b} onBot={links.onBot} />)}</div></section>}
      {r.nearMcps.length > 0 && <section className="cat"><h2>相关的 MCP<span>上面的技能用到它们</span></h2><div className="lks">{r.nearMcps.map((m) => <McpChip key={m.id} m={m} onOpen={links.onOpen} />)}</div></section>}
      {r.nearSkills.length > 0 && <section className="cat"><h2>相关的技能<span>用到了上面的 MCP</span></h2><div className="lks">{r.nearSkills.map((k) => <SkillChip key={k.id} k={k} onOpen={links.onOpen} />)}</div></section>}
    </div>
  )
}

/** 先选一条配方，再按类别看它用到的技能 */
function BySkill(links: Links) {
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
            <div className="grid">{list.map((k) => <SkillCard key={k.id} k={k} place={f ? `第 ${usedIn(k.id).filter((u) => u.flow === f).map((u) => u.n).join('、')} 步` : placeText(k)} {...links} />)}</div>
          </section>
        )
      })}
    </>
  )
}

function ByMcp(links: Links) {
  return (
    <>
      <p className="lib-n">技能写的是<b>怎么做</b>，MCP 是做的时候<b>用到的工具和数据</b>。现在挂了 {MCPS.length} 个。<span>演示版里调用都是录好的，没有连外面的服务。</span></p>
      <div className="grid">{MCPS.map((m) => <McpCard key={m.id} m={m} {...links} />)}</div>
    </>
  )
}

function ByBot({ id, onOpen }: { id: BotId; onOpen: Links['onOpen'] }) {
  const { go } = useStore()
  return (
    <div className="bybot">
      <div className="bb-l" role="group" aria-label="选一个 Bot">
        {BOT_IDS.map((b) => (
          <button key={b} className={b === id ? 'bot-row on' : 'bot-row'} aria-pressed={b === id} onClick={() => go(`library/bot/${b}`)}>
            <Avatar who={b} /><span className="bot-b"><b>{BOTS[b].name}</b><span>{skillsOf(b).length} 个技能，{mcpsOfBot(b).length} 个 MCP</span></span>
          </button>
        ))}
      </div>
      <div className="bb-r"><BotFiles key={id} id={id} onOpen={onOpen} /></div>
    </div>
  )
}

function McpDialog({ m, onClose, onOpen, onBot }: { m: Mcp; onClose: () => void } & Links) {
  const { s, go } = useStore()
  const n = callsOf(s, m)
  return (
    <Dialog title={`${m.name} MCP`} onClose={onClose}>
      <p>{m.desc}</p>
      <h3>有哪些工具</h3>
      <ul className="tools">{m.tools.map((t) => <li key={t.code}><b>{t.name}</b><code>{t.code}</code><span>{t.writes ? '会写入' : '只读'}{t.ask && `，用之前要${t.ask}批准`}</span></li>)}</ul>
      <h3>哪些技能在用</h3>
      <div className="lks">{skillsOfMcp(m).map((k) => <SkillChip key={k.id} k={k} onOpen={onOpen} />)}</div>
      <h3>哪些 Bot 在用</h3>
      <div className="lks">{botsOfMcp(m).map((b) => <BotChip key={b} b={b} onBot={onBot} />)}</div>
      <div className="dialog-a split"><span className="mut">{n ? `到现在用过 ${n} 次` : '还没有用过'}</span>{n > 0 && <button className="btn sec" onClick={() => { onClose(); go(`trace/mcp/${m.id}`) }}>看每次用了什么</button>}</div>
    </Dialog>
  )
}

function SkillDialog({ id, onClose, onOpen, onBot }: { id: string; onClose: () => void } & Links) {
  const { s, go } = useStore()
  const k = skill(id)
  const st = k.snippet && snippetStats(s, k.snippet)
  const users = botsOfSkill(id)
  const ms = mcpsOfSkill(k)
  const log = k.snippet ? s.drafts.map((d) => ({ d, x: d.decisions.find((y) => y.snippet === k.snippet)! })) : []
  return (
    <Dialog title={k.name} onClose={onClose}>
      <p>{k.desc}</p>
      <h3>用到的 MCP</h3>
      {ms.length ? <div className="lks">{ms.map((m) => <McpChip key={m.id} m={m} onOpen={onOpen} />)}</div> : <p className="mut">不用 MCP，Bot 自己就能做。</p>}
      <h3>哪些 Bot 会</h3>
      <div className="lks">{users.map((b) => <BotChip key={b} b={b} onBot={onBot} />)}</div>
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
