import { useState } from 'react'
import type { Ask, Option } from '../domain/asks'
import { useStore } from '../store'
import { Quote } from './bits'
import { OutputView } from './blocks'

/** 执行一个选项：需要回放的先显示进度，再落状态 */
export function useOption() {
  const { act, play, notify, role, setPanel } = useStore()
  return (o: Option, text = '', then?: () => void) => {
    if (o.open === 'data') return setPanel({ t: 'data' })
    const list = o.run(text)
    const after = () => { if (o.done) notify(o.done); then?.() }
    if (o.job) play({ title: o.job, by: role }, 1100, list, after)
    else if (list.every((a) => act(a))) after()
  }
}

export function AskCard({ ask, inBubble }: { ask: Ask; inBubble?: boolean }) {
  const { job } = useStore()
  const run = useOption()
  const [note, setNote] = useState('')
  const extra = ask.input && !ask.input.submit ? ask.input : null
  const warn = extra?.warn?.(note)
  return (
    <div className={inBubble ? 'ask in' : 'ask'}>
      {!inBubble && <><h2>{ask.q}</h2>{ask.more && <p className="ask-more">{ask.more}</p>}</>}
      {!inBubble && ask.quotes?.map((x) => <Quote key={x.by + x.text} by={x.by} text={x.text} />)}
      {ask.show && <OutputView out={ask.show} bare={inBubble} />}
      {extra && (
        <div className="ask-note">
          <textarea rows={1} aria-label={extra.hint} placeholder={extra.hint} value={note} onChange={(e) => setNote(e.target.value)} />
          {extra.sample && !note && <button className="link" onClick={() => setNote(extra.sample!)}>填入示例批注</button>}
          {warn && <p className="warn-t">{warn}</p>}
        </div>
      )}
      <div className="ops">
        {ask.options.map((o) => <button key={o.label} className={o.rec ? 'op rec' : 'op'} disabled={!!job} onClick={() => run(o, note)}>{o.label}</button>)}
      </div>
    </div>
  )
}
