/** 三条代码红线与原话遵从检查。由代码执行，不采信录制里的结论。 */
import { lookup } from './stats'
import type { ArtifactId, Check, Decision, Draft, Seg, Slot } from './types'

const STRONG_U = /显著的倒\s*U\s*型/
const HEDGES = /可能|或许|似乎|may\b|might\b|possibly|suggest/i
const PERCENT_READING = /(提升|提高|增加|下降|降低)[^。；]{0,6}\d+(\.\d+)?\s*%/

const refsOf = (segs: Seg[]): string[] =>
  segs.flatMap((s) => (typeof s === 'string' ? [] : 'ref' in s ? [s.ref] : refsOf(s.text)))
const rawText = (segs: Seg[]): string =>
  segs.map((s) => (typeof s === 'string' ? s : 'ref' in s ? '' : rawText(s.text))).join('')
export const plainText = (segs: Seg[]): string =>
  segs
    .map((s) => (typeof s === 'string' ? s : 'ref' in s ? (lookup(s.ref)?.field.value ?? '缺失') : plainText(s.text)))
    .join('')

export function runRedlines(segs: Seg[], available: ArtifactId[], opts: { logOutcome?: boolean } = {}): Check[] {
  const refs = refsOf(segs)
  const resolved = refs.every((r) => lookup(r as never) && available.includes(r.split('.')[0] as ArtifactId))
  // 显著性水平和置信水平是约定写法，不是统计结果；其余手写数字一律视为没有出处
  const typed = rawText(segs).replace(/\b(1|5|10|90|95|99)%/g, '')
  return [
    { id: 'backlink', ok: resolved && !/\d/.test(typed) },
    { id: 'claim', ok: !STRONG_U.test(rawText(segs)) || available.includes('t3') },
    { id: 'unit', ok: !!opts.logOutcome || !PERCENT_READING.test(plainText(segs)) },
  ]
}

export function checkAdherence(segs: Seg[], slots: Slot[], decisions: Decision[]): Draft['adherence'] {
  const wantsStrong = slots.some((s) => s.id === 'strength' && s.value === '强')
  if (!wantsStrong || !HEDGES.test(rawText(segs))) return 'ok'
  const rejudged = decisions.some((d) => d.snippet === 'conservative' && d.by === 'human' && d.strength === 'default')
  return rejudged ? 'rejudged' : 'drift'
}

export const passedCount = (checks: Check[]) => checks.filter((c) => c.ok).length
