import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MEMBERS, ROLES } from '../domain/copy'
import { nextStep } from '../domain/state'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

/** 右上角的账号：平时只显示自己，点开才有别的 */
export function AccountMenu() {
  const { s, role, setRole, signOut, go } = useStore()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const turn = nextStep(s)
  const items = () => [...box.current!.querySelectorAll<HTMLElement>('[role^=menuitem]')]
  const pick = (then: () => void) => { setOpen(false); btn.current?.focus(); then() }

  useEffect(() => {
    if (!open) return
    items()[0].focus()
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', out, true)
    return () => removeEventListener('pointerdown', out, true)
  }, [open])

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) }
      return
    }
    if (e.key === 'Escape') return pick(() => {})
    if (e.key === 'Tab') return setOpen(false)
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: (at + 1) % list.length, ArrowUp: (Math.max(at, 0) + list.length - 1) % list.length, Home: 0, End: list.length - 1 }[e.key]
    if (to !== undefined) { e.preventDefault(); list[to].focus() }
  }

  return (
    <div className="acct" ref={box} onKeyDown={onKeyDown}>
      <button ref={btn} className="acct-b" aria-haspopup="menu" aria-expanded={open} aria-label={`账号：${MEMBERS[role].name}`} onClick={() => setOpen(!open)}>
        <Avatar who={role} /><span>{MEMBERS[role].name}</span><Icon name="down" small />
      </button>
      {open && (
        <div className="acct-m" role="menu" aria-label="账号">
          <button role="menuitem" tabIndex={-1} className="acct-me" onClick={() => pick(() => go('me'))}>
            <Avatar who={role} size="lg" /><span><b>{MEMBERS[role].name}</b><span>账号和成员</span></span><Icon name="right" small />
          </button>
          <div role="group" aria-labelledby="acct-sw">
            <p id="acct-sw">切换身份<em>演示用</em></p>
            {ROLES.map((r) => (
              <button key={r} role="menuitemradio" aria-checked={r === role} tabIndex={-1} onClick={() => pick(() => r !== role && setRole(r))}>
                <Avatar who={r} /><span><b>{MEMBERS[r].name}</b>{turn?.role === r ? <span className="warn-t">轮到了：{turn.text}</span> : <span>{MEMBERS[r].duty}</span>}</span>{r === role && <Icon name="check" small />}
              </button>
            ))}
          </div>
          <button role="menuitem" tabIndex={-1} className="acct-out" onClick={() => { setOpen(false); signOut() }}>退出</button>
        </div>
      )}
    </div>
  )
}
