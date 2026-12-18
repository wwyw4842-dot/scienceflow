import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { botOf, spaced } from '../domain/bots'
import { plainText } from '../domain/checks'
import { handsOf, isOver, planAt, talkOf, ticksOf, type Hand } from '../domain/live'
import { nowOf, textOf, type Part, type Version } from '../domain/paper'
import { maySteer, type Call, type FeedItem, type Run } from '../domain/runs'
import { isStopped } from '../domain/state'
import { MEMBERS } from '../domain/copy'
import type { BotId, Draft } from '../domain/types'
import { useLive, useRuns, useStore, type Job } from '../store'
import { Icon } from './Icon'
import { Labs } from './Labs'
import { Fold, useNew } from './motion'
import { showPaper } from './Preview'
import { Avatar, Words } from './bits'

/* ---------- 写好的稿子，在聊天里只留一行，点了右边就翻过去 ---------- */

const Chip = ({ p, v }: { p: Part; v: Version }) => {
  const { look } = useStore()
  return <button className="doc" onClick={() => { showPaper(); look(p.name, v === nowOf(p) ? undefined : v.id) }}><Icon name="file" small /><b>{p.name}</b><span>{v.name}</span><Icon name="right" small /></button>
}
export function DocChips({ run, drafts = [] }: { run?: string; drafts?: Draft['id'][] }) {
  const { paper } = useStore()
  const hit = paper.flatMap((p) => { const v = p.versions.filter((x) => (run && x.run === run) || (x.draft && drafts.includes(x.draft))); return (run ? v.slice(-1) : v).map((x) => ({ p, v: x })) })
  return hit.length ? <div className="docs">{hit.map(({ p, v }) => <Chip key={p.name + v.id} p={p} v={v} />)}</div> : null
}

/* ---------- 一趟活 ---------- */

/** 人看的话：正文已经在右边了，这里不再贴一遍 */
function speech(text: string, parts: Part[]): string {
  const same = (t: string) => t.replace(/\s/g, '')
  const body = new Set(parts.flatMap((p) => p.versions.flatMap((v) => [...v.paras.map((x) => same(plainText(x.segs))), same(textOf(v))])))
  return text.split(/\n\s*\n/).filter((t) => !/^\s*-{3,}\s*$/.test(t) && !body.has(same(t))).join('\n\n').trim() || '写好了。'
}

function Mark({ s }: { s: Hand['state'] }) {
  return s === 'run' ? <span className="spin sm" /> : <i key={s} className={`mk ${s}`}>{s === 'done' ? <Icon name="check" /> : { bad: '!', stop: '‖', wait: '' }[s]}</i>
}
const STATE: Record<Hand['state'], string> = { run: '正在做', done: '做完了', bad: '没做成', stop: '停下了', wait: '等着' }

/** 一个人一行：谁、正在干什么、干完打勾。点开看组长怎么交代、交回了什么，能插话、能停 */
function HandRow({ h, r, can, i }: { h: Hand; r: Run; can: boolean; i: number }) {
  const { s, steer, role } = useStore()
  const [on, setOn] = useState(false)
  const own = r.calls.filter((c) => !c.sub)
  const open = h.lead ? own.length > 0 : true
  const talks = h.sub && talkOf(h.sub, r.began ? undefined : s.steer[h.key])
  const may = can && !!h.sub && (h.state === 'run' || h.state === 'stop')
  const name = { lead: '组长', sub: h.name }
  return (
    <li className={`hand ${h.state}`} style={{ '--i': i } as CSSProperties}>
      <button className="hand-h" aria-expanded={open ? on : undefined} disabled={!open} onClick={() => setOn(!on)}>
        {h.lead || h.bot !== r.bot ? <Avatar who={h.bot} size="sm" /> : <Avatar who={r.bot} size="sm" mark={[...h.name][0]} />}
        <b>{h.name}</b><span className="hand-n">{h.now}</span><Mark s={h.state} /><span className="sr">{STATE[h.state]}</span>
      </button>
      <Fold open={on}>
        <div className="hand-x">
          {h.lead && own.map((c, i) => <p key={i}><b>{c.tool}</b>{c.got || c.ask}</p>)}
          {talks?.map((l, i) => (
            <div key={i} className={l.who}><b>{l.who === 'man' ? (l.by === role ? '你' : MEMBERS[l.by!].name) : name[l.who]}</b>
              <div className="words">{l.text}{l.steps?.map((c, k) => <span key={k} className="hand-s">{c.tool}{c.ask && `：${c.ask}`}{c.got && `，${c.got}`}</span>)}</div>
            </div>
          ))}
          {may && <Say name={h.name} onSay={(t) => steer(h.key, 'say', t)}><button type="button" className="btn sec" onClick={() => steer(h.key, h.state === 'stop' ? 'go' : 'stop')}>{h.state === 'stop' ? '接着做' : '停下'}</button></Say>}
        </div>
      </Fold>
    </li>
  )
}

/** 边做边插一句 */
function Say({ name, onSay, children }: { name?: string; onSay: (t: string) => void; children?: React.ReactNode }) {
  const [text, setText] = useState('')
  const hint = name ? `跟${name}说一句` : '插一句，照着改'
  return (
    <form className="say-f" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSay(text); setText('') } }}>
      <input aria-label={name ? `跟${name}说一句` : '插一句'} placeholder={hint} value={text} onChange={(e) => setText(e.target.value)} />
      {children}
    </form>
  )
}

const Took = ({ since }: { since: number }) => {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  return <span className="took">{Math.max(1, Math.round((now - since) / 1000))} 秒</span>
}

/* ---------- Codex 风格思考流与可逐条展开的工具步骤 ---------- */

function formatMs(ms?: number): string {
  if (ms === undefined) return ''
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
}

function ThoughtLines({ text, active }: { text: string; active?: boolean }) {
  const blocks = text.trim().split(/\n{2,}/).filter(Boolean)
  return (
    <>
      {blocks.map((block, i) => {
        const parts = block.split(/(\*\*[^*]+\*\*)/g)
        const isLast = i === blocks.length - 1
        return (
          <p key={i}>
            {parts.map((p, k) => (p.startsWith('**') && p.endsWith('**') ? <strong key={k}>{p.slice(2, -2)}</strong> : p))}
            {active && isLast && <span className="cx-caret" aria-hidden="true" />}
          </p>
        )
      })}
    </>
  )
}

function ThoughtBlock({ text, active }: { text: string; active?: boolean }) {
  const clean = text.trim()
  const long = clean.length > 260 || clean.split('\n').length > 4
  const [expanded, setExpanded] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [active, clean])
  if (!clean) return null
  return (
    <div className={`cx-thought${active ? ' active' : ''}`}>
      <div className="cx-thought-h">
        <span className="cx-dot" aria-hidden="true" />
        <span className={active ? 'shimmer' : undefined}>{active ? '正在思考' : '思考过程'}</span>
        {!active && long && (
          <button type="button" className="cx-mini" onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起' : '展开全部'}
          </button>
        )}
      </div>
      <div ref={box} className={`cx-thought-b${active ? ' live' : long && !expanded ? ' clamp' : ''}`}>
        <ThoughtLines text={clean} active={active} />
      </div>
    </div>
  )
}

function StepRow({ c }: { c: Call }) {
  const [open, setOpen] = useState(false)
  const running = !!c.wait
  const preview = running ? c.ask : (c.got || c.ask)
  const verb = running ? `正在${c.tool}` : c.bad ? `${c.tool} 失败` : `已用 ${c.tool}`
  const hasBody = !!(c.ask || c.got || c.from?.length || c.warn || c.mcp)
  return (
    <div className={`cx-step${running ? ' run' : c.bad ? ' bad' : ' done'}`}>
      <button type="button" className="cx-step-h" aria-expanded={hasBody ? open : undefined} disabled={!hasBody} onClick={() => hasBody && setOpen(!open)}>
        <span className="cx-ic" aria-hidden="true">
          {running ? <span className="spin xs" /> : c.bad ? <i className="cx-x">!</i> : <Icon name="check" small />}
        </span>
        <span className={`cx-verb${running ? ' shimmer' : ''}`}>{verb}</span>
        {preview && <span className="cx-prev">{preview}</span>}
        {!running && c.ms !== undefined && <span className="cx-ms">{formatMs(c.ms)}</span>}
        {hasBody && <span className={`cx-ch${open ? ' open' : ''}`}><Icon name="right" small /></span>}
      </button>
      {hasBody && (
        <Fold open={open}>
          <div className="cx-detail">
            {c.ask && (
              <div className="cx-kv">
                <span className="cx-k">输入</span>
                <pre className="cx-v">{c.ask}</pre>
              </div>
            )}
            {c.got && (
              <div className="cx-kv">
                <span className="cx-k">结果</span>
                <div className="cx-v">{c.got}</div>
              </div>
            )}
            {c.warn && <div className="cx-warn">{c.warn}</div>}
            <div className="cx-foot">
              <span>{[c.from?.join(' · '), c.mcp && !c.from?.length ? `MCP: ${c.mcp}` : '', formatMs(c.ms)].filter(Boolean).join(' · ') || '工具调用'}</span>
              <span className={`cx-st ${running ? 'run' : c.bad ? 'bad' : 'ok'}`}>{running ? '（运行中）' : c.bad ? '（失败）' : '（成功）'}</span>
            </div>
          </div>
        </Fold>
      )}
    </div>
  )
}

function CollabBlock({ item, r, all, live }: { item: Extract<FeedItem, { kind: 'dispatch' }>; r: Run; all: Run[]; live?: boolean }) {
  const [open, setOpen] = useState(true)
  const childRun = item.child ? all.find((x) => x.id === item.child) : undefined
  const subFeed = (r.feed ?? []).filter((x) => x.sub === item.sub)
  const subCall = r.calls.find((c) => c.sub === item.sub)
  const handin = (r.feed ?? []).findLast((x) => x.kind === 'handin' && x.sub === item.sub) as Extract<FeedItem, { kind: 'handin' }> | undefined
  const targetBot = item.bot ? botOf(item.bot) : null
  const active = live && (!!subCall?.wait || childRun?.status === 'run')
  const ok = handin ? handin.ok : !subCall?.bad
  const nestedCount = (childRun?.feed?.length ?? 0) + subFeed.length
  return (
    <div className={`cx-collab${active ? ' run' : ''}`}>
      <button type="button" className="cx-collab-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="cx-arrow" aria-hidden="true">→</span>
        {targetBot ? <Avatar who={item.bot!} size="sm" /> : <Avatar who={r.bot} size="sm" mark={[...item.name][0]} />}
        <span className="cx-collab-t">
          <b>{targetBot ? `发给 ${targetBot.name}` : `派子任务 · ${item.name}`}</b>
          <span className="cx-collab-ask">{item.ask}</span>
        </span>
        <span className={`cx-pill ${active ? 'run' : ok ? 'ok' : 'bad'}`}>
          {active ? '运行中' : handin ? (ok ? '已交回' : '未完成') : '已派发'}
        </span>
        <span className={`cx-ch${open ? ' open' : ''}`}><Icon name="right" small /></span>
      </button>
      <Fold open={open}>
        <div className="cx-collab-b">
          {childRun ? (
            <Timeline r={childRun} all={all} live={childRun.status === 'run'} nested />
          ) : nestedCount > 0 ? (
            <div className="cx-nested">
              {subFeed.map((f, idx) => (
                f.kind === 'thought' ? <ThoughtBlock key={f.id} text={f.text} active={active && idx === subFeed.length - 1} />
                  : f.kind === 'talk' ? <p key={f.id} className="cx-talk">{f.text}</p>
                    : f.kind === 'tool' ? <StepRow key={f.id} c={f.call} /> : null
              ))}
            </div>
          ) : active ? (
            <div className="cx-wait"><span className="spin xs" /><span className="shimmer">正在执行……</span></div>
          ) : null}
          {handin && (
            <div className={`cx-reply${handin.ok ? '' : ' bad'}`}>
              <span className="cx-arrow" aria-hidden="true">←</span>
              <b>{targetBot ? `${targetBot.name} 回复` : `${item.name} 交回`}</b>
              <span>{handin.text}</span>
            </div>
          )}
        </div>
      </Fold>
    </div>
  )
}

function Timeline({ r, all, live, nested, finalSay }: { r: Run; all: Run[]; live?: boolean; nested?: boolean; finalSay?: string }) {
  const items = (r.feed ?? []).filter((x) => !x.sub || x.kind === 'dispatch')
  const visible = items.filter((x) => !(x.kind === 'talk' && !live && finalSay && x.text.trim() === finalSay.trim()))
  const lastIdx = visible.length - 1
  if (!visible.length && !live) return null
  return (
    <div className={`cx-stream${nested ? ' nested' : ''}`}>
      {visible.map((item, idx) => {
        if (item.kind === 'thought') return <ThoughtBlock key={item.id} text={item.text} active={live && idx === lastIdx} />
        if (item.kind === 'talk') return <p key={item.id} className="cx-talk">{item.text}</p>
        if (item.kind === 'tool') return <StepRow key={item.id} c={item.call} />
        if (item.kind === 'dispatch') return <CollabBlock key={item.id} item={item} r={r} all={all} live={live} />
        return null
      })}
      {live && !visible.some((x) => x.kind === 'thought' || x.kind === 'tool' || x.kind === 'dispatch') && (
        <div className="cx-wait"><span className="spin xs" /><span className="shimmer">正在思考……</span></div>
      )}
    </div>
  )
}

/** 一趟活：真跑采用 Codex 风格实时思考与逐条可展开工具流；做完自动收成正文上方一行摘要。t：录好的放到第几拍；host：现在是谁的聊天页；still：只是重放 */
export function Work({ r, t, host, still }: { r: Run; t?: number; host?: BotId; still?: boolean }) {
  const { s, role, steer, paper, skip, playing } = useStore()
  const all = useRuns()
  const [on, setOn] = useState(false)
  const over = t === undefined ? r.status !== 'run' : isOver(r, t)
  const hands = handsOf(r, t, (k) => isStopped(s, k), (id) => all.find((x) => x.id === id))
  const subs = hands.filter((h) => !h.lead)
  const crew = hands.length > 1
  const tape = playing === r.id
  const can = !still && !over && maySteer(r, role) && !tape
  // 整趟也能停、能插话。录好的那条线只能管到一个一个的子 Agent
  const whole = can && !!r.began
  const lead = hands.at(-1)!
  const held = lead.state === 'stop'
  // 交给别的 Bot 跑的，也摆出来
  const labs = [r, ...all.filter((x) => x.id.startsWith(`${r.id}/`))].flatMap((x) => x.labs ?? [])
  const say = over ? (r.began ? speech(r.line, paper) : r.line) : ''
  const planNote = !over ? (r.talks?.at(-1) ?? (t === undefined || planAt(r, t) ? r.why : '')) : ''
  const runningLab = labs.findLast((x) => x.wait)
  const doneSubs = subs.filter((h) => h.state === 'done').length
  const activeSub = subs.find((h) => h.state === 'run' || h.state === 'stop')
  const oneLinePlan = planNote.replace(/\s+/g, ' ').trim()
  const liveBrief = held
    ? '已暂停，点开可插话或接着做'
    : runningLab
      ? `正在跑代码：${runningLab.title}`
      : crew
        ? `${activeSub ? `${activeSub.name}：${activeSub.now}` : lead.now}（${doneSubs}/${subs.length}）`
        : lead.now !== '正在做' && lead.now !== '正在想' && lead.now !== '正在思考'
          ? lead.now
          : oneLinePlan || lead.now
  const root = r.id.split('/')[0]
  const stop = whole && <button type="button" className="btn sec" onClick={() => steer(`${r.id}-0`, held ? 'go' : 'stop')}>{held ? '接着做' : '停下'}</button>
  const list = <ul className="hands" aria-label="谁在干什么">{hands.map((h, i) => <HandRow key={h.key} h={h} r={r} can={can} i={i} />)}</ul>
  const born = useNew()
  const isReal = !!r.began
  const toolCount = r.calls.filter((c) => !c.sub).length
  const thoughtCount = (r.feed ?? []).filter((x) => x.kind === 'thought').length
  const hasFeed = (r.feed?.length ?? 0) > 0
  const hasDetail = crew || r.calls.length > 0 || (r.talks?.length ?? 0) > 0 || hasFeed || whole || tape
  const stepNote = crew
    ? `${subs.length} 个子任务${toolCount ? ` · ${toolCount} 步` : ''}`
    : toolCount
      ? `已执行 ${toolCount} 步`
      : thoughtCount
        ? '已思考'
        : ''
  const note = [isReal && over && r.cost ? `已处理，用时 ${r.cost}` : '', stepNote, !isReal && over && r.cost ? r.cost : ''].filter(Boolean).join(' · ')
  return (
    <div className={`work ${over ? r.status : 'live'}${born}`}>
      <Avatar who={r.bot} size="sm" />
      <div className="work-b">
        {host !== r.bot && <b className="nm">{botOf(r.bot).name}</b>}
        {over ? (
          isReal ? (
            <>
              {(hasFeed || crew || r.calls.length > 0) && (
                <div className="cx-done-bar">
                  <button type="button" className="fold cx-summary" aria-expanded={on} onClick={() => setOn(!on)}>
                    <span>{note || '查看过程'}</span>
                    <Icon name="down" small />
                  </button>
                  {r.recorded && <em className="eg">录好的</em>}
                </div>
              )}
              <Fold open={on && hasDetail}>
                <div className="cx-panel">
                  {hasFeed && <Timeline r={r} all={all} finalSay={say} />}
                  {(crew || (!hasFeed && r.calls.length > 0)) && <div className="team-c">{list}</div>}
                </div>
              </Fold>
              {labs.length > 0 && <Labs list={labs} />}
              {say && <div className="work-t"><Words text={say} />{!(hasFeed || crew || r.calls.length > 0) && r.recorded && <em className="eg">录好的</em>}</div>}
            </>
          ) : (
            <>
              <div className="work-t">
                {!labs.length && say && <Words text={say} />}
                {r.recorded && <em className="eg">录好的</em>}
                {(crew || r.calls.length > 0) && (
                  <button type="button" className="fold" aria-expanded={on} onClick={() => setOn(!on)}>{note || '怎么做的'}<Icon name="down" small /></button>
                )}
              </div>
              {labs.length > 0 && <Labs list={labs} />}
              {labs.length > 0 && <Words text={r.line} />}
              <Fold open={on && hasDetail}>
                <div className="team-c">
                  {(crew || r.calls.length > 0) && list}
                </div>
              </Fold>
            </>
          )
        ) : (
          <>
            <div className="live-row">
              <button type="button" className="live-tog" aria-expanded={hasDetail ? on : undefined} onClick={() => hasDetail && setOn(!on)}>
                {held ? <Mark s="stop" /> : <span className="spin sm" />}
                <span className={`live-txt${!held && isReal ? ' shimmer' : ''}`} role="status">{liveBrief}</span>
                {r.recorded && <em className="eg">录好的</em>}
                {r.began && <Took since={r.began} />}
                {hasDetail && <span className="fold-ic"><Icon name="down" small /></span>}
              </button>
              {tape && <button type="button" className="link" onClick={skip}>跳过</button>}
              {whole && <button type="button" className="link" onClick={() => steer(`${r.id}-0`, held ? 'go' : 'stop')}>{held ? '接着做' : '停下'}</button>}
            </div>
            {isReal && !held && <Timeline r={r} all={all} live />}
            {labs.length > 0 && (on || isReal) && <Labs list={labs} />}
            <Fold open={on && hasDetail}>
              <div className="team-c">
                {!isReal && oneLinePlan && oneLinePlan !== liveBrief && <p className="team-p">{oneLinePlan}</p>}
                {(crew || (!isReal && r.calls.length > 0)) && list}
                {(whole || tape) && <div className="team-f">{whole ? <Say onSay={(x) => steer(`${r.id}-0`, 'say', x)}><Took since={r.began!} />{stop}</Say> : <><Took since={r.began!} /><button type="button" className="link" onClick={skip}>直接看结果</button></>}</div>}
              </div>
            </Fold>
          </>
        )}
        {r.notes?.filter((k) => k.kind === 'say').map((k, i) => <p key={i} className="lv-n words"><b>{MEMBERS[k.by]?.name}：</b>{k.text}{k.warn && <span className="warn-t">（{k.warn}）</span>}</p>)}
        {over && (r.began ? <DocChips run={root} /> : r.out?.t === 'draft' && <DocChips drafts={[r.out.id]} />)}
        {over && !!r.lacks?.length && <p className="warn-t">{r.lacks.join('；')}</p>}
      </div>
    </div>
  )
}

/** 录好的那条线正在放：一趟接一趟。only：只看这个 Bot 的 */
export function LiveJob({ job, only }: { job: Job; only?: BotId }) {
  const { skip } = useStore()
  const shown = useLive().filter((x) => !only || x.r.bot === only)
  const active = shown.findLast((x) => !isOver(x.r, x.t))
  return (
    <div className="live-j">
      {shown.map((x) => <Work key={x.r.id} r={x.r} t={x.t} host={only ?? 'main'} />)}
      {!active && <div className="typing"><span className="spin sm" /><span role="status">{job.title}</span>{job.ids.length > 0 && <button className="link" onClick={skip}>直接看结果</button>}</div>}
      {active && job.ids.length > 0 && <div className="live-skip"><button className="link" onClick={skip}>直接看结果</button></div>}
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
  return <div ref={box} tabIndex={-1} className="re"><Work r={r} t={Math.min(t, last)} still /></div>
}

/** 不在聊天页时，右上角告诉一声正在干活 */
export function LiveBar() {
  const { job, go, route } = useStore()
  const shown = useLive().at(-1)?.r
  const real = useRuns().findLast((r) => r.began && r.status === 'run' && !r.id.includes('/'))
  const now = shown ?? real
  // 聊天页里左边写着谁在忙，过程也看得到，别的页面才提示
  if ((!job && !now) || route.page === 'bot') return null
  return <div className="live-bar" role="status"><span className="spin sm" /><span>{now ? `${spaced(botOf(now.bot).name)}正在做：${now.task}` : job!.title}</span><button className="link" onClick={() => go(real && now === real ? `bot/${real.bot}${real.thread ? `/c-${real.thread}` : ''}` : 'bot/main')}>看过程<Icon name="right" small /></button></div>
}
