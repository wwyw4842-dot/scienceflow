/**
 * 账号：谁是谁、用哪条链接打开。
 * 没有注册和密码。一个窗口是谁，只看地址里的 ?as=；接上后端以后换成带口令的专属链接。
 */
import { ROLES } from './copy'
import type { Role } from './types'

/** 地址里写的是谁。没写、写错，都算还没选 */
export function whoIn(search: string): Role | null {
  const as = new URLSearchParams(search).get('as') as Role
  return ROLES.includes(as) ? as : null
}

/** 打开就是这个人的链接，不带正在看的页面 */
export function linkOf(r: Role, here: string): string {
  const u = new URL(here)
  u.search = ''
  u.hash = ''
  u.searchParams.set('as', r)
  return u.href
}

/** 只有张老师能定的两件 */
export const PI_ONLY = ['改锚点', '定稿']
