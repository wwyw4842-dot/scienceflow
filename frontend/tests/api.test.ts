import { afterEach, expect, it, vi } from 'vitest'
import { submit, subscribe } from '../api'

afterEach(() => { vi.unstubAllGlobals() })

it('传输中断时只向本机同源接口重试一次，沿用请求编号和旧版本', async () => {
  const send = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ version: 4 }))
  vi.stubGlobal('fetch', send)
  await submit('jia', 3, { type: 'sendHandoff', as: 'jia' })
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[0]).toEqual(send.mock.calls[1])
  const [path, init] = send.mock.calls[0]
  expect(path).toBe('/api/action?as=jia')
  expect(JSON.parse(init.body)).toMatchObject({ key: expect.any(String), version: 3 })
})

it('版本冲突时保留服务端原因，不自动覆盖其他窗口的提交', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ error: '版本已变更' }, { status: 409 }))
  vi.stubGlobal('fetch', send)
  await expect(submit('pi', 4, { type: 'signoff', as: 'pi' })).rejects.toThrow('版本已变更')
  expect(send).toHaveBeenCalledTimes(1)
})

it('每次订阅只打开一个同源事件流，退出后关闭', () => {
  const urls: string[] = []
  const close = vi.fn()
  vi.stubGlobal('EventSource', class {
    constructor(url: string) { urls.push(url) }
    close = close
  })
  const unsubscribe = subscribe(vi.fn(), vi.fn())
  expect(urls).toEqual(['/api/events'])
  unsubscribe()
  expect(close).toHaveBeenCalledOnce()
})
