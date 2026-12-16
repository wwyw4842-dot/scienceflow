/**
 * 账号：谁是谁、哪些事要先问谁、用哪条链接打开。
 * 没有注册和密码。一个窗口是谁，只看地址里的 ?as=；接上后端以后换成带口令的专属链接。
 */
import { BOT_IDS, RIGHTS } from './bots'
import { MEMBERS, ROLES } from './copy'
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

/** 哪些事要先问这个人。从各个 Bot 的 permissions.md 推出来，不另写。交接单由请人帮忙的同学自己点头 */
export const asksOf = (r: Role): string[] =>
  BOT_IDS.flatMap((b) => RIGHTS[b].ask).filter((x) => x.who === MEMBERS[r].name || (r !== 'pi' && x.who === '请人帮忙的那个人')).map((x) => x.what)
