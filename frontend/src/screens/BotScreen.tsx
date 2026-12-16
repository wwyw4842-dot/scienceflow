import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { UNKNOWN, answer, isQuestion } from '../domain/answer'
import { askAgent } from '../askRemote'
import { asks } from '../domain/asks'
import { BOTS, jobOf, spaced } from '../domain/bots'
import { plainText } from '../domain/checks'
import { MEMBERS } from '../domain/copy'
import { partyName } from '../domain/feed'
import { homeOf, ideaWhyNot, maybeIdea, toIdea, whoSees } from '../domain/ideas'
import { toRemember } from '../domain/memory'
import { plan } from '../domain/plan'
import { digest, orderOf, type Output, type Run } from '../domain/runs'
import { changedAnchor, currentDraft, nextStep } from '../domain/state'
import type { AppState, BotId, IdeaView, Party, Role, Slot } from '../domain/types'
import { detectAnchorConflict, detectAnchorWish, detectSlots } from '../replay/fakeAi'
import { useLive, useRuns, useStore } from '../store'
import { AskCard, SmallAsk, useOption } from '../ui/AskCard'
import { BotFiles } from '../ui/BotFiles'
import { Icon } from '../ui/Icon'
import { Hint, Ideas } from '../ui/Ideas'
import { LiveJob } from '../ui/Live'
import { ProposeAnchor, type Wish } from '../ui/ProposeAnchor'
import { SubChat } from '../ui/Subs'
import { Team } from '../ui/Team'
import { Avatar } from '../ui/bits'
import { OutputView, RunView } from '../ui/blocks'

type Line = { id: string; order: number } & ({ t: 'said'; by: Party; text: string; at: string; about?: string } | { t: 'did'; by: Role; text: string; at: string } | { t: 'run'; r: Run })

/** 总管的聊天：课题组三个人看到的是同一条故事线 */
function story(s: AppState, role: Role, list: Run[]): Line[] {
  const out: Line[] = []
  for (const u of s.utterances)
    if (['结果解读与成文', '改判规范', '冲突裁决'].includes(u.where) || u.where.endsWith('变更提议'))
      out.push({ id: u.id, order: orderOf(u.id), t: 'said', by: u.by, text: u.text, at: u.at, about: u.where.endsWith('变更提议') ? `提议改${u.where.replace('变更提议', '')}，理由是` : undefined })
  for (const e of s.trace)
    if (['interpret', 'anchors'].includes(e.node) && e.by && (e.kind === 'decide' || e.kind === 'final'))
      out.push({ id: e.id, order: orderOf(e.id), t: 'did', by: e.by, text: e.title.replace(/^(张老师|乙)/, '') + (e.quote ? `：“${e.quote}”` : ''), at: e.at })
  for (const r of list) if (orderOf('c10') < r.order) out.push({ id: r.id, order: r.order, t: 'run', r })
  return [...out, ...private_(s, 'main', role)].sort((a, b) => a.order - b.order)
}
/** 自己和这个 Bot 的问答，只有自己看得到 */
const private_ = (s: AppState, bot: BotId, role: Role): Line[] =>
  s.messages.filter((m) => (m.from === role && m.to === bot) || (m.from === bot && m.to === role)).map((m) => ({ id: m.id, order: orderOf(m.id), t: 'said', by: m.from, text: m.text, at: m.at }))

/** 这几样在故事线里直接摊开。正在问的那件事已经带着内容，就不再重复一遍 */
const SHOW_OUT = new Set(['r-w-v1', 'r-w-v2', 'r-w-v3', 'r-g-pair'])
const same = (a?: Output, b?: Output) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b)

export function BotScreen({ id }: { id: BotId }) {
  const { s, role, route, go, job, setRole } = useStore()
  const files = route.sub === 'files'
  const main = id === 'main'
  const planning = main && route.sub === 'plan'
  const team = route.sub === 'team'
  // “想法”只在自己的 Bot 里有，别人点进来看不到这一页
  const own = BOTS[id].owner === role
  const thinking = own && !!route.sub?.startsWith('ideas')
  const queue = useMemo(() => asks(s, role), [s, role])
  // 主线的问题，也出现在干这活的 Bot 那里（只有它的主人看得到）
  const ask = queue.find((a) => (main ? a.main || a.urgent : a.main && WHERE[a.id] === id && BOTS[id].owner === role))
  const small = main ? queue.filter((a) => a !== ask) : []
  const turn = nextStep(s)
  const list = useRuns()
  const lines = useMemo<Line[]>(() => (main ? story(s, role, list) : [...list.filter((r) => r.bot === id).map((r) => ({ id: r.id, order: r.order, t: 'run' as const, r })), ...private_(s, id, role)].sort((a, b) => a.order - b.order)), [s, role, id, main, list])
  const log = useRef<HTMLDivElement>(null)
  const busy = !!job
  const tail = lines.at(-1)?.id
  // 最新一稿直接摊开，旧稿收起。定稿后正文在最下面单独显示，这里都收起
  const lastOut = s.phase === 'final' ? undefined : lines.findLast((l) => l.t === 'run' && SHOW_OUT.has(l.r.id))?.id
  useEffect(() => {
    const el = log.current
    if (!el) return
    // 滚到底；但问题比屏幕还高时，从问题的第一行开始看。刚问过 Bot 时，先看到它的回答
    const q = el.querySelector<HTMLElement>(tail?.startsWith('m') ? '.fresh' : '.ask')
    const bottom = el.scrollHeight - el.clientHeight
    el.scrollTo({ top: q && !busy ? Math.min(bottom, q.offsetTop - el.offsetTop - 14) : bottom })
  }, [tail, ask?.id, busy, files, planning, team, thinking])
  // 放过程时，人在底部才跟着往下走；往上翻着看，就不打扰
  const steps = useLive().length
  useEffect(() => {
    const el = log.current
    if (el && busy && el.scrollHeight - el.scrollTop - el.clientHeight < 420) el.scrollTo({ top: el.scrollHeight })
  }, [steps, busy])
  const doneSmall = small.length > 0
  if (route.sub?.startsWith('sub-')) return <SubChat bot={id} id={route.sub.slice(4)} />

  return (
    <div className="chat">
      <div className="tabs" role="group" aria-label="看什么">
        <button className={files || planning || team || thinking ? '' : 'on'} aria-pressed={!files && !planning && !team && !thinking} onClick={() => go(`bot/${id}`)}>聊天</button>
        {main && <button className={planning ? 'on' : ''} aria-pressed={planning} onClick={() => go('bot/main/plan')}>计划</button>}
        {own && <button className={thinking ? 'on' : ''} aria-pressed={thinking} onClick={() => go(`bot/${id}/ideas`)}>想法</button>}
        <button className={team ? 'on' : ''} aria-pressed={team} onClick={() => go(`bot/${id}/team`)}>小组协作</button>
        <button className={files ? 'on' : ''} aria-pressed={files} onClick={() => go(`bot/${id}/files`)}>档案</button>
      </div>
      {files ? <div className="files-w"><BotFiles id={id} /></div> : planning ? <div className="files-w"><Plan /></div> : thinking ? <div className="files-w"><Ideas at={route.sub?.slice(6)} /></div> : team ? <div className="files-w"><Team id={id} /></div> : (
        <>
          <div className="log" ref={log}>
            <div className="log-in">
              <Said by={id}>{main ? intro(role, turn?.role === role) : hello(id, role, lines.length > 0, s.ideaView)}</Said>
              {main && role === 'pi' && <Digest />}
              {lines.map((l) => <LineView key={l.id} l={l} main={main} me={role} asked={ask?.show} fold={l.id !== lastOut} fresh={l.id === lines.at(-2)?.id && l.id.startsWith('m')} />)}
              {job && <LiveJob job={job} only={main ? undefined : id} />}
              {main && !job && !ask && s.phase === 'final' && <Final />}
              {main && !job && !ask && (
                <div className="idle">
                  <p>{turn ? `论文这边在等${MEMBERS[turn.role].name}${turn.text}。` : changedAnchor(s) ? '锚点改过了，论文这边先停下，等张老师决定。' : '这一段已经定稿。'}{doneSmall ? (turn ? '等的时候，这几件可以先看：' : '另外还有几件：') : turn ? '没有要你决定的事。' : ''}</p>
                  {turn && <button className="btn pri" onClick={() => setRole(turn.role)}>切到{MEMBERS[turn.role].name}继续</button>}
                </div>
              )}
              {!job && ask && <AskCard key={ask.id + s.phase + s.held} ask={ask} />}
              {main && !job && !ask && small.map((a) => <SmallAsk key={a.id} ask={a} />)}
              {main && !job && ask && doneSmall && <button className="link more" onClick={() => go(`msg/${small[0].from}`)}>另外还有 {small.length} 件等你回，在消息里</button>}
            </div>
          </div>
          <Composer id={id} ask={ask} />
        </>
      )}
    </div>
  )
}

/** 主线问题对应的 Bot */
const WHERE: Record<string, BotId> = { say: 'write', rewrite: 'write', 'apply-note': 'write', 'run-test': 'stat', 'return-test': 'stat', choose: 'gate', signoff: 'gate' }

const intro = (role: Role, turn: boolean) =>
  role === 'jia' ? '你现在是甲，负责写论文。你说这一段怎么写，我安排别的 Bot 去做，做完告诉你。轮到乙或张老师时，我会请你切过去。'
    : `你现在是${MEMBERS[role].name}。${turn ? '有一件事要你决定，在下面。' : '需要你决定的事，我会放在这里，点选项就行。'}也可以问我进度和结果。`
const hello = (id: BotId, role: Role, any: boolean, view: IdeaView) => {
  const o = BOTS[id].owner
  return `${jobOf(id, role)}。${o && o !== role ? `我归${MEMBERS[o].name}管，你可以看我做了什么，也可以问我。${MEMBERS[o].name}私下跟我说的，你看不到；你问我的，别人也看不到。` : `${o ? `你跟我说的话只有你看得到。你现在写的想法，${whoSees(view, role)}` : ''}${any ? '' : '我还没有做过事。'}`}`
}

/** 总管排的先后：谁在做，谁在等，等什么 */
function Plan() {
  const { s, role } = useStore()
  const doing = useLive().length > 0
  return (
    <div className="files">
      <ol className="plan-l">
        {plan(s, role).map((x) => (doing && x.state === 'now' ? { ...x, note: '正在做' } : x)).map((x, i) => (
          <li key={x.what} className={x.state} aria-current={x.state === 'now' ? 'step' : undefined}>
            <i>{x.state === 'done' ? '✓' : x.state === 'skip' ? '–' : i + 1}</i>
            <Avatar who={x.who} size="sm" />
            <span><b>{x.what}</b><em>{x.who === role ? '你' : partyName(x.who)}</em></span>
            <span className="plan-n">{x.note}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Digest() {
  const { s } = useStore()
  return <div className="out digest"><div className="out-h"><span><Avatar who="gate" size="sm" />这周有什么变化</span></div><ul>{digest(s, 'pi').map((x) => <li key={x.text}><time>{x.at}</time>{x.text}</li>)}</ul></div>
}

function Final() {
  const { s, notify } = useStore()
  const d = currentDraft(s)!
  const copy = () => navigator.clipboard.writeText(plainText(d.segs)).then(() => notify('已复制'), () => notify('浏览器不让复制，请手动选中'))
  return <div className="final"><OutputView out={{ t: 'draft', id: d.id }} /><button className="btn pri" onClick={copy}>复制这一段</button></div>
}

function Said({ by, children, at }: { by: Party; children: ReactNode; at?: string }) {
  return <div className="said"><Avatar who={by} size="sm" /><div className="said-b"><div className="words">{children}</div>{at && <time>{at}</time>}</div></div>
}

function LineView({ l, main, me, asked, fold, fresh }: { l: Line; main: boolean; me: Role; asked?: Output; fold?: boolean; fresh?: boolean }) {
  switch (l.t) {
    case 'said':
      return l.by === me ? <div className={fresh ? 'mine fresh' : 'mine'}>{l.about && <b className="nm">{l.about}</b>}<div className="words">{l.text}</div><time>{l.at}</time></div> : <Said by={l.by} at={l.at}>{l.by in MEMBERS && <b className="nm">{MEMBERS[l.by as Role].name}{l.about}</b>}{l.text}</Said>
    case 'did':
      return <div className="did"><Avatar who={l.by} size="sm" />{l.by === me ? '你' : MEMBERS[l.by].name}{l.text}<time>{l.at}</time></div>
    case 'run':
      {
      const show = l.r.out && (!main || SHOW_OUT.has(l.r.id)) && !same(l.r.out, asked)
      return <><RunView r={l.r} chat={main} />{show && (fold && main ? <details className="old"><summary>看{l.r.out!.t === 'pair' ? '两版' : '这一稿'}<Icon name="down" small /></summary><OutputView out={l.r.out!} why /></details> : <OutputView out={l.r.out!} why />)}</>
    }
  }
}

/** 在私人聊天里写的话，想当写作要求时带去总管那里。不落存档，用一次就清掉 */
let draft = ''
const leaveDraft = (t: string) => { draft = t }
const takeDraft = () => { const t = draft; draft = ''; return t }

/** 底部输入框：轮到你说想法或理由时，发出去就生效；其余时候是向 Bot 提问 */
function Composer({ id, ask }: { id: BotId; ask?: ReturnType<typeof asks>[number] }) {
  const { s, role, act, job, notify } = useStore()
  const run = useOption()
  const [text, setText] = useState(() => (id === 'main' ? takeDraft() : ''))
  const [dropped, setDropped] = useState<string[]>([])
  const [weak, setWeak] = useState(false)
  const { go, route } = useStore()
  // 自己的 Bot 是私人聊天：在那里打的字只当私聊。写作要求大家都看得到，只能在总管这里说
  const submit = id === 'main' ? ask?.input?.submit : undefined
  const asPublic = id !== 'main' && !!ask?.input?.submit
  // 锚点只能在总管这里改：甲、乙提议，张老师直接改。地图上的“去总管那里提议”也会带着是哪个锚点跳过来
  const propose = id === 'main'
  const [wish, setWish] = useState<Wish | null>(null)
  const linked = propose && route.sub?.startsWith('anchor') ? ((s.anchors.find((a) => `anchor-${a.id}` === route.sub)?.id ?? 'sample')) : null
  const open = wish ?? (linked && { id: linked })
  const asking = isQuestion(text) || !!toRemember(text) || toIdea(text) !== null
  /** 没听出是要求还是提问，先问清楚，不乱记成原话 */
  const [unsure, setUnsure] = useState<'ask' | 'idea' | 'anchor' | null>(null)
  const note = () => {
    const words = toIdea(text) || text.trim()
    const no = ideaWhyNot(s, role, words)
    if (no) return notify(no)
    // 用聊天的方式记，Bot 会回一句谁看得到
    if (toIdea(text)) return chat()
    if (act({ type: 'ideaAdd', as: role, text: words })) { clear(); notify(s.ideaView === 'all' ? '记下了，也告诉大家了' : '记成想法了') }
  }
  const slots: Slot[] = submit && ask?.input?.slots && !asking ? detectSlots(text).filter((x) => !dropped.includes(x.id)).map((x) => (x.id === 'strength' && weak ? { ...x, value: x.value === '强' ? '弱' : '强' } : x)) : []
  const clash = submit && ask?.input?.slots && !asking ? detectAnchorConflict(text, s.anchors) : null
  const clear = () => { setText(''); setDropped([]); setWeak(false); setUnsure(null) }
  // 发出去就清空，放过程的时候可以接着写别的
  const say = () => { const words = toIdea(text) || text; run(submit!(words, slots), words); clear() }
  const chat = () => {
    // 每个 Bot 的每一句都走真 Agent：先占位一句，查完库再追加真回答
    if (act({ type: 'chat', as: role, bot: id, text, reply: '收到，我查一下系统里的真实数据，稍等。' })) {
      askAgent(id, role, text,
        (r) => act({ type: 'chatAppend', as: role, bot: id, text: r }),
        () => act({ type: 'chatAppend', as: role, bot: id, text: '连不上后端，我查不了库。把 php artisan serve 起起来再问我一次。' }))
      clear()
    }
  }
  const send = () => {
    if (!text.trim() || job) return
    // 提到“想法”又听不准的，先问清楚，不能直接发给大家
    if (submit && (toIdea(text) || (!asking && maybeIdea(text)))) return setUnsure('idea')
    if (submit && !asking && (slots.length > 0 || clash)) return say()
    const want = propose && !asking ? detectAnchorWish(text, s.anchors) : null
    // 轮到甲说怎么写时，也可能只是提到锚点，先问清楚，不直接弹窗
    if (want && submit) return setUnsure('anchor')
    if (want) return setWish({ ...want, reason: text })
    if (submit && !asking && answer(id, text, s, role).startsWith(UNKNOWN)) return setUnsure('ask')
    chat()
  }
  return (
    <>
    <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
      {slots.length > 0 && (
        <div className="slots">我听出来的要求：
          {slots.map((x) => (
            <span key={x.id} className="slot">
              {x.id === 'strength' ? <button type="button" aria-label={`把${x.label}改为${x.value === '强' ? '弱' : '强'}`} onClick={() => setWeak(!weak)}>{x.label}：<u>{x.value}</u></button> : `${x.label}：${x.value}`}
              <button type="button" aria-label={`去掉 ${x.label}`} onClick={() => setDropped([...dropped, x.id])}>×</button>
            </span>
          ))}
        </div>
      )}
      <Hint text={text} bot={id} />
      {slots.length > 0 && !clash && <p className="mut" role="status">发出去就是写作要求，张老师和{role === 'jia' ? '乙' : '甲'}都看得到。</p>}
      {asPublic && !asking && detectSlots(text).length > 0 && <p className="mut" role="status">在这里说，只有你看得到。想当成写作要求，<button type="button" className="link" onClick={() => { leaveDraft(text); go('bot/main') }}>拿去总管那里说</button></p>}
      {clash && <p className="warn-t">这句话和主样本（{clash.before}）对不上。发出去以后，我会先问张老师，锚点不变。</p>}
      {unsure && <div className="unsure" role="status">{unsure === 'idea' ? '先记成你自己的想法，还是这一段就这么写？写作要求大家都看得到。' : unsure === 'anchor' ? '是想改锚点，还是这一段的写作要求？写作要求大家都看得到。' : '这句是写作要求，还是在问我？写作要求大家都看得到。'}{unsure === 'anchor' && <button type="button" className="btn sec" onClick={() => { const w = detectAnchorWish(text, s.anchors); if (w) setWish({ ...w, reason: text }) }}>想改锚点</button>}{unsure === 'idea' && <button type="button" className="btn sec" onClick={note}>是想法，{s.ideaView === 'self' ? '只给自己看' : '记下来'}</button>}<button type="button" className="btn sec" onClick={say}>写作要求，记下来</button><button type="button" className="btn sec" onClick={chat}>只是问一句</button></div>}
      {propose && <div className="comp-opt"><button type="button" className="link" onClick={() => setWish({ id: 'sample' })}>{role === 'pi' ? '改锚点' : '提议改锚点'}</button><button type="button" className="link" onClick={() => go(`bot/${homeOf(role)}/ideas`)}>说个想法</button></div>}
      <div className="comp-row">
        <textarea rows={1} aria-label={submit ? ask!.input!.hint : `问${spaced(BOTS[id].name)}一句`} placeholder={submit ? `${ask!.input!.hint}` : `问${spaced(BOTS[id].name)}一句，比如“${EG[id]}”`} value={text} onChange={(e) => { setText(e.target.value); setDropped([]); setWeak(false); setUnsure(null) }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <button className="send" aria-label="发送" disabled={!text.trim() || !!job}><Icon name="send" /></button>
      </div>
    </form>
    {open && <ProposeAnchor key={open.id} wish={open} onClose={(sent) => { if (sent && wish?.reason) clear(); setWish(null); if (linked) go('bot/main') }} />}
    </>
  )
}
const EG: Record<BotId, string> = { main: '现在到哪一步了？', write: '用了哪些规范？', stat: '拐点是多少？', check: '哪条红线没过？', gate: '两版差在哪里？' }
