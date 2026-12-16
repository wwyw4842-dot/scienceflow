import { useEffect, useRef, useState } from 'react'
import type { Ask, Option } from '../domain/asks'
import { BOTS, spaced } from '../domain/bots'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Avatar, Quote } from './bits'
import { OutputView } from './blocks'

/** 执行一个选项：需要回放的先显示进度，再落状态 */
export function useOption() {
  const { act, play, notify, role, setPanel } = useStore()
  return (o: Option, text = '', then?: () => void) => {
    if (o.open === 'data') return setPanel({ t: 'data' })
    if (o.needs && !text.trim()) return notify(o.needs)
    const list = o.run(text)
    const after = () => { if (o.done) notify(o.done); then?.() }
    if (o.job) play({ title: o.job, by: role }, 1100, list, after)
    else if (list.every((a) => act(a))) after()
  }
}

/** skip：气泡正文里已经出现过的引语，不再重复 */
/** small：从一行小事里点开的。数字键只管主线那一张卡片，免得一按答了两件 */
export function AskCard({ ask, inBubble, skip, small }: { ask: Ask; inBubble?: boolean; skip?: string; small?: boolean }) {
  const { job } = useStore()
  const run = useOption()
  const [note, setNote] = useState('')
  const [ready, setReady] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // 只有一个选项的卡片不显示编号，也就不响应数字键
  const keys = !inBubble && !small && ask.options.length > 1
  useEffect(() => { if (small) box.current?.focus() }, [small])
  // 刚出现的半秒内不接受点击，免得上一个按钮连点两下，误答了这一题
  useEffect(() => { const t = setTimeout(() => setReady(true), 400); return () => clearTimeout(t) }, [])
  useEffect(() => {
    if (!keys) return
    const on = (e: KeyboardEvent) => {
      const el = document.activeElement
      // 按住不放只算一次
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open], [role=menu]') || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      box.current?.querySelectorAll<HTMLButtonElement>('.ops .op')[Number(e.key) - 1]?.click()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [keys])
  const extra = ask.input && !ask.input.submit ? ask.input : null
  const warn = extra?.warn?.(note)
  const quotes = ask.quotes?.filter((x) => x.text !== skip) ?? []
  return (
    <div className={`ask${inBubble ? ' in' : ''}${ask.permit ? ' ok-card' : ''}`} ref={box} tabIndex={small ? -1 : undefined}>
      {ask.permit && <div className="permit-h"><span className="permit-t">要你批准</span><Avatar who={ask.permit.bot} size="sm" />{spaced(BOTS[ask.permit.bot].name)}想做一件事</div>}
      {!inBubble && <h2>{ask.q}</h2>}
      {ask.more && <p className="ask-more words">{ask.more}</p>}
      {quotes.map((x) => <Quote key={x.by + x.text} by={x.by} text={x.text} />)}
      {ask.sample && <blockquote className="quote sample"><span className="q-by">示例</span><p className="words">“{ask.sample}”</p></blockquote>}
      {ask.show && <OutputView out={ask.show} bare={inBubble} />}
      {ask.tip && <p className="tip"><Avatar who="check" size="sm" /><span><b>检查 Bot 建议：</b>{ask.tip}</span></p>}
      {ask.permit && (
        <dl className="permit">
          <div><dt>要做什么</dt><dd>{ask.permit.does}</dd></div>
          <div><dt>会影响什么</dt><dd>{ask.permit.affects}</dd></div>
          <div><dt>能不能撤回</dt><dd>{ask.permit.undo}</dd></div>
        </dl>
      )}
      {extra && (
        <div className="ask-note">
          <textarea rows={1} aria-label={extra.hint} placeholder={extra.hint} value={note} onChange={(e) => setNote(e.target.value)} />
          {extra.sample && !note && <button className="link" onClick={() => setNote(extra.sample!)}>填入示例批注</button>}
          {warn && <p className="warn-t">{warn}</p>}
        </div>
      )}
      <div className="ops">
        {ask.options.map((o, i) => <button key={o.label} className={o.rec ? 'op rec' : 'op'} disabled={!!job || !ready} onClick={() => run(o, note)}>{(keys || (inBubble && ask.options.length > 1)) && <i>{i + 1}</i>}{o.label}</button>)}
      </div>
    </div>
  )
}

/** 主线以外的小事：先收成一行，点了再展开 */
export function SmallAsk({ ask }: { ask: Ask }) {
  const [on, setOn] = useState(false)
  if (on) return <AskCard ask={ask} small />
  return <button className="small-ask" onClick={() => setOn(true)}><Avatar who={ask.from} size="sm" /><span>{ask.short ?? ask.q}</span><b>看一下</b><Icon name="down" small /></button>
}
