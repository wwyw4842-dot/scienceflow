/** 三条代码红线与原话遵从检查。由代码执行，不采信录制里的结论。 */
import { lookup } from './stats'
import type { ArtifactId, Check, Decision, Draft, Seg, Slot } from './types'

/** 强论断 → 需要哪份检验。null 表示课题里没有能支撑它的检验。 */
const STRONG_CLAIMS: { says: RegExp; needs: ArtifactId | null }[] = [
  { says: /显著[^，。；]{0,6}倒\s*U\s*型/, needs: 't3' },
  { says: /因果(效应|关系|影响|作用)/, needs: null },
]
const HEDGES = /可能|或许|似乎|may\b|might\b|possibly|suggest/i
const PERCENT_READING = /(提升|提高|增加|增长|上升|扩大|下降|降低|减少|缩小)[^。；]{0,6}\d+(\.\d+)?\s*%/

export const refsOf = (segs: Seg[]): string[] =>
  segs.flatMap((s) => (typeof s === 'string' ? [] : 'ref' in s ? [s.ref] : refsOf(s.text)))
const rawText = (segs: Seg[]): string =>
  segs.map((s) => (typeof s === 'string' ? s : 'ref' in s ? '' : rawText(s.text))).join('')
export const plainText = (segs: Seg[]): string =>
  segs
    .map((s) => (typeof s === 'string' ? s : 'ref' in s ? (lookup(s.ref)?.field.value ?? '缺失') : plainText(s.text)))
    .join('')

/** 正文里出现的弱化词 */
export const hedgesIn = (segs: Seg[]) => [...new Set(rawText(segs).match(new RegExp(HEDGES.source, 'gi')) ?? [])]

export function runRedlines(segs: Seg[], available: ArtifactId[], opts: { logOutcome?: boolean } = {}): Check[] {
  const refs = refsOf(segs)
  const resolved = refs.every((r) => {
    const hit = lookup(r)
    return !!hit && (hit.live || available.includes(r.split('.')[0] as ArtifactId))
  })
  // 只放行“在 5% 水平上”“95% 置信区间”这类约定写法；其余手写数字一律视为没有出处
  const typed = rawText(segs).replace(/在\s*(1|5|10)%\s*水平|(90|95|99)%\s*置信/g, '')
  return [
    { id: 'backlink', ok: resolved && !/\d/.test(typed) },
    { id: 'claim', ok: STRONG_CLAIMS.every((c) => !c.says.test(rawText(segs)) || (c.needs !== null && available.includes(c.needs))) },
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
