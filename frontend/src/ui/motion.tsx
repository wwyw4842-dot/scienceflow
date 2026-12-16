import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

/* 动效的几样工具。系统开了“减少动态效果”，位移都不做 */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export const EASE = 'cubic-bezier(.22, 1, .36, 1)'

/* ---------- 打开页面时已经在的不动，后来的才动 ---------- */
const Born = createContext<RefObject<boolean>>({ current: false })
export function Later({ children }: { children: ReactNode }) {
  const on = useRef(false)
  useEffect(() => { const id = setTimeout(() => { on.current = true }, 60); return () => clearTimeout(id) }, [])
  return <Born value={on}>{children}</Born>
}
/** 后来的返回 ' new'，接在 className 后面 */
export function useNew() {
  const on = useContext(Born)
  return useState(() => (on.current ? ' new' : ''))[0]
}

/** 关的时候多留一会儿，等收完再拿走。半路反悔也接得上 */
export function useStay(on: boolean, ms: number) {
  const [here, setHere] = useState(on)
  const [shut, setShut] = useState(!on)
  useEffect(() => {
    if (on) {
      setHere(true)
      let b = 0
      const a = requestAnimationFrame(() => { b = requestAnimationFrame(() => setShut(false)) })
      return () => { cancelAnimationFrame(a); cancelAnimationFrame(b) }
    }
    setShut(true)
    const id = setTimeout(() => setHere(false), calm() ? 0 : ms)
    return () => clearTimeout(id)
  }, [on, ms])
  return { here: here || on, shut }
}

/** 展开、收起，高度跟着变 */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const { here, shut } = useStay(open, 260)
  return here ? <div className={shut ? 'fold-w shut' : 'fold-w'} inert={!open}><div>{children}</div></div> : null
}

/** 选中的底色：只有一块，从这一项滑到那一项。放在列表里面，找 sel */
export function Glide({ sel, line }: { sel: string; line?: boolean }) {
  const ref = useRef<HTMLElement>(null)
  const put = () => {
    const el = ref.current, box = el?.parentElement, hit = box?.querySelector<HTMLElement>(sel)
    if (!el || !box) return
    if (!hit || !hit.offsetWidth) { el.style.opacity = '0'; delete el.dataset.on; return }
    // 用排版位置，不用画面位置：那一项自己正在动的时候也不会量歪
    let x = 0, y = 0
    for (let n: HTMLElement | null = hit; n && n !== box; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop }
    const first = !el.dataset.on
    if (first) el.style.transition = 'none'
    el.style.opacity = '1'
    el.style.width = `${hit.offsetWidth}px`
    el.style.height = `${hit.offsetHeight}px`
    el.style.transform = `translate(${x}px, ${y}px)`
    if (first) { void el.offsetWidth; el.style.transition = ''; el.dataset.on = '1' }
  }
  useLayoutEffect(put)
  useEffect(() => {
    const box = ref.current!.parentElement!
    const ro = new ResizeObserver(put)
    ro.observe(box)
    for (const c of box.children) if (c !== ref.current) ro.observe(c)
    return () => ro.disconnect()
  })
  return <i ref={ref} className={line ? 'glide line' : 'glide'} aria-hidden="true" />
}

/** 点了“放到右边看”：那张图、那张表真的飞过去 */
export function flyRight(from: Element | null | undefined) {
  if (!from || calm()) return
  const a = from.getBoundingClientRect()
  const twin = from.cloneNode(true) as HTMLElement
  Object.assign(twin.style, { position: 'fixed', left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px`, margin: '0', overflow: 'hidden', zIndex: '88', pointerEvents: 'none', background: '#fff', borderRadius: '11px', boxShadow: '0 18px 50px rgba(20,30,60,.26)', transformOrigin: '0 0' })
  twin.setAttribute('aria-hidden', 'true')
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const desk = document.querySelector('.desk')?.getBoundingClientRect(), pane = document.querySelector<HTMLElement>('.desk-p')
    if (!desk || !pane?.offsetWidth) return
    // 窗口可能还在滑出来，按它停下来的地方算
    const w = pane.offsetWidth, k = Math.min((w - 60) / a.width, (desk.height - 120) / a.height, 1.8)
    const x = desk.right - w + (w - a.width * k) / 2 - a.left, y = desk.top + 45 + (desk.height - 45 - a.height * k) / 2 - a.top
    document.body.append(twin)
    const go = twin.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${x * .5}px, ${y * .5 - 34}px) scale(${1 + (k - 1) * .45})`, opacity: 1, offset: .5 },
      { transform: `translate(${x}px, ${y}px) scale(${k})`, opacity: 1, offset: .82 },
      { transform: `translate(${x}px, ${y}px) scale(${k})`, opacity: 0 },
    ], { duration: 620, easing: 'cubic-bezier(.4, 0, .1, 1)' })
    go.onfinish = go.oncancel = () => twin.remove()
  }))
}

/** 发出第一句话，输入框从中间滑到底下 */
export function useSettle(ref: RefObject<HTMLElement | null>, at: unknown) {
  const was = useRef<{ at: unknown; top: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(':scope > .composer')
    if (!el) return
    const b = el.getBoundingClientRect()
    const old = was.current
    if (old && old.at !== at && !calm()) el.animate([{ transform: `translateY(${old.top - b.top}px)`, maxWidth: `${old.width}px` }, { transform: 'none', maxWidth: `${b.width}px` }], { duration: 560, easing: EASE })
    was.current = { at, top: b.top, width: b.width }
  })
}

/** 内容变长时，平着滑到底，不一下一下地跳。人一滚就让开 */
export function follow(el: HTMLElement, ms = 900) {
  if (calm()) { el.scrollTo({ top: el.scrollHeight }); return () => {} }
  const end = performance.now() + ms
  let id = 0
  const step = () => {
    const left = el.scrollHeight - el.clientHeight - el.scrollTop
    if (left > 1) el.scrollTop += Math.max(1, left * .16)
    if (performance.now() < end) id = requestAnimationFrame(step)
  }
  const stop = () => { cancelAnimationFrame(id); el.removeEventListener('wheel', stop); el.removeEventListener('pointerdown', stop); el.removeEventListener('touchstart', stop) }
  el.addEventListener('wheel', stop, { passive: true })
  el.addEventListener('pointerdown', stop)
  el.addEventListener('touchstart', stop, { passive: true })
  id = requestAnimationFrame(step)
  return stop
}
