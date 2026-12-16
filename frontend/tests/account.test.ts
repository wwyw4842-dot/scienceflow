import { expect, it } from 'vitest'
import { asksOf, linkOf, whoIn } from '../src/domain/account'

it('地址里没写是谁，或者写错了，都算还没选', () => {
  expect(whoIn('?as=yi')).toBe('yi')
  for (const x of ['', '?', '?as=', '?as=nobody', '?as=JIA', '?as=constructor']) expect(whoIn(x), x).toBeNull()
})
it('复制出去的链接不带正在看的页面', () => {
  expect(linkOf('yi', 'http://127.0.0.1:5187/?as=jia&x=1#/bot/write/ideas-i3')).toBe('http://127.0.0.1:5187/?as=yi')
  expect(linkOf('pi', 'https://example.org/sf/?as=jia')).toBe('https://example.org/sf/?as=pi')
})
it('什么事要先问谁，和各个 Bot 的权限一致', () => {
  expect(asksOf('pi')).toEqual(['改锚点', '定稿', '把批注记成以后都照做的要求'])
  expect(asksOf('jia')).toContain('把交接单发给同学')
  expect(asksOf('yi')).toEqual(expect.arrayContaining(['跑一项新的检验', '把结果发给别人']))
  expect(asksOf('jia').some((x) => x.includes('检验'))).toBe(false)
})
