/** 总管排的计划：谁先做、谁在等、等什么。从状态推导 */
import { changedAnchor, draftOf } from './state'
import { MEMBERS } from './copy'
import type { AppState, Party, Role } from './types'

export interface PlanStep { what: string; who: Party; state: 'done' | 'now' | 'wait' | 'skip'; note: string }

export function plan(s: AppState, me?: Role): PlanStep[] {
  const n = (r: Role) => (r === me ? '你' : MEMBERS[r].name)
  const v2 = !!draftOf(s, 'v2')
  const first = s.drafts.length > 0
  const sent = s.cards.some((c) => c.kind === 'handoff' && c.status !== 'draft')
  const past = ['forked', 'decided', 'signoff', 'final'].includes(s.phase)
  const split = !!draftOf(s, 'B')
  const chose = ['decided', 'signoff', 'final'].includes(s.phase)
  const list: { what: string; who: Party; done: boolean; wait: string; now: string; skip?: string }[] = [
    { what: '说怎么写', who: 'jia', done: first, wait: '', now: `等${n('jia')}说一句` },
    { what: '写初稿', who: 'write', done: first, wait: '等第 1 件', now: '正在写' },
    { what: '查三条红线', who: 'check', done: first, wait: '等第 2 件', now: '正在查' },
    { what: '补倒 U 型检验', who: 'stat', done: s.utest === 'done', wait: '初稿缺检验才要做', now: sent ? (s.declined ? `${n('yi')}没批准，先放着` : `等${n('yi')}批准`) : `等${n('jia')}批准，发给${n('yi')}` },
    { what: '用检验结果更新正文', who: 'write', done: v2, wait: '等第 4 件', now: s.cards.some((c) => c.kind === 'handoff' && c.status === 'open') ? `等${n('yi')}批准回传` : `等${n('jia')}点“更新正文”` },
    { what: '复核', who: 'yi', done: past, wait: '等第 5 件', now: `等${n('yi')}看` },
    { what: '在两版里选一版', who: 'pi', done: split && chose, wait: '意见不同才要做', now: `等${n('pi')}选`, skip: past && !split ? '意见一致，不用选' : undefined },
    { what: '按批注改', who: 'write', done: !!draftOf(s, 'v3'), wait: '有批注才要做', now: `等${n('jia')}点头`, skip: ['signoff', 'final'].includes(s.phase) && !draftOf(s, 'v3') ? (s.utterances.some((u) => u.where === '冲突裁决') ? '没有录制，没改' : '没有批注，不用改') : undefined },
    { what: '定稿', who: 'pi', done: s.phase === 'final', wait: '等前面都做完', now: s.held ? `${n('pi')}说先不定稿` : `等${n('pi')}批准` },
  ]
  const at = list.findIndex((x) => !x.done && !x.skip)
  const paused = changedAnchor(s)
  return list.map((x, i) => ({
    what: x.what, who: x.who,
    state: x.done ? 'done' : x.skip ? 'skip' : i === at && !paused ? 'now' : 'wait',
    note: x.done ? '做完了' : x.skip ?? (i === at ? (paused ? `${paused.label}改了，先停下` : x.now) : x.wait),
  }))
}
