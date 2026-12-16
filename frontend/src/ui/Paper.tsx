import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { botOf, isBot, spaced } from '../domain/bots'
import { plainText } from '../domain/checks'
import { PROJECT } from '../domain/copy'
import { nameOf } from '../domain/chats'
import { RESULT, asideOf, isFinal, nowOf, writing, type Para, type Part, type Version } from '../domain/paper'
import { handsOf } from '../domain/live'
import type { Party, Seg } from '../domain/types'
import { clock, useLive, useRuns, useStore } from '../store'
import { Glide, calm } from './motion'
import { Icon } from './Icon'
import { Avatar, Paragraph } from './bits'

/** 最前面的几个字还没干透，越新越淡 */
const WET = 12
/** 新写的一段，字一个个出来。没出来的字先占着位置，版面不跳 */
function Ink({ segs, live }: { segs: Seg[]; live: boolean }) {
  const text = segs.length === 1 && typeof segs[0] === 'string' ? segs[0] : null
  const [n, setN] = useState(live && text && !calm() ? 0 : Infinity)
  const go = text !== null && n < text.length
  useEffect(() => {
    if (!go) return
    const id = setTimeout(() => setN(n + 2), 24)
    return () => clearTimeout(id)
  }, [go, n])
  if (!go) return <Paragraph segs={segs} />
  return <p className="paper">{text!.slice(0, Math.max(0, n - WET))}{[...text!.slice(Math.max(0, n - WET), n)].map((c, i, all) => <span key={n - all.length + i} style={{ opacity: 1 - ((i + 1) / (all.length + 1)) * .85 }}>{c}</span>)}<i className="caret" /><span className="unborn">{text!.slice(n)}</span></p>
}

/** 一段。点开就能改，停下来自动存 */
function Block({ x, n, v, part, fresh, aim, read }: { x: Para; n: number; v: Version; part: string; fresh: boolean; aim?: Party; read: boolean }) {
  const { s, role, act, events } = useStore()
  const [text, setText] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const had = plainText(x.segs)
  const last = useRef(had)
  const save = (t: string) => {
    if (t === last.current) return
    last.current = t
    act({ type: 'pen', as: role, part, slot: x.id, text: t, at: clock(), after: events.at(-1)?.seq ?? 0, ...(x.only && { only: x.only }) }, true)
  }
  useEffect(() => {
    if (text === null) return
    const id = setTimeout(() => save(text), 700)
    return () => clearTimeout(id)
  })
  useLayoutEffect(() => {
    const el = box.current
    if (el) { el.style.height = '0'; el.style.height = `${el.scrollHeight}px` }
  }, [text])
  const open = () => { if (read || getSelection()?.toString()) return; last.current = had; setText(had) }
  const shut = () => { if (text !== null) save(text); setText(null) }
  const note = asideOf(s, v, x)
  // 换了一段话：旧的化开，新的写上来
  const [gone, setGone] = useState<string | null>(null)
  const prior = useRef({ op: x.op, text: had })
  useEffect(() => {
    const old = prior.current
    prior.current = { op: x.op, text: had }
    if (old.op === x.op || !fresh || !isBot(x.by) || calm()) return
    setGone(old.text)
  }, [x.op, had, fresh, x.by])
  return (
    <div className={`para${fresh ? ' fresh' : ''}${aim ? ' aim' : ''}${x.lacks ? ' lacks' : ''}${text !== null ? ' open' : ''}`} data-op={x.op}>
      <i className="para-n" aria-hidden="true">{n}</i>
      {gone !== null && <p className="paper para-old" aria-hidden="true" onAnimationEnd={() => setGone(null)}>{gone}</p>}
      {text !== null
        ? <textarea ref={box} className="paper" aria-label={`改第 ${n} 段`} autoFocus value={text} onChange={(e) => setText(e.target.value)} onBlur={shut} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() } }} />
        : <div role={read ? undefined : 'button'} tabIndex={read ? undefined : 0} aria-label={read ? undefined : `第 ${n} 段，点开改`} onClick={(e) => !(e.target as Element).closest('.num') && open()} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); open() } }}><Ink key={x.op} segs={x.segs} live={fresh && isBot(x.by)} /></div>}
      {aim && <p className="para-a" role="status"><span className="spin sm" />{spaced(botOf(aim as never).name)}正在改</p>}
      {note && !aim && <p className="para-w">{note}</p>}
    </div>
  )
}

/** 旧的几稿：翻回去看 */
function Versions({ p, v }: { p: Part; v: Version }) {
  const { s, role, look } = useStore()
  const box = useRef<HTMLDetailsElement>(null)
  const close = () => { if (box.current) box.current.open = false }
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node) || (e as KeyboardEvent).key === 'Escape') close() }
    addEventListener('pointerdown', out)
    addEventListener('keydown', out)
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', out) }
  }, [])
  const by = (x: Version) => `${isBot(x.by) ? spaced(botOf(x.by).name).trim() : nameOf(x.by, role)}${x.pen ? '改过' : ''}`
  const now = nowOf(p)
  return (
    <details className="vers" ref={box}>
      <summary aria-label={`${v.name}，看别的几稿`}>{v.name}{v.pen && <em>改过</em>}{isFinal(s, v) && <em className="ok">定稿</em>}<Icon name="down" small /></summary>
      <ol aria-label="旧的几稿">
        {p.versions.map((x) => (
          <li key={x.id}><button aria-current={x === v} onClick={() => { look(p.name, x === now ? undefined : x.id); close() }}>
            <Avatar who={x.by} size="sm" /><span><b>{x.name}{isFinal(s, x) && <em className="ok">定稿</em>}{x === now && <em>现在用的</em>}</b><span>{by(x)}，{x.at}</span></span>
          </button></li>
        )).reverse()}
      </ol>
    </details>
  )
}

/** 刚来的、刚改的段落亮一下。打开时已经在的、补齐的旧事件、自己改的，都不算 */
function useFresh() {
  const { s, role, paper } = useStore()
  const seen = useRef<{ key: string; at: Map<string, number> }>({ key: '', at: new Map() })
  const key = `${role}/${s.epoch}`
  const first = seen.current.key !== key
  if (first) seen.current = { key, at: new Map() }
  const { at } = seen.current
  const now = Date.now()
  for (const p of paper) for (const v of p.versions) for (const x of v.paras)
    if (!at.has(x.op)) at.set(x.op, x.by !== role && (x.t ? now - x.t < 8000 : !first) ? now : 0)
  return (x: Para) => now - (at.get(x.op) ?? 0) < 6000
}

/** 右边的稿子。全课题一份，分几个小节 */
export function Paper() {
  const { role, paper, view, look, notify, act, events } = useStore()
  const runs = useRuns()
  const demo = useLive().at(-1)?.r
  const body = useRef<HTMLDivElement>(null)
  // 正在写的是哪里
  const busy = runs.findLast((r) => r.began && r.status === 'run' && !r.id.includes('/'))
  const pen = busy && !busy.labs ? writing(busy, handsOf(busy).some((h) => !h.lead && h.state === 'run')) : demo?.bot === 'write' ? { by: demo.bot, part: RESULT, n: undefined } : null
  const p = paper.find((x) => x.name === view.part) ?? paper.at(-1)
  // 新的一节还没写出第一段，先把标题摆上
  const name = pen && !pen.n && pen.part && !paper.some((x) => x.name === pen.part) ? pen.part : p?.name
  const part = p?.name === name ? p : undefined
  const v = part && (part.versions.find((x) => x.id === view.ver) ?? nowOf(part))
  const old = !!v && v !== nowOf(part!)
  const fresh = useFresh()
  const hot = v && !old ? v.paras.findLast((x) => fresh(x))?.op : undefined
  useEffect(() => { if (hot) body.current?.querySelector(`[data-op="${hot}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }) }, [hot])
  const copy = () => navigator.clipboard.writeText(paper.map((x) => `${x.name}\n\n${nowOf(x).paras.map((y) => plainText(y.segs)).join('\n\n')}`).join('\n\n\n')).then(() => notify('已复制'), () => notify('浏览器不让复制，请手动选中'))
  const back = () => { if (v && act({ type: 'back', as: role, part: part!.name, to: v.id, at: clock(), after: events.at(-1)?.seq ?? 0, ...(v.only && { only: v.only }) })) { look(part!.name); notify(`用回${v.name}了`) } }
  return (
    <section className="paper-w" aria-label="稿子">
      <div className="desk-h">
        <div className="secs" role="group" aria-label="小节">
          <Glide sel="button.on" />
          {paper.length === 0 && !name && <b>稿子</b>}
          {paper.map((x) => <button key={x.name} className={x.name === name ? 'on' : ''} aria-pressed={x.name === name} onClick={() => look(x.name)}>{x.name}</button>)}
          {name && !part && <button className="on" aria-pressed="true">{name}</button>}
        </div>
        {v && <Versions p={part!} v={v} />}
        {paper.length > 0 && <button className="btn sec" onClick={copy}>复制全文</button>}
      </div>
      {old && <div className="old-b" role="status"><span>你在看{v.name}</span><button className="link" onClick={back}>用回这一稿</button><button className="link" onClick={() => look(part!.name)}>回到最新</button></div>}
      <div className="desk-b" ref={body}>
        <article className={name ? 'sheet' : 'sheet none'} aria-live="polite">
          {name ? <h2>{name}</h2> : <h2 className="cover">{PROJECT.name}</h2>}
          {v?.paras.map((x, i) => <Block key={`${old ? v.id : ''}${x.id}`} x={x} n={i + 1} v={v} part={part!.name} fresh={!old && fresh(x)} aim={!old && pen?.n === i + 1 ? pen.by : undefined} read={old} />)}
          {pen && !pen.n && !old && (!pen.part || pen.part === name) && name && <div className="ghost" role="status"><p><span className="spin sm" />{spaced(botOf(pen.by).name)}正在写</p><i /><i /><i /></div>}
        </article>
      </div>
    </section>
  )
}
