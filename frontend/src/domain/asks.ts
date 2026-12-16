/**
 * 现在能让这个人定的、能回的几件事。谁都不用等谁，不回也不挡别人。一次只摊开一件，其余收着。
 * 选项背后就是状态机的动作，这里不做任何判断以外的事。
 */
import { JIA_WORDS, PI_NOTE, YI_REASON, detectSlots } from '../replay/fakeAi'
import { MEMBERS } from './copy'
import { RERUN, anchorCost, currentDraft, draftA, draftName, draftOf, inbox, jiaWords, lacksOf, noteFits, phaseOf, wordsOf, type Action } from './state'
import { closeTip, type Output } from './runs'
import type { AppState, BotId, Card, Party, Role, Slot } from './types'

export interface Option {
  label: string
  rec?: boolean
  /** 回放时显示的进度；没有就立即生效 */
  job?: string
  run: (text: string) => Action[]
  /** 打开选数据的窗口，而不是直接执行 */
  open?: 'data'
  /** 写了字才出现：没写就没东西可交 */
  typed?: boolean
  done?: string
}
export interface Ask {
  id: string
  /** 谁来问的：人，或某个 Bot */
  from: Party
  main: boolean
  urgent?: boolean
  /** 收成一行时显示的话 */
  short?: string
  q: string
  more?: string
  /** 批准卡片：哪个 Bot 想做什么、会影响什么、能不能撤回 */
  permit?: { bot: BotId; does: string; affects: string; undo: string }
  /** 还没过的几条，照实列，不挡 */
  lacks?: string[]
  /** 检查 Bot 的建议，放在问题下面 */
  tip?: string
  /** 示例原话：单独摆出来，旁边就是按钮 */
  sample?: string
  quotes?: { by: Role; text: string }[]
  show?: Output
  options: Option[]
  /** 可以自己写一句，随选项一起交 */
  input?: { hint: string; sample?: string; warn?: (text: string) => string | null }
  card?: string
}

/** 轮到谁不用排：能说的都摆着，谁想说就说 */
export function asks(s: AppState, role: Role): Ask[] {
  const list: Ask[] = []
  const cards = inbox(s, role).flatMap((c) => cardAsk(s, c) ?? [])
  list.push(...cards.filter((a) => a.urgent))
  list.push(...mainAsk(s, role))
  list.push(...cards.filter((a) => !a.urgent))
  // 自己说过要重做的步骤，改好了在这里说一声，不用去地图上改
  for (const n of s.nodes)
    if (n.owner === role && s.stale[n.id] === 'rerun' && !s.anchorStale[n.id])
      list.push({ id: `redo-${n.id}`, card: s.cards.find((c) => c.kind === 'stale' && c.nodeId === n.id && !c.change)?.id, from: 'stat', main: false, short: `「${n.title}」要重做，改好了告诉我`, q: `「${n.title}」改好了吗？`, options: [{ label: '改好了，不用再重做', done: '知道了，地图上已经更新', run: () => [{ type: 'settleStale', as: role, id: n.id }] }] })
  return list
}

/** 甲说怎么写。什么时候都能说，定稿以后也能 */
export const sayIt = (text: string, slots: Slot[]): Option => ({ label: '发送', job: '写作 Bot 正在写（播放录好的示例）', run: () => [{ type: 'say', as: 'jia', text, slots }] })

function mainAsk(s: AppState, role: Role): Ask[] {
  const d = currentDraft(s)
  const words = d ? wordsOf(s, d) : undefined
  const quote = words ? [{ by: 'jia' as const, text: words.text }] : []
  if (role === 'jia')
    return d ? [] : [{
      id: 'say', from: 'main', main: true, q: jiaWords(s) ? '换一句试试？' : '「结果解读」这一段，你想怎么写？',
      more: jiaWords(s) ? '上一句记下了，但没有录制过，写不出正文。' : undefined,
      sample: JIA_WORDS, options: [{ ...sayIt(JIA_WORDS, detectSlots(JIA_WORDS)), label: '用这句试试', rec: true }],
    }]
  if (!d) return []
  const name = draftName(d.id)
  const b = draftOf(s, 'B')
  if (role === 'yi') {
    // 附言只转给甲，不当成反对。另写一版只能点写明动作的那个选项
    const tell = (t: string): Action[] => (t.trim() ? [{ type: 'message', as: 'yi', to: 'jia', text: t }] : [])
    const a = draftA(s)!
    return !s.tested || s.looked ? [] : [{
      id: 'peer', from: 'write', main: true, q: `${draftName(a.id)}写好了，表 3 也出来了`, quotes: quote, show: { t: 'draft', id: a.id }, tip: closeTip(),
      options: [
        { label: '看过了', done: '甲和张老师看得到你看过了', run: (t) => [...tell(t), { type: 'looked', as: 'yi' }] },
        ...(b || a.cause === 'codex' || !a.checks.find((c) => c.id === 'claim')!.ok ? [] : [{ label: `另写一版：“${YI_REASON}”`, job: '写作 Bot 正在另写一版（播放录好的示例）', run: (t: string): Action[] => [...tell(t), { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: YI_REASON }] }]),
        { label: '换一份数据', open: 'data', run: () => [] },
      ],
      input: { hint: '想跟甲说点什么？会原样转给甲，可以不写' },
    }]
  }
  const note = (text: string): Action => ({ type: 'note', as: 'pi', text })
  const also = (t: string) => (t.trim() ? [note(t)] : [])
  const input = { hint: '想改什么，写一句就照着改', sample: noteFits(s, PI_NOTE) ? PI_NOTE : undefined, warn: (t: string) => (t.trim() && !noteFits(s, t) ? '这条批注会记下，但没有录制对应的改写，正文不会变。' : null) }
  const edit: Option = { label: '照这句改', typed: true, done: '批注记下了', run: (t) => [note(t)] }
  const pick = (c: 'A' | 'B', label: string): Option => ({ label, run: (t) => [{ type: 'decide', as: 'pi', choice: c }, ...also(t)] })
  const phase = phaseOf(s)
  if (phase === 'forked')
    return [{
      id: 'choose', from: 'gate', main: true, q: '甲和乙写法不同，用哪一版？',
      quotes: [...quote, { by: 'yi', text: b!.decisions.find((x) => x.by === 'human')!.reason }], show: { t: 'pair', a: d.id }, options: [pick('A', '用 A 版，语气鲜明'), pick('B', '用 B 版，语气稳妥')], input,
    }]
  const other = b && s.adopted ? [d === b ? pick('A', '换成 A 版') : pick('B', '换成 B 版')] : []
  if (phase === 'final') return other.length || input.sample ? [{ id: 'again', from: 'gate', main: false, short: '定稿以后也能再改', q: '还想改什么？', options: [...other, edit], input }] : []
  return [{
    id: 'signoff', from: 'gate', main: true, q: `${name}写好了，定稿吗？`, show: { t: 'draft', id: d.id }, lacks: lacksOf(s, d),
    // 写了字又点定稿：先定这一稿，再照这句另写一稿，写的字不会丢
    options: [{ label: '定稿', rec: true, done: '定稿了，以后还能再改', run: (t) => [{ type: 'signoff', as: 'pi' }, ...also(t)] }, ...other, edit], input,
  }]
}

/** 批准之前，先写清哪几步要重算 */
const costText = (s: AppState, c: Card) => {
  const { back, steps } = anchorCost(s, c.change!.anchor, c.change!.after)
  return back ? '这是原来的锚点。改回来以后，旧结果就不用标了' : steps.length ? `这 ${steps.length} 步要重算，旧结果标上“按旧锚点算的”：${steps.map((n) => n.title).join('、')}` : '还没有步骤用到它，不影响现有结果'
}
const label = (s: AppState, c: Card) => s.anchors.find((x) => x.id === c.change!.anchor)!.label

const KEEP = '看过了，接着用'

/** 主线以外、要这个人回一句的事 */
function cardAsk(s: AppState, c: Card): Ask | null {
  const as = c.to
  const done = (text: string, result: string, rec = false): Option => ({ label: text, rec, run: () => [{ type: 'resolveCard', as, card: c.id, result }] })
  const base = { id: c.id, card: c.id, main: false }
  switch (c.kind) {
    case 'stale':
      return { ...base, from: c.change ? 'pi' : 'stat', short: c.title, q: `${c.title}。`, options: [done(KEEP, KEEP), done(RERUN, RERUN)] }
    case 'anchor': {
      const pi = c.change!.anchor === 'sample' ? s.utterances.find((u) => u.by === 'pi' && u.where === '锚点确认') : undefined
      const pick = (text: string, choice: 'keep' | 'approve' | 'parallel'): Option => ({ label: text, run: () => [{ type: 'decideAnchor', as: 'pi', card: c.id, choice }] })
      return {
        ...base, urgent: true, from: c.from, q: c.said ? `甲这句话里的年份和主样本对不上，要把主样本改成 ${c.change!.after}吗？` : `${MEMBERS[c.from].name}想改${label(s, c)}，批准吗？`,
        permit: { bot: 'main', does: `把${label(s, c)}从 ${c.change!.before}，改成 ${c.change!.after}`, affects: costText(s, c), undo: '可以改回来' }, quotes: [...(pi ? [{ by: 'pi' as const, text: pi.text }] : []), ...(c.change!.reason ? [{ by: c.from, text: c.change!.reason }] : [])],
        options: [pick('不批准，保持原样', 'keep'), pick('批准修改', 'approve'), pick('另开一条支线试试', 'parallel')],
      }
    }
    default:
      return null
  }
}
