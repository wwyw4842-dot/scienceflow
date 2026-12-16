import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { moodOf, type Mood } from '../src/domain/mood'
import { runs } from '../src/domain/runs'
import { reduce, stateAt } from '../src/domain/state'

it('表情跟着真实状态走', () => {
  expect(moodOf(stateAt(0), 'main', 'jia')).toBe('confused')
  expect(moodOf(stateAt(0), 'main', 'yi')).toBe('default')
  expect(moodOf(stateAt(0), 'gate', 'pi')).toBe('sleeping')
  expect(moodOf(stateAt(0), 'stat', 'yi')).toBe('coding')
  expect(moodOf(stateAt(1), 'check', 'jia')).toBe('alert')
  expect(moodOf(stateAt(1), 'write', 'jia')).toBe('default')
  expect(moodOf(stateAt(1), 'write', 'jia', true, true)).toBe('coding')
  expect(moodOf(stateAt(1), 'main', 'jia', true)).toBe('loading')
  for (const b of ['main', 'write', 'stat', 'check', 'gate'] as const) expect(moodOf(stateAt(7), b, 'pi'), b).toBe('happy')
  // 真跑的也算：没成的要留意
  expect(moodOf(stateAt(0), 'gate', 'pi', false, false, [{ ...runs(stateAt(0))[0], bot: 'gate', status: 'warn' }])).toBe('alert')
  expect(moodOf(reduce(stateAt(3), { type: 'changeAnchor', as: 'pi', anchor: 'sample', value: '2015–2022 制造业', reason: '' }), 'main', 'pi')).toBe('alert')
})
it('7 种表情，静态图、动图和原图都在，动图不能太大', () => {
  for (const m of ['default', 'coding', 'loading', 'happy', 'confused', 'alert', 'sleeping'] satisfies Mood[]) {
    for (const f of [`../src/assets/avatars/${m}.jpg`, `../../docs/bot-avatar-kit/${m}.jpg`, `../../docs/bot-avatar-kit/${m}.mp4`]) expect(existsSync(join(import.meta.dirname, f)), f).toBe(true)
    const anim = readFileSync(join(import.meta.dirname, `../src/assets/avatars/${m}.webp`))
    expect(anim.includes('ANIM'), `${m} 是动图`).toBe(true)
    expect(anim.length, m).toBeLessThan(160_000)
  }
})
