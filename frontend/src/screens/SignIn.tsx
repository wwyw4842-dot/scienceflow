import { useEffect, useRef, useState } from 'react'
import { MEMBERS, PROJECT, ROLES } from '../domain/copy'
import { useStore } from '../store'
import { TeamLogin } from '../ui/Server'
import { Avatar } from '../ui/bits'

/** 地址里没写是谁，或者刚退出：先选身份，课题内容一点都不显示 */
export function SignIn() {
  const { setRole, team } = useStore()
  const [join, setJoin] = useState(!!team?.url)
  const top = useRef<HTMLHeadingElement>(null)
  useEffect(() => top.current?.focus(), [])
  return (
    <main className="signin">
      <div className="signin-in">
        <div className="brand"><span className="mark" aria-hidden="true">S</span><div><b>ScienceFlow</b><span>{PROJECT.name}</span></div></div>
        <h1 ref={top} tabIndex={-1}>{join ? '登录课题组' : '你是谁？'}</h1>
        {join ? <TeamLogin /> : <>
        {ROLES.map((r) => <button key={r} onClick={() => setRole(r)}><Avatar who={r} size="lg" /><span><b>{MEMBERS[r].name}</b><span>{MEMBERS[r].duty}</span></span></button>)}
        </>}
        <button className="link" onClick={() => setJoin(!join)}>{join ? '先在这台电脑上试用' : '登录课题组服务器'}</button>
      </div>
    </main>
  )
}
