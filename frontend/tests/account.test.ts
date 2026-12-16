import { expect, it } from 'vitest'
import { linkOf, whoIn } from '../src/domain/account'

it('地址里没写是谁，或者写错了，都算还没选', () => {
  expect(whoIn('?as=yi')).toBe('yi')
  for (const x of ['', '?', '?as=', '?as=nobody', '?as=JIA', '?as=constructor']) expect(whoIn(x), x).toBeNull()
})
it('复制出去的链接不带正在看的页面', () => {
  expect(linkOf('yi', 'http://127.0.0.1:5187/?as=jia&x=1#/bot/write/ideas-i3')).toBe('http://127.0.0.1:5187/?as=yi')
  expect(linkOf('pi', 'https://example.org/sf/?as=jia')).toBe('https://example.org/sf/?as=pi')
})
