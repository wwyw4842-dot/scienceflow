import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'

/** sure：要再点一下才算 */
export interface Item { label: string; run: () => void; sure?: string }
export interface At { x: number; y: number }
/** 右键或者点“⋯”，菜单开在哪里 */
export const at = (e: MouseEvent<HTMLElement>): At => {
  e.preventDefault()
  const b = e.currentTarget.getBoundingClientRect()
  return e.type === 'contextmenu' && e.clientX ? { x: e.clientX, y: e.clientY } : { x: b.right - 24, y: b.bottom + 4 }
}

export function Menu({ where, items, onClose }: { where: At; items: Item[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [asked, setAsked] = useState('')
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    box.current?.querySelector('button')?.focus()
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose()
    addEventListener('pointerdown', out, true)
    return () => { removeEventListener('pointerdown', out, true); if (box.current?.contains(document.activeElement)) back?.focus() }
  }, [onClose])
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.stopPropagation(); return onClose() }
    const list = [...box.current!.querySelectorAll('button')]
    const to = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (to) { e.preventDefault(); list[(list.indexOf(document.activeElement as HTMLButtonElement) + to + list.length) % list.length].focus() }
  }
  return (
    <div ref={box} className="menu-p" role="menu" onKeyDown={key} style={{ left: Math.min(where.x, innerWidth - 176), top: Math.min(where.y, innerHeight - 20 - items.length * 38) }}>
      {items.map((x) => <button key={x.label} role="menuitem" className={x.sure ? 'bad' : ''} onClick={() => { if (x.sure && asked !== x.label) return setAsked(x.label); onClose(); x.run() }}>{asked === x.label ? x.sure : x.label}</button>)}
    </div>
  )
}
