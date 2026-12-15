/**
 * 现在要问这个人什么。一次只显示第一件，其余排队。
 * 选项背后就是状态机的动作，这里不做任何判断以外的事。
 */
import { JIA_WORDS, PI_NOTE, YI_REASON, canReplayNote, detectSlots } from '../replay/fakeAi'
import { SNIPPETS } from './copy'
import { RERUN, changedAnchor, draftOf, inbox, jiaWords, nextStep, piNote, type Action } from './state'
import type { Output } from './runs'
import type { AppState, Card, Party, Role, Slot } from './types'

export interface Option {
  label: string
  rec?: boolean
  /** 回放时显示的进度；没有就立即生效 */
  job?: string
  run: (text: string) => Action[]
  /** 打开选数据的窗口，而不是直接执行 */
  open?: 'data'
  done?: string
}
export interface Ask {
  id: string
  /** 谁来问的：人，或某个 Bot */
  from: Party
  main: boolean
  q: string
  more?: string
  quotes?: { by: Role; text: string }[]
  show?: Output
  options: Option[]
  /** 可以自己写一句。submit 存在时，回车就提交；不存在时，文字随选项一起交 */
  input?: { hint: string; sample?: string; slots?: boolean; warn?: (text: string) => string | null; submit?: (text: string, slots: Slot[]) => Option }
  card?: string
}

export function asks(s: AppState, role: Role): Ask[] {
  const turn = nextStep(s)
  const list: Ask[] = []
  const paused = changedAnchor(s)
  if (paused && role === 'pi')
    list.push({
      id: 'paused', from: 'main', main: true, q: `${paused.label}改过了，现有结果不能再用。要改回来吗？`, more: '现有结果是按原来的锚点录制的。离线版没有新锚点的结果，所以后面的步骤先停下了。',
      options: [{ label: '改回原来的锚点', rec: true, run: () => [{ type: 'restoreAnchors', as: 'pi' }] }],
    })
  if (turn?.role === role) list.push(mainAsk(s, role))
  for (const c of inbox(s, role)) {
    const a = cardAsk(s, c)
    if (a) list.push(a)
  }
  return list
}

function mainAsk(s: AppState, role: Role): Ask {
  const card = (k: Card['kind']) => s.cards.find((c) => c.kind === k && c.status !== 'done')
  const words = jiaWords(s)
  const quote = words ? [{ by: 'jia' as const, text: words.text }] : []
  switch (s.phase) {
    case 'empty':
    case 'unrecorded': {
      const say = (text: string, slots: Slot[]): Option => ({ label: '发送', job: '写作 Bot 正在写', run: () => [{ type: 'say', as: 'jia', text, slots }] })
      return {
        id: 'say', from: 'main', main: true, q: s.phase === 'empty' ? '「结果解读」这一段，你想怎么写？' : '换一句试试？', more: s.phase === 'unrecorded' ? '上一句没有录制过，写不出正文。离线版只录了下面这句。' : undefined,
        options: [{ ...say(JIA_WORDS, detectSlots(JIA_WORDS)), label: `“${JIA_WORDS}”` }],
        input: { hint: '用你自己的话说，一个字都不会改', slots: true, submit: say },
      }
    }
    case 'blocked': {
      if (s.utest !== 'done' && role === 'jia') {
        const drafted = card('handoff')
        return {
          id: 'need-test', from: 'check', main: true, card: drafted?.id, q: '要请乙补一份倒 U 型检验吗？',
          more: s.hypothesis ? '已标成“待检验”。正式成文前还是要补。' : '初稿说有倒 U 型关系，可是还没有检验。你的话不用改，补上检验就行。', show: { t: 'handoff' },
          options: [
            { label: '发给乙', rec: true, done: '已发给乙', run: (t) => [...(drafted ? [] : [{ type: 'draftHandoff', as: 'jia' } as const]), ...(t.trim() ? [{ type: 'editHandoff', as: 'jia', note: t } as const] : []), { type: 'sendHandoff', as: 'jia' }] },
            ...(s.hypothesis ? [] : [{ label: '先标成“待检验”', run: () => [{ type: 'markHypothesis', as: 'jia' } as const] }]),
          ],
          input: { hint: '想对乙多说一句？可以不写' },
        }
      }
      if (s.utest !== 'done') {
        const h = card('handoff')
        return {
          id: 'run-test', from: 'jia', main: true, card: h?.id, q: '甲请你补一份倒 U 型检验。现在跑吗？', more: h?.note ? `甲还说：“${h.note}”` : '数据和变量都按锚点准备好了。', quotes: quote,
          options: [
            { label: '运行', rec: true, job: '统计 Bot 正在算', run: () => [...(s.utest === 'none' ? [{ type: 'addUTest', as: 'yi' } as const] : []), { type: 'runUTest', as: 'yi' }] },
            { label: '换一份数据', open: 'data', run: () => [] },
          ],
        }
      }
      if (role === 'yi') return { id: 'return-test', from: 'stat', main: true, card: card('handoff')?.id, q: '检验支持倒 U 型。回传给甲吗？', more: '两套算法结果一致。', show: { t: 'table', id: 't3' }, options: [{ label: '回传给甲', rec: true, done: '已回传给甲', run: () => [{ type: 'returnHandoff', as: 'yi' }] }] }
      return {
        id: 'rewrite', from: 'stat', main: true, card: card('handoffReturn')?.id, q: '检验有了。用它更新正文吗？', more: '结果支持倒 U 型，两套算法一致。', show: { t: 'table', id: 't3' },
        options: [{ label: '更新正文', rec: true, job: '写作 Bot 正在改', run: () => [{ type: 'rewrite', as: 'jia' }] }],
      }
    }
    case 'passed': {
      const rejudge = (reason: string): Option => ({ label: '另写一版', job: '写作 Bot 正在另写一版', run: () => [{ type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason }] })
      return {
        id: 'peer', from: 'jia', main: true, card: card('abReview')?.id, q: '请你看一遍第二稿，这样写可以吗？', quotes: quote, show: { t: 'draft', id: 'v2' },
        options: [{ label: '可以，送张老师定稿', job: undefined, done: '已送张老师', run: () => [{ type: 'approveDraft', as: 'yi' }] }, { ...rejudge(YI_REASON), label: `${YI_REASON}` }],
        input: { hint: '觉得语气太满？写下理由，会另写一版', submit: (t) => rejudge(t) },
      }
    }
    case 'forked': {
      const yi = s.utterances.findLast((u) => u.by === 'yi' && u.where === '改判规范')
      const pick = (choice: 'A' | 'B'): Option => ({ label: `用 ${choice} 版，${choice === 'A' ? '语气鲜明' : '语气稳妥'}`, run: (note) => [{ type: 'decide', as: 'pi', choice, note }] })
      return {
        id: 'choose', from: 'gate', main: true, card: card('abConflict')?.id, q: '甲和乙意见不同，用哪一版？', more: `两版只差一处：「${SNIPPETS.conservative.name}」用不用。数据和表都一样。`,
        quotes: [...quote, ...(yi ? [{ by: 'yi' as const, text: yi.text }] : [])], show: { t: 'pair' }, options: [pick('A'), pick('B')],
        input: { hint: '想补一句批注就写在这里，可以不写', sample: PI_NOTE, warn: (t) => (t.trim() && !canReplayNote(t, 'A') ? '这条批注会保存，但没有录制对应的改写，正文不会变。' : null) },
      }
    }
    case 'decided': {
      const note = piNote(s)!
      const branch = draftOf(s, s.adopted)!.branch
      const hit = canReplayNote(note.text, branch)
      return {
        id: 'apply-note', from: 'pi', main: true, card: card('applyNote')?.id, q: hit ? `张老师用 ${branch} 版，还写了批注。照着改吗？` : `张老师用 ${branch} 版，还写了批注。`, more: hit ? undefined : '这条批注没有录制对应的改写，正文不会变。定稿时会告诉张老师。', quotes: [{ by: 'pi', text: note.text }],
        options: [{ label: hit ? '照批注改，再送定稿' : '正文不变，送定稿', rec: true, job: hit ? '写作 Bot 正在改' : undefined, done: '已送张老师定稿', run: () => [{ type: 'applyNote', as: 'jia' }] }],
      }
    }
    default:
      return { id: 'signoff', from: 'gate', main: true, card: card('signoff')?.id, q: '这一段可以定稿吗？', more: card('signoff')?.body, show: { t: 'draft', id: s.adopted! }, options: [{ label: '定稿', rec: true, done: '已定稿', run: () => [{ type: 'signoff', as: 'pi' }] }] }
  }
}

/** 主线以外、要这个人回一句的事 */
function cardAsk(s: AppState, c: Card): Ask | null {
  const as = c.to
  const done = (label: string, result: string, rec = false): Option => ({ label, rec, run: () => [{ type: 'resolveCard', as, card: c.id, result }] })
  const base = { id: c.id, card: c.id, main: false }
  switch (c.kind) {
    case 'relay': {
      const u = s.utterances.find((x) => x.id === c.utteranceId)!
      return { ...base, from: c.from, q: '我替你记了一句话，是你说的吗？', more: '你确认以后才算数。', quotes: [{ by: u.by, text: u.text }], options: [done('是我说的', '已确认', true), done('不是我的原话', '不是原话，未生效')] }
    }
    case 'override':
      return { ...base, from: 'write', q: `甲要求语气鲜明，所以这次没用「${SNIPPETS.conservative.name}」。`, more: '告诉你一声。之后复核时，你可以要求改回来。', options: [done('知道了', '已知悉', true)] }
    case 'stale':
      return s.anchorStale[c.nodeId!]
        ? { ...base, from: 'pi', q: `${c.title}。`, more: '现有结果用的还是旧锚点，不会自动重跑。', options: [done(RERUN, RERUN, true)] }
        : { ...base, from: 'stat', q: `${c.title}。要重跑吗？`, more: '我不会自己重跑，由你决定。', options: [done('核对过，不用重跑', '核对过，不用重跑'), done(RERUN, RERUN)] }
    case 'anchor': {
      const pi = c.change!.anchor === 'sample' ? s.utterances.find((u) => u.by === 'pi' && u.where === '锚点确认') : undefined
      const pick = (label: string, choice: 'keep' | 'approve' | 'parallel'): Option => ({ label, run: () => [{ type: 'decideAnchor', as: 'pi', card: c.id, choice }] })
      return {
        ...base, from: c.from, q: `${c.title}，可以吗？`, more: '批准后，用旧锚点算的结果都不能再用，后面的步骤会停下。', quotes: [...(pi ? [{ by: 'pi' as const, text: pi.text }] : []), { by: c.from, text: c.change!.reason }],
        options: [pick('不改', 'keep'), pick('批准修改', 'approve'), pick('另开一条支线试试', 'parallel')],
      }
    }
    default:
      // 主线的卡片已经由 mainAsk 提问
      return null
  }
}
