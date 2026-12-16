/** 总管排的计划：前五件它自己接着派，后三件谁想做就做。从状态推导 */
import { draftA, phaseOf } from './state'
import { MEMBERS } from './copy'
import type { AppState, Party, Role } from './types'

/** free：随时都能做，也可以不做 */
export interface PlanStep { what: string; who: Party; state: 'done' | 'now' | 'wait' | 'free'; note: string }

export function plan(s: AppState, me?: Role): PlanStep[] {
  const n = (r: Role) => (r === me ? '你' : MEMBERS[r].name)
  const first = s.drafts.length > 0
  const tested = draftA(s)?.checks.every((c) => c.ok) ?? false
  const chain: { what: string; who: Party; done: boolean; now: string }[] = [
    { what: '说怎么写', who: 'jia', done: first, now: `等${n('jia')}说一句` },
    { what: '写初稿', who: 'write', done: first, now: '正在写' },
    { what: '查三条红线', who: 'check', done: first, now: '正在查' },
    { what: '补倒 U 型检验', who: 'stat', done: s.tested, now: '正在补' },
    { what: '用表 3 写新的一稿', who: 'write', done: first && tested, now: '正在写' },
  ]
  const at = chain.findIndex((x) => !x.done)
  const any = (what: string, who: Role, done: boolean): PlanStep => ({ what, who, state: done ? 'done' : 'free', note: done ? '做完了' : '随时' })
  return [
    ...chain.map(({ what, who, done, now }, i): PlanStep => ({ what, who, state: done ? 'done' : i === at ? 'now' : 'wait', note: done ? '做完了' : i === at ? now : `等第 ${i} 件` })),
    any('看一眼，或者另写一版', 'yi', s.looked),
    any('选一版，写批注', 'pi', !!s.adopted || s.utterances.some((u) => u.where === '批注')),
    any('定稿', 'pi', phaseOf(s) === 'final'),
  ]
}
