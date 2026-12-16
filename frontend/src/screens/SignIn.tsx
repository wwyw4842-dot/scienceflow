import { useEffect, useRef } from 'react'
import { MEMBERS, PROJECT, ROLES } from '../domain/copy'
import { useStore } from '../store'
import { Avatar } from '../ui/bits'

/** 地址里没写是谁，或者刚退出：先选身份，课题内容一点都不显示 */
export function SignIn() {
  const { setRole } = useStore()
  const top = useRef<HTMLHeadingElement>(null)
  useEffect(() => top.current?.focus(), [])
  return (
    <main className="signin">
      <div className="signin-in">
        <div className="brand"><span className="mark" aria-hidden="true">S</span><div><b>ScienceFlow</b><span>{PROJECT.name}</span></div></div>
        <h1 ref={top} tabIndex={-1}>你是谁？</h1>
        {ROLES.map((r) => <button key={r} onClick={() => setRole(r)}><Avatar who={r} size="lg" /><span><b>{MEMBERS[r].name}</b><span>{MEMBERS[r].duty}</span></span></button>)}
        <p className="mut">演示版直接点就行。接上后端以后，用自己的专属链接打开，不用选，也不用密码。</p>
      </div>
    </main>
  )
}
