import { useEffect, useRef, type ReactNode } from 'react'
import { passedCount } from '../domain/checks'
import { CELLS, MEMBERS, SNIPPETS, STRENGTHS, STRENGTH_LABEL } from '../domain/copy'
import { humanCell } from '../domain/state'
import { num } from '../domain/stats'
import type { Decision, Draft, NumRef, Role, Seg, Strength } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'

export function Avatar({ who, size, review }: { who: Role | 'bot'; size?: 'sm'; review?: boolean }) {
  const cls = `av ${who} ${size ?? ''} ${review ? 'rev' : ''}`
  if (who === 'bot') return <span className={cls} aria-hidden="true"><Icon name="spark" small /></span>
  return <span className={cls} aria-hidden="true">{MEMBERS[who].mark}</span>
}

export const you = (r: Role, me: Role) => (r === me ? '你' : MEMBERS[r].name)

/** 原话逐字显示：不截断、不改写，也不补标点 */
export function Quote({ by, text, meta }: { by: Role; text: string; meta?: string }) {
  return (
    <div className="quote">
      <Avatar who={by} size="sm" />
      <div>
        <p className="words">“{text}”</p>
        {meta && <div className="tm">{meta}</div>}
      </div>
    </div>
  )
}

export function Num({ r }: { r: NumRef }) {
  const { showSource, source } = useStore()
  return (
    <button
      className="num"
      aria-expanded={source?.ref === r}
      onClick={(e) => {
        const b = e.currentTarget.getBoundingClientRect()
        showSource(source?.ref === r ? null : { ref: r, x: b.left + b.width / 2, y: b.bottom })
      }}
    >
      {num(r)}
    </button>
  )
}

const LEAD = /（?[A-Za-z] =$/
const TAIL = /^[，。、）；]+/

export function Paragraph({ segs, small }: { segs: Seg[]; small?: boolean }) {
  // 数字和紧挨着的“t =”、右括号、标点绑在一起，避免标点掉到行首
  const render = (list: Seg[]): ReactNode =>
    list.map((x, i) => {
      const prev = list[i - 1]
      const next = list[i + 1]
      if (typeof x === 'string') {
        let t = x
        if (prev && typeof prev !== 'string' && 'ref' in prev) t = t.replace(TAIL, '')
        if (next && typeof next !== 'string' && 'ref' in next) t = t.replace(LEAD, '')
        return t
      }
      if ('ref' in x)
        return (
          <span key={i} className="nb">
            {typeof prev === 'string' && prev.match(LEAD)?.[0]}
            <Num r={x.ref} />
            {typeof next === 'string' && next.match(TAIL)?.[0]}
          </span>
        )
      return <mark key={i} className={x.mark}>{render(x.text)}</mark>
    })
  return <p className={small ? 'paper small-paper' : 'paper'}>{render(segs)}</p>
}

export function Cells({ draft }: { draft: Draft }) {
  const { s } = useStore()
  const n = passedCount(draft.checks)
  const human = humanCell(s, draft)
  const words = { ok: ['ok', '通过'], rejudged: ['ok', '按改判通过'], drift: ['warn', '疑似偏离'] }[draft.adherence]
  return (
    <div className="cells">
      <div className={`cell ${n === 3 ? 'ok' : 'warn'}`}><span className="k">{CELLS.code}</span><span className="v">{n}/3 通过</span></div>
      <div className={`cell ${words[0]}`}><span className="k">{CELLS.words}</span><span className="v">{words[1]}</span></div>
      <div className={`cell ${human.state}`}><span className="k">{CELLS.human}</span><span className="v">{human.text}</span></div>
    </div>
  )
}

export function Tri({ value, label, onPick }: { value: Strength; label: string; onPick?: (s: Strength) => void }) {
  return (
    <div className="tri" role="group" aria-label={label}>
      {STRENGTHS.map((x) => (
        <button key={x} className={x === value ? `on ${x}` : ''} aria-pressed={x === value} disabled={!onPick} onClick={() => x !== value && onPick?.(x)}>
          {STRENGTH_LABEL[x]}
        </button>
      ))}
    </div>
  )
}

const BY = { llm: 'Bot 选的', code: '按批注', rule: '离线规则', human: '人工改判' }
export function DecisionRow({ d, onPick }: { d: Decision; onPick?: (to: Strength) => void }) {
  return (
    <div className="g-row">
      <div className="g-main">
        <div className="g-name">
          {SNIPPETS[d.snippet].name}
          {d.overridden ? <span className="chip slot xs">原话优先</span> : d.by !== 'llm' && <span className="chip line xs">{BY[d.by]}</span>}
        </div>
        <div className="g-why" title={d.instruction}>{d.reason}</div>
      </div>
      <Tri value={d.strength} label={SNIPPETS[d.snippet].name} onPick={onPick} />
    </div>
  )
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    d?.showModal()
    return () => d?.close()
  }, [])
  return (
    <dialog ref={ref} className="dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-in">
        <div className="dialog-h"><h2>{title}</h2><button className="icon-btn" aria-label="关闭" onClick={onClose}><Icon name="close" /></button></div>
        {children}
      </div>
    </dialog>
  )
}
