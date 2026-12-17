/**
 * 想法：默认只有自己看得到，自己点了“告诉大家”才公开。
 * 新写的给谁看，张老师可以改；只管改了以后写的，之前写的照当时说好的来。
 * 原话、名字和时间一记下就不能改。Bot 只记，不评价好不好。
 */
import { botOf, BOT_IDS, spaced } from './bots'
import { MEMBERS } from './copy'
import { freeSpot, shortTitle, type Action } from './state'
import type { AppState, BotId, Idea, IdeaView, Role } from './types'

/** 自己的 Bot：想法记在这里，别人进不来 */
export const homeOf = (r: Role): BotId => BOT_IDS.find((b) => botOf(b).owner === r) ?? 'main'
export const ideaOf = (s: AppState, id?: string) => s.ideas.find((i) => i.id === id)
/** 这个人看得到的想法。没公开的只有本人；写下时说好给张老师看的，张老师也看得到 */
export const ideasFor = (s: AppState, me: Role) => s.ideas.filter((i) => i.open || i.by === me || (me === 'pi' && i.pi && !i.dropped))
export const VIEW: Record<IdeaView, string> = { self: '只有本人看得到', pi: '本人和张老师看得到', all: '大家都看得到' }
/** 现在写一条，谁会看到。写之前就说清楚 */
export function whoSees(view: IdeaView, me: Role): string {
  if (view === 'all') return `记下就会告诉大家，收不回来。这是${me === 'pi' ? '你' : '张老师'}定的。`
  if (view === 'pi' && me !== 'pi') return `张老师也看得到，${me === 'jia' ? '乙' : '甲'}看不到。这是张老师定的。`
  return `只有你看得到，${me === 'pi' ? '甲和乙' : '张老师'}也看不到。`
}
/** 写在输入框旁边的短说法。不能省：同学看着它才放心写，见 IDEA_INTENT.md */
export const seenBy = (view: IdeaView, me: Role) => (view === 'all' ? '大家都看得到，收不回来' : view === 'pi' && me !== 'pi' ? '你和张老师看得到' : '只有你看得到')
export const REPLY = { like: '支持', add: '补充', ask: '有疑问' } as const

/** “我有个想法：……”。返回想法原话；只说了开头返回空字；不是这个意思返回 null */
export function toIdea(t: string): string | null {
  const m = t.trim().match(/^(?:(?:orchestrator|writer|analyst|verifier|gate|总管|(?:写作|统计|检查|把关)\s*bot)[，,：:\s]*)?(?:我)?(?:刚刚?|又|突然|忽然|其实|这里)*(?:(?:有|冒出)了?(?:一?个|点|些)?[^，,。：:\s]{0,8}?(?:想法|点子|灵感|主意)|想到了?(?:一?个|些)?[^，,。：:\s]{0,6}?(?:想法|点子|主意)?)([：:，,\s]*)(.*)$/is)
  if (!m || (m[2] && !m[1])) return null
  // 用问句说的想法也算；只有“你有想法吗”这种没分隔的才是在提问
  if (!(m[1] && m[2]) && /[？?]$|[吗呢]$/.test(t.trim())) return null
  return m[2].trim()
}
/** 提到了想法，但听不准是不是要私下记。先问一句，不能直接当写作要求发给大家 */
export const maybeIdea = (t: string) => toIdea(t) === null && /想法|点子|灵感|主意/.test(t)
const same = (a: string, b: string) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '')
/** 为什么不能记；能记返回 null */
export function ideaWhyNot(s: AppState, as: Role, text: string): string | null {
  if (!/[\p{L}\p{N}]/u.test(text)) return '说说看，写在“我有个想法：”后面。'
  const had = s.ideas.find((i) => i.by === as && same(i.text, text))
  return had ? (had.dropped ? '这条你之前不要了，在“想法”页最下面可以捡回来。' : '这个想法已经记着了。') : null
}

export type IdeaAction =
  | { type: 'ideaAdd'; as: Role; text: string }
  /** idea：连了服务器时带上原话，别人那里还没有 */
  | { type: 'ideaShare'; as: Role; id: string; idea?: { text: string; at: string } }
  | { type: 'ideaDrop'; as: Role; id: string }
  | { type: 'ideaKeep'; as: Role; id: string }
  | { type: 'ideaReply'; as: Role; id: string; kind: keyof typeof REPLY; text: string }
  | { type: 'ideaTry'; as: Role; id: string }
  | { type: 'ideaView'; as: Role; view: IdeaView }
export const isIdeaAction = (a: Action): a is IdeaAction => a.type.startsWith('idea')

/** s 已经是副本，直接改。返回 false 表示不合法 */
export function applyIdea(s: AppState, a: IdeaAction): boolean {
  const log = (title: string, quote: string, node = 'ideas') => s.trace.push({ id: `t${++s.seq}`, node, kind: 'decide', branch: 'A', by: a.as, title, detail: '', quote, at: s.now })
  const share = (i: Idea) => {
    i.open = { at: s.now, seq: ++s.seq }
    i.nodeId = `n${++s.seq}`
    s.nodes.push({ id: i.nodeId, title: shortTitle(i.text), zone: 'explore', owner: i.by, ...freeSpot(s, 'explore'), idea: i.id })
    s.edges.push({ id: `e${++s.seq}`, source: i.nodeId, target: 'anchors' })
    log('把一个想法告诉了大家', i.text, i.nodeId)
  }
  if (a.type === 'ideaAdd') {
    const text = a.text.trim()
    if (ideaWhyNot(s, a.as, text)) return false
    // 没公开之前，过程追溯里也不留，免得别人看到
    const i: Idea = { id: `i${++s.seq}${/^[0-9]+$/.test(a.as) ? '-' + a.as : ''}`, by: a.as, text, at: s.now, replies: [], ...(s.ideaView === 'pi' && a.as !== 'pi' && { pi: true }) }
    s.ideas.push(i)
    if (s.ideaView === 'all') share(i)
    return true
  }
  if (a.type === 'ideaView') {
    if (a.as !== 'pi' || a.view === s.ideaView) return false
    s.ideaView = a.view
    // 改了就告诉甲和乙，不能悄悄改
    for (const to of ['jia', 'yi'] as Role[]) s.messages.push({ id: `m${++s.seq}`, from: 'pi', to, text: `我改了一个设置：以后新写的想法，${{ self: '只有写的人自己看得到，我也看不到', pi: '写的人和我看得到，另一位同学看不到', all: '一记下大家就都看得到' }[a.view]}。之前写的不变。`, at: s.now })
    log('改了新想法给谁看', VIEW[a.view])
    return true
  }
  if (a.type === 'ideaShare' && a.idea && !ideaOf(s, a.id)) s.ideas.push({ id: a.id, by: a.as, ...a.idea, replies: [] })
  const i = ideaOf(s, a.id)
  if (!i) return false
  const mine = i.by === a.as
  switch (a.type) {
    case 'ideaDrop':
    case 'ideaKeep':
      if (!mine || i.open || !!i.dropped === (a.type === 'ideaDrop')) return false
      i.dropped = a.type === 'ideaDrop' || undefined
      return true
    case 'ideaShare': {
      if (!mine || i.open || i.dropped) return false
      share(i)
      return true
    }
    case 'ideaReply': {
      const text = a.text.trim()
      if (mine || !i.open || (a.kind !== 'like' && !text) || (a.kind === 'like' && i.replies.some((r) => r.by === a.as && r.kind === 'like'))) return false
      i.replies.push({ by: a.as, kind: a.kind, text: a.kind === 'like' ? '' : text, at: s.now, seq: ++s.seq })
      return true
    }
    case 'ideaTry': {
      // 张老师说试试看，想法就变成正式的一步，名字一直留着
      const n = s.nodes.find((x) => x.id === i.nodeId)
      if (a.as !== 'pi' || mine || !i.open || i.tried || !n) return false
      i.tried = { at: s.now, seq: ++s.seq }
      Object.assign(n, { zone: 'verify', reviewer: i.by === 'jia' ? 'yi' : 'jia', ...freeSpot(s) })
      s.edges = s.edges.filter((e) => e.source !== n.id && e.target !== n.id)
      log(`说试试看：${MEMBERS[i.by].name}的想法`, i.text, n.id)
      return true
    }
  }
}
/** 记下以后 Bot 怎么回。不评价好不好 */
export const ideaNoted = (as: Role, view: IdeaView) =>
  `记下了，原话、名字和时间都留着。${view === 'all' ? `按${as === 'pi' ? '你' : '张老师'}的设置，已经告诉大家了。` : `${view === 'pi' && as !== 'pi' ? '按张老师的设置，现在你和张老师看得到。' : '现在只有你看得到。'}想好了，在${spaced(botOf(homeOf(as)).name)}的“想法”里点“告诉大家”。`}好不好由你们定，我不评价。`
