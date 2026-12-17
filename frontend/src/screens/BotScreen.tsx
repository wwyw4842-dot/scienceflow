import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { answer, isQuestion } from '../domain/answer'
import { asks, sayIt } from '../domain/asks'
import { botOf, isCore, jobOf, spaced, toMake, triesOf } from '../domain/bots'
import { chatsOf, linesOf, newThread, seenKey, threadIn, type Line } from '../domain/chats'
import { MEMBERS } from '../domain/copy'
import { partyName } from '../domain/feed'
import { homeOf, ideaWhyNot, maybeIdea, toIdea } from '../domain/ideas'
import { toRemember } from '../domain/memory'
import { plan } from '../domain/plan'
import { digest, type Output, type Run } from '../domain/runs'
import { currentDraft, draftName, interpretStatus, lacksOf, phaseOf } from '../domain/state'
import type { BotId, CoreBot, Party, Role, Slot } from '../domain/types'
import { JIA_WORDS, detectAnchorConflict, detectAnchorWish, detectSlots } from '../replay/fakeAi'
import { talkKey, useRuns, useStore } from '../store'
import { AskCard, Lacks, SmallAsk, useOption } from '../ui/AskCard'
import { BotFiles } from '../ui/BotFiles'
import { BotFace } from '../ui/Face'
import { Icon } from '../ui/Icon'
import { Hint, Ideas } from '../ui/Ideas'
import { DocChips, LiveJob, Work } from '../ui/Live'
import { Slips } from '../ui/Made'
import { NewBot } from '../ui/NewBot'
import { Folders } from '../ui/Folders'
import { ModelPicker } from '../ui/KeyCard'
import { Glide, Later, follow, useNew, useSettle, useStay } from '../ui/motion'
import { Preview, showPaper, togglePane, turnToPaper, usePane } from '../ui/Preview'
import { ProposeAnchor, type Wish } from '../ui/ProposeAnchor'
import { Team } from '../ui/Team'
import { Avatar } from '../ui/bits'
import { OutputView } from '../ui/blocks'

const same = (a?: Output, b?: Output) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b)

/** 聊天在左，稿子在右，中间能拖。窄屏变成两个标签 */
export function BotScreen({ id }: { id: BotId }) {
  const { role, route, go, paper } = useStore()
  const [sheet, setSheet] = useState(false)
  const tab = route.sub === 'files' || route.sub === 'plan' || route.sub === 'team' ? route.sub : route.sub?.startsWith('ideas') ? 'ideas' : 'chat'
  // 在看聊天时稿子有了新的，标签上有个小点
  const size = paper.reduce((n, p) => n + p.versions.reduce((k, v) => k + 1 + v.paras.length, 0), 0)
  const [had, setHad] = useState(size)
  useEffect(() => { if (sheet) setHad(size) }, [sheet, size])
  // 稿子多出一段，翻过去看。一趟活只翻一次，人再翻走就不拉回来
  const writer = useRuns().findLast((r) => r.began && r.status === 'run' && !r.id.includes('/'))?.id
  const seen = useRef({ size, run: '' })
  useEffect(() => {
    if (size > seen.current.size && writer && seen.current.run !== writer) { seen.current.run = writer; turnToPaper() }
    seen.current.size = size
  }, [size, writer])
  // 五个固定的才有小组协作；想法记在自己的那个 Bot 里，别人点进来看不到这一页
  const pane = usePane()
  const side = useStay(pane.on, 380)
  const tabs: [string, string][] = [['chat', '聊天'], ...(id === 'main' ? [['plan', '计划']] : []), ...(id === homeOf(role) ? [['ideas', '想法']] : []), ...(isCore(id) ? [['team', '小组协作']] : []), ['files', '档案']] as [string, string][]
  const open = (k: string) => { setSheet(false); if (k !== 'chat' || tab !== 'chat') go(`bot/${id}${k === 'chat' ? '' : `/${k}`}`) }
  return (
    <div className={`desk${sheet ? ' on-paper' : ''}`}>
      <div className="chat">
        <div className="tabs" role="group" aria-label="看什么">
          <Glide line sel="button.on" />
          {tabs.map(([k, t]) => [
            <button key={k} className={tab === k && !(sheet && k === 'chat') ? 'on' : ''} aria-pressed={tab === k && !sheet} onClick={() => open(k)}>{t}</button>,
            k === 'chat' && <button key="sheet" className={`to-paper${sheet && tab === 'chat' ? ' on' : ''}`} aria-pressed={sheet && tab === 'chat'} onClick={() => { if (tab !== 'chat') go(`bot/${id}`); showPaper(); setSheet(true) }}>预览{size > had && !sheet && <span className="pip" />}</button>,
          ])}
          {tab === 'chat' && !pane.on && <button className="pane-b" onClick={togglePane}><Icon name="file" small />打开预览</button>}
        </div>
        {tab === 'files' ? <div className="files-w"><BotFiles key={id} id={id} /></div>
          : tab === 'plan' ? <div className="files-w"><Plan /></div>
          : tab === 'ideas' ? <div className="files-w"><Ideas at={route.sub?.slice(6)} /></div>
          : tab === 'team' ? <div className="files-w"><Team id={id} /></div>
          : <Talk key={threadIn(route.sub)} id={id} thread={threadIn(route.sub)} />}
      </div>
      {tab === 'chat' && side.here && <>{pane.on && <Grip />}<Preview shut={side.shut} /></>}
    </div>
  )
}

const WIDE = 'scienceflow-paper'
/** 中间那条：拖着改两边的宽窄，键盘用左右键 */
function Grip() {
  const ref = useRef<HTMLDivElement>(null)
  const [pct, setPct] = useState(() => { const n = Number(localStorage.getItem(WIDE)); return n >= 28 && n <= 68 ? n : 45 })
  useLayoutEffect(() => { ref.current!.parentElement!.style.setProperty('--paper', `${pct}%`) }, [pct])
  const set = (n: number) => { const x = Math.round(Math.min(68, Math.max(28, n))); setPct(x); try { localStorage.setItem(WIDE, String(x)) } catch { /* 不能存就只管这一次 */ } }
  const drag = (e: PointerEvent) => { if (!e.buttons) return; const b = ref.current!.parentElement!.getBoundingClientRect(); set(((b.right - e.clientX) / b.width) * 100) }
  return <div ref={ref} className="grip" role="separator" aria-orientation="vertical" aria-label="拖动改宽窄" aria-valuenow={pct} aria-valuemin={28} aria-valuemax={68} tabIndex={0} onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={drag} onKeyDown={(e) => { const d = { ArrowLeft: 4, ArrowRight: -4 }[e.key]; if (d) { e.preventDefault(); set(pct + d) } }} />
}

/** 右上角的“新对话”：不弹窗、不起名。本来就空着，就还在这一个 */
export function NewTalk({ id }: { id: BotId }) {
  const { s, role, go, route } = useStore()
  const runs = useRuns()
  const here = threadIn(route.sub)
  const start = () => {
    if (route.sub && !here || linesOf(s, id, here, role, runs).length) go(`bot/${id}/c-${newThread()}`)
    document.querySelector<HTMLElement>('.composer textarea')?.focus()
  }
  return <button className="btn sec new-t" onClick={start}><Icon name="pen" small /><span>新对话</span></button>
}

function Talk({ id, thread }: { id: BotId; thread: string }) {
  const { s, role, job, setRole, asking, act, agent } = useStore()
  const main = id === 'main' && !thread
  const queue = useMemo(() => asks(s, role), [s, role])
  // 主线的问题，也出现在干这活的 Bot 那里（只有它的主人看得到）
  const ask = thread ? undefined : queue.find((a) => (main ? a.main || a.urgent : a.main && WHERE[a.id] === id && botOf(id).owner === role))
  const small = main ? queue.filter((a) => a !== ask && !a.card) : []
  const list = useRuns()
  const lines = useMemo(() => linesOf(s, id, thread, role, list), [s, id, thread, role, list])
  const log = useRef<HTMLDivElement>(null)
  const busy = !!job && !thread
  // 人刚点的那一件、刚写的批注正在做，先不摆问题；总管自己接着做的不耽误别人说话
  const mine = busy && (!job.auto || job.auto === 'note')
  const phase = phaseOf(s)
  const others = (['jia', 'yi', 'pi'] as Role[]).filter((r) => r !== role && asks(s, r).some((a) => a.main))
  const tail = lines.at(-1)?.id
  const sending = asking.filter((x) => x.key === talkKey(id, thread))
  // 送到了，还没开工
  const last = s.messages.findLast((m) => m.run && m.to === id && m.from === role && (m.thread ?? '') === thread)
  const waiting = sending.length > 0 || (agent !== 'off' && !!last && last.run !== undefined && !list.some((r) => r.id === last.run) && Date.now() - s.epoch > 0 && lines.at(-1)?.id === last.id)
  const blank = !lines.length && !sending.length && !busy && !ask
  // 看着的这个对话，做完的都算看过了
  const done = chatsOf(s, id, role, list).find((c) => c.id === thread)?.done ?? 0
  useEffect(() => { if (done) act({ type: 'see', as: role, thread: seenKey(id, thread), upto: done }, true) }, [done, act, role, id, thread])
  const size = list.filter((r) => r.began && r.status === 'run').reduce((n, r) => n + r.calls.length + (r.talks?.length ?? 0) + (r.labs ?? []).reduce((k, x) => k + (x.wait ? 1 : 2), 0), 0)
  useEffect(() => {
    const el = log.current
    if (!el) return
    // 滚到底；但问题比屏幕还高时，从问题的第一行开始看。刚问过 Bot 时，先看到它的回答
    const q = el.querySelector<HTMLElement>(tail?.startsWith('m') ? '.fresh-q' : '.ask')
    const bottom = el.scrollHeight - el.clientHeight
    el.scrollTo({ top: q && !busy ? Math.min(bottom, q.offsetTop - el.offsetTop - 14) : bottom })
  }, [tail, ask?.id, busy, sending.length])
  // 放过程时，人在底部才跟着往下走；往上翻着看，就不打扰
  useEffect(() => {
    const el = log.current
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 900) return follow(el)
  }, [size])
  const hero = isCore(id) ? (id === 'main' ? HELLO[role] ?? '今天想研究什么？' : `${jobOf(id, role)}。`) : `我是${botOf(id).name}，${jobOf(id, role).replace(/[。.]$/, '')}。`
  const starts = isCore(id) ? (id === 'main' ? STARTS[role] ?? ['现在到哪一步了？', '帮我建一个 Bot'] : [EG[id]]) : triesOf(botOf(id))
  const box = useRef<HTMLDivElement>(null)
  useSettle(box, blank)
  return (
    <Later><div className={blank ? 'talk blank' : 'talk'} ref={box}>
      {blank ? <div className="hero"><BotFace bot={id} size="xl" /><h2>{hero}</h2></div> : (
        <div className="log" ref={log}>
          <div className="log-in">
            {!isCore(id) && !thread && <Said by={id}>{hero}</Said>}
            {main && role === 'pi' && phase !== 'empty' && <Digest />}
            {lines.map((l) => <LineView key={l.id} l={l} host={id} me={role} asked={ask?.show} fresh={l.id === lines.at(-2)?.id && l.id.startsWith('m')} />)}
            {sending.map((x, i) => <div key={i} className="mine new"><div className="words">{x.text}</div></div>)}
            {waiting && <div className="typing in"><span className="spin sm" /><span role="status">正在想</span></div>}
            {busy && <LiveJob job={job} only={main ? undefined : id} />}
            {main && !mine && phase === 'final' && <Final />}
            {main && !busy && !ask && s.drafts.length > 0 && (phase !== 'final' || others.length > 0) && (
              <div className="idle">
                <p>{interpretStatus(s).label}，{interpretStatus(s).desc}。</p>
                {others.map((r) => <button key={r} className="btn sec" onClick={() => setRole(r)}>切到{MEMBERS[r].name}</button>)}
              </div>
            )}
            {main && <Slips />}
            {!mine && ask && <AskCard key={ask.id + JSON.stringify(ask.show)} ask={ask} />}
            {main && !busy && !ask && small.map((a) => <SmallAsk key={a.id} ask={a} />)}
          </div>
        </div>
      )}
      <Composer id={id} thread={thread} starts={blank ? starts : []} />
    </div></Later>
  )
}

/** 主线问题对应的 Bot */
const WHERE: Record<string, CoreBot> = { peer: 'stat', choose: 'gate', signoff: 'gate' }
const HELLO: Record<Role, string> = { jia: '今天写哪一段？', yi: '今天看哪个结果？', pi: '想先看什么？' }
/** 空对话下面可点的开头，点了填进输入框 */
const STARTS: Record<Role, string[]> = {
  jia: ['写一段引言', '帮我建一个 Bot', '看看稿子哪里太平'],
  yi: ['现在到哪一步了？', '拐点是多少？', '帮我建一个 Bot'],
  pi: ['这周有什么变化？', '哪条红线没过？', '帮我建一个 Bot'],
}
const EG: Record<CoreBot, string> = { main: '现在到哪一步了？', write: '用了哪些规范？', stat: '拐点是多少？', check: '哪条红线没过？', gate: '两版差在哪里？' }

/** 总管排的先后：谁在做，谁在等，等什么 */
function Plan() {
  const { s, role } = useStore()
  return (
    <div className="files">
      <ol className="plan-l">
        {plan(s, role).map((x, i) => (
          <li key={x.what} className={x.state} aria-current={x.state === 'now' ? 'step' : undefined}>
            <i>{x.state === 'done' ? '✓' : i + 1}</i>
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
  return <div className="out digest"><div className="out-h"><span><Avatar who="gate" size="sm" />这周有什么变化</span></div><ul>{digest(s).map((x) => <li key={x.text}><time>{x.at}</time>{x.text}</li>)}</ul></div>
}

function Final() {
  const { s } = useStore()
  const d = currentDraft(s)!
  return <div className="final"><b>✓ 定稿了，用的是{draftName(d.id)}</b><DocChips drafts={[d.id]} /><Lacks list={lacksOf(s, d)} /></div>
}

function Said({ by, children, at }: { by: Party; children: ReactNode; at?: string }) {
  return <div className={`said${useNew()}`}><Avatar who={by} size="sm" /><div className="said-b"><div className="words">{children}</div>{at && <time>{at}</time>}</div></div>
}

function LineView({ l, host, me, asked, fresh }: { l: Line; host: BotId; me: Role; asked?: Output; fresh?: boolean }) {
  const born = useNew()
  switch (l.t) {
    case 'said':
      return l.by === me ? <div className={(fresh ? 'mine fresh-q' : 'mine') + born}>{l.about && <b className="nm">{l.about}</b>}<div className="words">{l.text}</div><time>{l.at}</time></div> : <Said by={l.by} at={l.at}>{l.by in MEMBERS && <b className="nm">{MEMBERS[l.by as Role].name}{l.about}</b>}{l.text}</Said>
    case 'did':
      return <div className="did"><Avatar who={l.by} size="sm" />{l.by === me ? '你' : MEMBERS[l.by].name}{l.text}<time>{l.at}</time></div>
    case 'run':
      return <><Work r={l.r} host={host} />{shows(l.r, host) && !same(l.r.out, asked) && <OutputView out={l.r.out!} brief />}</>
  }
}
/** 表 3 在哪都摊开，检查结果只在检查 Bot 那里。稿子在右边，这里只有一行 */
const shows = (r: Run, host: BotId) => r.out && r.out.t !== 'draft' && (host !== 'main' || r.out.t === 'pair' || (r.out.t === 'table' && r.out.id === 't3'))

/** 没写完的话留着：换个对话再回来还在，在私人聊天里写的也能带去总管那里。换人、刷新就没了 */
const drafts = new Map<string, string>()
const offReply = (a: 'off' | 'replay' | 'login' | 'codex', e: 'codex' | 'codebuddy') => {
  const name = e === 'codebuddy' ? 'CodeBuddy' : 'Codex'
  return a === 'login' ? `还没登录 ${name}，现在干不了活。` : a === 'codex' ? '' : `没接 ${name}，现在干不了活。`
}

/** 底部输入框：什么时候都能发。没接 Codex 时，在总管的第一个对话里，甲说的是写作要求，张老师说的是批注，其余是向 Bot 提问 */
function Composer({ id, thread, starts }: { id: BotId; thread: string; starts: string[] }) {
  const { s, role, act, notify, go, route, agent, engine, tell, playing, playReel, team } = useStore()
  const run = useOption()
  const here = `${role}/${talkKey(id, thread)}`
  const [text, put] = useState(() => drafts.get(here) ?? '')
  const setText = (t: string) => { put(t); if (t) drafts.set(here, t); else drafts.delete(here) }
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (matchMedia('(min-width: 901px)').matches) box.current?.focus({ preventScroll: true }) }, [])
  const [dropped, setDropped] = useState<string[]>([])
  const [weak, setWeak] = useState(false)
  const [make, setMake] = useState<string | null>(null)
  const main = id === 'main' && !thread
  // 接上 Codex 以后，说什么都行，说了它自己判断是答一句还是开工。示例那句永远放录制
  const codex = agent === 'codex' && !(main && role === 'jia' && text.trim() === JIA_WORDS)
  const kind = !main || codex ? null : role === 'jia' ? '写作要求' : role === 'pi' && s.drafts.length ? '批注' : null
  const jia = kind === '写作要求'
  // 锚点只能在总管这里改：甲、乙提议，张老师直接改。地图上的“去总管那里提议”也会带着是哪个锚点跳过来
  const [wish, setWish] = useState<Wish | null>(null)
  const linked = main && route.sub?.startsWith('anchor') ? ((s.anchors.find((a) => `anchor-${a.id}` === route.sub)?.id ?? 'sample')) : null
  const open = wish ?? (linked && { id: linked })
  const quiet = toRemember(text) !== null || toIdea(text) !== null
  const asking = isQuestion(text) || quiet
  /** 听不准是想法、是改锚点，还是写作要求，先问清楚，不直接发给大家 */
  const [unsure, setUnsure] = useState<'idea' | 'anchor' | null>(null)
  const pub = id === 'main' ? (codex ? '要做的事' : '写作要求') : ''
  const note = () => {
    const words = text.trim()
    const no = ideaWhyNot(s, role, words)
    if (no) return notify(no)
    if (act({ type: 'ideaAdd', as: role, text: words })) { clear(); notify(s.ideaView === 'all' ? '记下了，也告诉大家了' : '记成想法了') }
  }
  const slots: Slot[] = jia && !asking ? detectSlots(text).filter((x) => !dropped.includes(x.id)).map((x) => (x.id === 'strength' && weak ? { ...x, value: x.value === '强' ? '弱' : '强' } : x)) : []
  const clash = jia && !asking ? detectAnchorConflict(text, s.anchors) : null
  const clear = () => { setText(''); setDropped([]); setWeak(false); setUnsure(null) }
  // 发出去就清空，放过程的时候可以接着写别的。没送到就放回来
  const say = () => {
    const words = text
    clear()
    if (codex) return void tell(id, words, thread).then((ok) => { if (!ok) put((now) => now || words) })
    run(jia ? sayIt(words, slots) : { label: '批注', done: '批注记下了', run: () => [{ type: 'note', as: 'pi', text: words }] })
  }
  // 没接 Codex：答得上来的照答，要它干活的照实说干不了
  const chat = () => {
    // 自己建的 Bot，没接 Codex 就放录好的那一趟，画面上写着“录好的”
    if (!isCore(id) && !asking && !playing) {
      const again = s.shows.some((x) => x.by === role && x.what === 'write')
      playReel(id, again ? 'edit' : 'write', thread, text.trim())
      clear()
      return
    }
    if (act({ type: 'chat', as: role, bot: id, thread, text, reply: !asking && (!isCore(id) || WORK.test(text)) ? offReply(agent, engine) : answer(id, text, s, role) })) clear()
  }
  const [sent, setSent] = useState(0)
  const send = () => {
    if (!text.trim()) return
    setSent(sent + 1)
    // 没接 Codex：要分析数据的，放录好的那次分析
    if (agent !== 'codex' && !playing && !quiet && (/混凝土|分析.*数据|数据.*分析|跑.*(数据|模型)/.test(text) || (!isCore(id) && /数据/.test(botOf(id).job)))) { playReel(id, 'lab', thread, text.trim()); return clear() }
    // 提到“想法”又听不准的，先问清楚，不能直接发给大家
    if (id === 'main' && !asking && maybeIdea(text) && (codex || kind)) return setUnsure('idea')
    const want = main && !asking ? detectAnchorWish(text, s.anchors) : null
    if (jia && !asking && (slots.length > 0 || clash)) return say()
    if (kind === '批注' && !asking && !want) return say()
    // 甲说怎么写时，也可能只是提到锚点，先问清楚，不直接弹窗
    if (want && (jia || (codex && role === 'jia'))) return setUnsure('anchor')
    if (want) return setWish({ ...want, reason: text })
    // “记住：”“我有个想法：”只记在本机，不发给后端
    if (codex && !quiet) return say()
    const job = toMake(text)
    if (job !== null) return setMake(job && `帮我${job}`)
    chat()
  }
  const hint = id === 'main' ? (codex ? '要做什么，说一句就去做' : role === 'jia' ? '这一段想怎么写？' : role === 'pi' && s.drafts.length ? '想改什么，说一句' : '问一句，或者说要做什么') : `跟${spaced(botOf(id).name)}说`
  const open_ = id === 'main' && (codex || (!!kind && !asking && (slots.length > 0 || kind === '批注')))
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
      {agent !== 'codex' && role === 'jia' && id === homeOf(role) && !asking && detectSlots(text).length > 0 && <p className="mut" role="status">想当成写作要求，<button type="button" className="link" onClick={() => { drafts.set(`${role}/main/`, text); clear(); go('bot/main') }}>拿去 Orchestrator 那里说</button></p>}
      {clash && <p className="warn-t">这句话和主样本（{clash.before}）对不上。照样写，也告诉张老师，锚点不变。</p>}
      {unsure && <div className="unsure" role="status">{unsure === 'idea' ? `先记成你自己的想法，还是当成${pub}？${pub}大家都看得到。` : `是想改锚点，还是${pub}？${pub}大家都看得到。`}{unsure === 'anchor' && <button type="button" className="btn sec" onClick={() => { const w = detectAnchorWish(text, s.anchors); if (w) setWish({ ...w, reason: text }) }}>想改锚点</button>}{unsure === 'idea' && <button type="button" className="btn sec" onClick={note}>是想法，{s.ideaView === 'self' ? '只给自己看' : '记下来'}</button>}<button type="button" className="btn sec" onClick={say}>是{pub}</button></div>}
      <div className="comp-row">
        <textarea ref={box} rows={1} aria-label={hint} placeholder={hint} value={text} onChange={(e) => { setText(e.target.value); setDropped([]); setWeak(false); setUnsure(null) }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <button className="send" aria-label="发送"><Icon key={sent} name="send" go={sent > 0} /></button>
      </div>
      <div className="comp-f">
        <ModelPicker />
        {toIdea(text) !== null ? <span /> : open_ ? <span><Icon name="eye" small />大家都看得到</span> : <span><Icon name="lock" small />{team?.on ? '对话只有你看得到，稿子全组看得到' : '只有你看得到'}</span>}
        {main && <><button type="button" className="link" onClick={() => setWish({ id: 'sample' })}>{role === 'pi' ? '改锚点' : '提议改锚点'}</button><button type="button" className="link" onClick={() => go(`bot/${homeOf(role)}/ideas`)}>说个想法</button></>}
        {(agent === 'codex' || agent === 'login') && <Folders bot={id} thread={thread} />}
      </div>
      {starts.length > 0 && !text && <div className="starts">{starts.map((x, i) => <button key={x} style={{ '--i': i } as CSSProperties} type="button" onClick={() => { setText(x); box.current?.focus() }}>{x}</button>)}</div>}
    </form>
    {open && <ProposeAnchor key={open.id} wish={open} onClose={(sent) => { if (sent && wish?.reason) clear(); setWish(null); if (linked) go('bot/main') }} />}
    {make !== null && <NewBot job={make} onClose={() => { setMake(null); clear() }} />}
    </>
  )
}
/** 听起来是要它干活，不是问一句 */
const WORK = /写|改|跑|查|算|列|画|整理|梳理|润色|补|找|挑|看看/
