import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { botOf, isBot } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { num } from '../domain/stats'
import type { NumRef, Party, Role, Seg } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'

/** 自己建的 Bot 用自己的颜色 */
export const tint = (who: Party) => (isBot(who) && botOf(who).color ? ({ '--c': botOf(who).color } as CSSProperties) : undefined)

/** 人是圆的，Bot 是方的 */
export function Avatar({ who, size, mark }: { who: Party; size?: 'sm' | 'lg'; /** 子 Agent：组长的颜色，写它自己名字的第一个字 */ mark?: string }) {
  const bot = isBot(who)
  return <span className={`av ${bot ? `bot${mark ? ' sub-av' : ''}` : 'man'} a-${who} ${size ?? ''}`} style={tint(who)} aria-hidden="true">{mark ?? (bot ? botOf(who).mark : MEMBERS[who].mark)}</span>
}

/** 原话逐字显示：不截断、不改写，也不补标点 */
export function Quote({ by, text, meta }: { by: Role; text: string; meta?: string }) {
  return (
    <blockquote className="quote">
      <span className="q-by">{MEMBERS[by].name}的原话{meta && `，${meta}`}</span>
      <p className="words">“{text}”</p>
    </blockquote>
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

export function Paragraph({ segs }: { segs: Seg[] }) {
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
  return <p className="paper">{render(segs)}</p>
}

/** 打开模态窗；关掉后把焦点还给原来的按钮（窗口先被移出页面，浏览器不会自己还） */
export function useModal() {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    const d = ref.current
    d?.showModal()
    return () => { d?.close(); back?.focus() }
  }, [])
  return ref
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useModal()
  return (
    <dialog ref={ref} className="dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-in">
        <div className="dialog-h"><h2>{title}</h2><button className="icon-btn" aria-label="关闭" onClick={onClose}><Icon name="close" /></button></div>
        {children}
      </div>
    </dialog>
  )
}

/** 只支持 Bot 档案用得到的写法：标题、列表、加粗、[[技能]] */
export function Markdown({ text, onSkill }: { text: string; onSkill?: (name: string) => void }) {
  const inline = (t: string): ReactNode[] =>
    t.split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\])/).map((x, i) =>
      x.startsWith('**') ? <b key={i}>{x.slice(2, -2)}</b>
        : x.startsWith('[[') ? <button key={i} className="sk-link" onClick={() => onSkill?.(x.slice(2, -2))}>{x.slice(2, -2)}</button>
        : x)
  const out: ReactNode[] = []
  const lines = text.split('\n')
  let i = 0
  while (i < lines.length) {
    const l = lines[i]
    if (l.startsWith('# ')) out.push(<h1 key={i}>{inline(l.slice(2))}</h1>)
    else if (l.startsWith('## ')) out.push(<h2 key={i}>{inline(l.slice(3))}</h2>)
    else if (/^\d+\. /.test(l)) {
      const at = i
      const items: { t: string; sub: string[] }[] = []
      for (; i < lines.length && (/^\d+\. /.test(lines[i]) || lines[i].startsWith('   - ')); i++)
        if (lines[i].startsWith('   - ')) items.at(-1)!.sub.push(lines[i].slice(5))
        else items.push({ t: lines[i].replace(/^\d+\. /, ''), sub: [] })
      out.push(<ol key={at}>{items.map((x, k) => <li key={k}>{inline(x.t)}{x.sub.length > 0 && <ul>{x.sub.map((y) => <li key={y}>{inline(y)}</li>)}</ul>}</li>)}</ol>)
      continue
    } else if (l.startsWith('- ')) {
      const at = i
      const items: string[] = []
      for (; i < lines.length && lines[i].startsWith('- '); i++) items.push(lines[i].slice(2))
      out.push(<ul key={at}>{items.map((x, k) => <li key={k}>{inline(x)}</li>)}</ul>)
      continue
    } else if (l.trim()) out.push(<p key={i}>{inline(l)}</p>)
    i++
  }
  return <div className="md">{out}</div>
}

const bold = (t: string) => t.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))
/** Bot 说的话：分条的排成一条一条，别的照原样换行 */
export function Words({ text }: { text: string }) {
  const parts: { li: boolean; lines: string[] }[] = []
  for (const l of text.split('\n')) {
    const li = /^\s*(?:[-*•]|\d+[.、])\s+/.test(l)
    if (!li && !l.trim()) { parts.push({ li: false, lines: [] }); continue }
    const last = parts.at(-1)
    if (last && last.li === li && last.lines.length) last.lines.push(l)
    else parts.push({ li, lines: [l] })
  }
  return <div className="words spoke">{parts.filter((x) => x.lines.length).map((x, i) => (x.li ? <ul key={i}>{x.lines.map((l, k) => <li key={k}>{bold(l.replace(/^\s*(?:[-*•])\s+/, ''))}</li>)}</ul> : <p key={i}>{bold(x.lines.join('\n'))}</p>))}</div>
}
