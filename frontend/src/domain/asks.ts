/**
 * 现在要问这个人什么。一次只显示第一件，其余排队。
 * 选项背后就是状态机的动作，这里不做任何判断以外的事。
 */
import { BOTS, spaced } from './bots'
import { JIA_WORDS, PI_NOTE, YI_REASON, canReplayNote, detectSlots } from '../replay/fakeAi'
import { MEMBERS } from './copy'
import { RERUN, anchorCost, changedAnchor, draftOf, inbox, jiaWords, nextStep, piNote, type Action } from './state'
import { closeTip, type Output } from './runs'
import { DATASET } from './stats'
import { proposals } from './memory'
import type { AppState, BotId, Card, Party, Role, Slot } from './types'

export interface Option {
  label: string
  rec?: boolean
  /** 回放时显示的进度；没有就立即生效 */
  job?: string
  run: (text: string) => Action[]
  /** 打开选数据的窗口，而不是直接执行 */
  open?: 'data'
  /** 要先写一句才能点；没写时提示这句话 */
  needs?: string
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
  /** 检查 Bot 的建议，放在问题下面 */
  tip?: string
  /** 示例原话：单独摆出来，旁边就是按钮 */
  sample?: string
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
  const cards = inbox(s, role).flatMap((c) => cardAsk(s, c) ?? [])
  // 改锚点会让结果全部作废，要先定，再谈选版本和定稿
  list.push(...cards.filter((a) => a.urgent))
  if (turn?.role === role) list.push(mainAsk(s, role))
  list.push(...cards.filter((a) => !a.urgent))
  // 自己说过要重做的步骤，改好了在这里说一声，不用去地图上改
  for (const n of s.nodes)
    if (n.owner === role && s.stale[n.id] === 'rerun' && !s.anchorStale[n.id])
      list.push({ id: `redo-${n.id}`, card: s.cards.find((c) => c.kind === 'stale' && c.nodeId === n.id && !c.change)?.id, from: 'stat', main: false, short: `「${n.title}」要重做，改好了告诉我`, q: `「${n.title}」改好了吗？`, options: [{ label: '改好了，不用再重做', done: '知道了，地图上已经更新', run: () => [{ type: 'settleStale', as: role, id: n.id }] }] })
  for (const p of proposals(s))
    if (p.to === role && !p.answer)
      list.push({
        id: p.id, from: p.bot, main: false, short: `${spaced(BOTS[p.bot].name)}想${p.into === p.bot ? '' : `让${spaced(BOTS[p.into].name)}`}记住一条，等你批准`, q: '以后都照这条做吗？',
        permit: { bot: p.bot, does: `${p.into === p.bot ? '' : `让${spaced(BOTS[p.into].name)}`}记住一条：“${p.text}”`, affects: `${BOTS[p.into].name}以后干活前都会先看这一条`, undo: `可以。在${spaced(BOTS[p.into].name)}的 memory.md 里点“忘掉”` }, more: p.why,
        options: [
          { label: '批准，记住', rec: true, done: `记住了，在${spaced(BOTS[p.into].name)}的 memory.md 里`, run: (t) => [{ type: 'memoAnswer', as: role, id: p.id, keep: true, text: t }] },
          { label: '不批准', run: () => [{ type: 'memoAnswer', as: role, id: p.id, keep: false, text: '' }] },
        ],
        input: { hint: '想改一改再记，就写在这里' },
      })
  return list
}

const RUN_JOB = '统计 Bot 派了 3 个子 Agent，正在算（播放录好的示例）'

function mainAsk(s: AppState, role: Role): Ask {
  const card = (k: Card['kind']) => s.cards.find((c) => c.kind === k && c.status !== 'done')
  const words = jiaWords(s)
  const quote = words ? [{ by: 'jia' as const, text: words.text }] : []
  switch (s.phase) {
    case 'empty':
    case 'unrecorded': {
      const say = (text: string, slots: Slot[]): Option => ({ label: '发送', job: '写作 Bot 正在写（播放录好的示例）', run: () => [{ type: 'say', as: 'jia', text, slots }] })
      return {
        id: 'say', from: 'main', main: true, q: s.phase === 'empty' ? '「结果解读」这一段，你想怎么写？' : '换一句试试？',
        more: s.phase === 'unrecorded' ? '上一句记下了，但没有录制过，写不出正文。用下面这句可以往下走。' : s.cards.some((c) => c.kind === 'anchor' && c.type === 'conflict' && c.status === 'open') ? '上一句提到的样本，要等张老师决定。你可以先换个说法往下写。' : '这是演示版，只录了下面这一句的结果。你也可以自己说，我会原样记下，但写不出正文。',
        sample: JIA_WORDS, options: [{ ...say(JIA_WORDS, detectSlots(JIA_WORDS)), label: '用这句试试', rec: true, job: '写作 Bot 派了 3 个子 Agent，正在写（播放录好的示例）' }],
        input: { hint: '也可以用你自己的话说', slots: true, submit: say },
      }
    }
    case 'blocked': {
      if (s.utest !== 'done' && role === 'jia') {
        const drafted = card('handoff')
        return {
          id: 'need-test', from: 'check', main: true, card: drafted?.id, q: '可以请乙补一份倒 U 型检验吗？',
          more: s.hypothesis ? '已标成“待检验”。正式成文前还是要补。' : '初稿说有倒 U 型关系，可是还没有检验。你的话不用改，补上检验就行。', show: { t: 'handoff' },
          permit: { bot: 'main', does: '把交接单发给乙', affects: '乙会收到一条消息。你的正文不变', undo: '发出去就不能撤回' },
          options: [
            { label: '批准，发给乙', rec: true, done: '已发给乙', run: (t) => [...(drafted ? [] : [{ type: 'draftHandoff', as: 'jia' } as const]), ...(t.trim() ? [{ type: 'editHandoff', as: 'jia', note: t } as const] : []), { type: 'sendHandoff', as: 'jia' }] },
            ...(s.hypothesis ? [] : [{ label: '先不发，标成“待检验”', run: () => [{ type: 'markHypothesis', as: 'jia' } as const] }]),
          ],
          input: { hint: '想对乙多说一句？可以不写' },
        }
      }
      if (s.utest !== 'done') {
        const h = card('handoff')
        const runTest: Action[] = [...(s.utest === 'none' ? [{ type: 'addUTest', as: 'yi' } as const] : []), { type: 'runUTest', as: 'yi' }]
        const back = { type: 'returnHandoff', as: 'yi' } as const
        const always = !!s.grants['stat-return']
        return {
          id: 'run-test', from: 'jia', main: true, card: h?.id, q: s.declined ? '你说过先不跑。现在可以跑了吗？' : '甲请你补一份倒 U 型检验。现在跑吗？', permit: { bot: 'stat', does: `用 ${DATASET.file} 跑倒 U 型检验，再算一遍核对`, affects: '多出一张表 3，原来的结果不动', undo: always ? '可以不用这个结果。你给过长期许可，跑完会直接回传' : '可以不用这个结果。没有你批准，甲看不到' }, more: `看绿色专利申请数（green_pat）怎样随数字经济指数（dig_index）变化，控制企业和年份，样本是 ${s.anchors.find((x) => x.id === 'sample')!.value}。${h?.note ? `\n甲还说：“${h.note}”` : ''}`, quotes: quote,
          options: [
            { label: '批准，开始运行', rec: true, job: RUN_JOB, run: () => [...runTest, ...(always ? [back] : [])] },
            ...(always ? [] : [{ label: '批准，以后跑完都直接回传', job: RUN_JOB, done: '已回传给甲。这条许可在统计 Bot 的 permissions.md 里，可以收回', run: () => [...runTest, { type: 'grant', as: 'yi', id: 'stat-return' } as const, back] }]),
            ...(s.declined ? [] : [{ label: '不批准，告诉甲原因', needs: '先写一句原因', done: '原因已发给甲', run: (t: string) => [{ type: 'declineRun', as: 'yi', note: t } as const] }]),
            { label: '换一份数据', open: 'data', run: () => [] },
          ],
          input: s.declined ? undefined : { hint: '不批准的话，写一句原因' },
        }
      }
      if (role === 'yi') return { id: 'return-test', from: 'stat', main: true, card: card('handoff')?.id, q: '检验支持倒 U 型。可以回传给甲吗？', more: '两套算法结果一致。', permit: { bot: 'stat', does: '把表 3 发给甲', affects: '甲能看到结果，用它更新正文', undo: '发出去就不能撤回' }, show: { t: 'table', id: 't3' }, options: [{ label: '批准，回传给甲', rec: true, done: '已回传给甲', run: () => [{ type: 'returnHandoff', as: 'yi' }] }] }
      return {
        id: 'rewrite', from: 'stat', main: true, card: card('handoffReturn')?.id, q: '检验有了。用它更新正文吗？', more: '结果支持倒 U 型，两套算法一致。', show: { t: 'table', id: 't3' },
        options: [{ label: '更新正文', rec: true, job: '写作 Bot 派了 2 个子 Agent，正在改（播放录好的示例）', run: () => [{ type: 'rewrite', as: 'jia' }] }],
      }
    }
    case 'passed': {
      // 附言只转给甲，不当成反对。另写一版只能点写明动作的那个选项
      const tell = (t: string): Action[] => (t.trim() ? [{ type: 'message', as: 'yi', to: 'jia', text: t }] : [])
      return {
        id: 'peer', from: 'write', main: true, card: card('abReview')?.id, q: '第二稿写好了，请你复核。这样写可以吗？', quotes: quote, show: { t: 'draft', id: 'v2' }, tip: closeTip(),
        options: [
          { label: '可以，送张老师定稿', done: '已送张老师', run: (t) => [...tell(t), { type: 'approveDraft', as: 'yi' }] },
          { label: `另写一版：“${YI_REASON}”`, job: '写作 Bot 正在另写一版（播放录好的示例）', run: (t) => [...tell(t), { type: 'rejudge', as: 'yi', snippet: 'conservative', to: 'default', reason: YI_REASON }] },
        ],
        input: { hint: '想跟甲说点什么？会原样转给甲，可以不写' },
      }
    }
    case 'forked': {
      const yi = s.utterances.findLast((u) => u.by === 'yi' && u.where === '改判规范')
      const pick = (choice: 'A' | 'B'): Option => ({ label: `用 ${choice} 版，${choice === 'A' ? '语气鲜明' : '语气稳妥'}`, run: (note) => [{ type: 'decide', as: 'pi', choice, note }] })
      return {
        id: 'choose', from: 'gate', main: true, card: card('abConflict')?.id, q: '甲和乙意见不同，用哪一版？', more: '两版的数据和表都一样，写作要求只差一条：语气要不要保守。正文因此有三处不同，都标了颜色。',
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
        options: [{ label: hit ? '照批注改，再送定稿' : '正文不变，送定稿', rec: true, job: hit ? '写作 Bot 正在改（播放录好的示例）' : undefined, done: '已送张老师定稿', run: () => [{ type: 'applyNote', as: 'jia' }] }],
      }
    }
    default:
      return {
        id: 'signoff', from: 'gate', main: true, card: card('signoff')?.id, q: s.held ? '你说过先不定稿。现在可以定稿了吗？' : '这一段可以定稿吗？',
        more: s.held ? '意见已经发给甲。演示版没有录制对应的改写，正文还没变。' : card('signoff')?.body, show: { t: 'draft', id: s.adopted! },
        permit: { bot: 'gate', does: '把这一段定稿', affects: '定稿以后，正文不再改', undo: '不能撤回' },
        options: [
          { label: '批准定稿', rec: true, done: '已定稿', run: () => [{ type: 'signoff', as: 'pi' }] },
          ...(s.held ? [] : [{ label: '不批准，把意见发给甲', needs: '先写一句意见', done: '意见已发给甲', run: (t: string) => [{ type: 'hold', as: 'pi', note: t } as const] }]),
        ],
        input: s.held ? undefined : { hint: '还不行的话，写下要改什么' },
      }
  }
}

/** 批准之前，先写清哪几步会作废 */
const costText = (s: AppState, c: Card) => {
  const { back, steps } = anchorCost(s, c.change!.anchor, c.change!.after)
  return back ? '这是原来的锚点。改回来以后，旧结果能接着用' : steps.length ? `这 ${steps.length} 步的结果作废，要重新算：${steps.map((n) => n.title).join('、')}。后面的步骤先停下` : '还没有步骤用到它，不影响现有结果'
}
const label = (s: AppState, c: Card) => s.anchors.find((x) => x.id === c.change!.anchor)!.label

/** 主线以外、要这个人回一句的事 */
function cardAsk(s: AppState, c: Card): Ask | null {
  const as = c.to
  const done = (text: string, result: string, rec = false): Option => ({ label: text, rec, run: () => [{ type: 'resolveCard', as, card: c.id, result }] })
  const base = { id: c.id, card: c.id, main: false }
  switch (c.kind) {
    case 'stale':
      return s.anchorStale[c.nodeId!]
        ? { ...base, from: 'pi', short: c.title, q: `${c.title}。`, more: '现有结果先别用。Bot 不会自己重做。', options: [done(RERUN, RERUN, true)] }
        : { ...base, from: 'stat', short: c.title, q: `${c.title}。要重新核对吗？`, more: 'Bot 不会自己改，由你决定。', options: [done('看过了，不用改', '看过了，不用改'), done(RERUN, RERUN)] }
    case 'anchor': {
      const pi = c.change!.anchor === 'sample' ? s.utterances.find((u) => u.by === 'pi' && u.where === '锚点确认') : undefined
      const pick = (text: string, choice: 'keep' | 'approve' | 'parallel'): Option => ({ label: text, run: () => [{ type: 'decideAnchor', as: 'pi', card: c.id, choice }] })
      return {
        ...base, urgent: true, from: c.from, q: c.type === 'conflict' ? `甲这句话里的年份和主样本对不上，要把主样本改成 ${c.change!.after}吗？` : `${MEMBERS[c.from].name}想改${label(s, c)}，批准吗？`,
        permit: { bot: 'main', does: `把${label(s, c)}从 ${c.change!.before}，改成 ${c.change!.after}`, affects: costText(s, c), undo: '可以改回来' }, more: '建议先定这件事，再看别的。', quotes: [...(pi ? [{ by: 'pi' as const, text: pi.text }] : []), { by: c.from, text: c.change!.reason }],
        options: [pick('不批准，保持原样', 'keep'), pick('批准修改', 'approve'), pick('另开一条支线试试', 'parallel')],
      }
    }
    default:
      // 主线的卡片已经由 mainAsk 提问
      return null
  }
}
