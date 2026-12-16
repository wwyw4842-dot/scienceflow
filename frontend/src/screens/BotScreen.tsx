import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { UNKNOWN, answer, isQuestion } from '../domain/answer'
import { asks, sayIt } from '../domain/asks'
import { BOTS, jobOf, spaced } from '../domain/bots'
import { plainText } from '../domain/checks'
import { MEMBERS } from '../domain/copy'
import { partyName } from '../domain/feed'
import { homeOf, ideaWhyNot, maybeIdea, toIdea, whoSees } from '../domain/ideas'
import { toRemember } from '../domain/memory'
import { plan } from '../domain/plan'
import { digest, orderOf, type Output, type Run } from '../domain/runs'
import { currentDraft, interpretStatus, lacksOf, noteFits, phaseOf } from '../domain/state'
import type { AppState, BotId, IdeaView, Party, Role, Slot } from '../domain/types'
import { JIA_WORDS, detectAnchorConflict, detectAnchorWish, detectSlots } from '../replay/fakeAi'
import { useLive, useRuns, useStore } from '../store'
import { AskCard, Lacks, SmallAsk, useOption } from '../ui/AskCard'
import { BotFiles } from '../ui/BotFiles'
import { Icon } from '../ui/Icon'
import { Hint, Ideas } from '../ui/Ideas'
import { LiveJob } from '../ui/Live'
import { Slips } from '../ui/Made'
import { ProposeAnchor, type Wish } from '../ui/ProposeAnchor'
import { SubChat } from '../ui/Subs'
import { Team } from '../ui/Team'
import { Avatar } from '../ui/bits'
import { OutputView, RunView, Written } from '../ui/blocks'

type Line = { id: string; order: number } & ({ t: 'said'; by: Party; text: string; at: string; about?: string } | { t: 'did'; by: Role; text: string; at: string } | { t: 'run'; r: Run })

/** 总管的聊天：课题组三个人看到的是同一条故事线 */
function story(s: AppState, role: Role, list: Run[]): Line[] {
  const out: Line[] = []
  for (const u of s.utterances)
    if (['结果解读与成文', '改判规范', '批注'].includes(u.where) || u.where.endsWith('变更提议'))
      out.push({ id: u.id, order: orderOf(u.id), t: 'said', by: u.by, text: u.text, at: u.at, about: u.where.endsWith('变更提议') ? `提议改${u.where.replace('变更提议', '')}，理由是` : u.where === '批注' ? '写了批注' : undefined })
  for (const e of s.trace)
    if (['interpret', 'anchors'].includes(e.node) && e.by && (e.kind === 'decide' || e.kind === 'final'))
      out.push({ id: e.id, order: orderOf(e.id), t: 'did', by: e.by, text: e.title.replace(/^(张老师|乙)/, '') + (e.quote ? `：“${e.quote}”` : ''), at: e.at })
  // 私下派的活不进大家共同的故事线，在派它的那段聊天里
  for (const r of list) if (orderOf('c10') < r.order && (!r.only || r.chat === 'main')) out.push({ id: r.id, order: r.order, t: 'run', r })
  return [...out, ...private_(s, 'main', role)].sort((a, b) => a.order - b.order)
}
/** 自己和这个 Bot 的问答，只有自己看得到 */
const private_ = (s: AppState, bot: BotId, role: Role): Line[] =>
  s.messages.filter((m) => (m.from === role && m.to === bot) || (m.from === bot && m.to === role)).map((m) => ({ id: m.id, order: orderOf(m.id), t: 'said', by: m.from, text: m.text, at: m.at }))

/** 稿子、两版、表 3 在故事线里直接摊开。正在问的那件事已经带着内容，就不再重复一遍 */
const big = (r: Run) => !!r.out && (r.out.t === 'draft' || r.out.t === 'pair' || (r.out.t === 'table' && r.out.id === 't3'))
const same = (a?: Output, b?: Output) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b)

export function BotScreen({ id }: { id: BotId }) {
  const { s, role, route, go, job, setRole, asking } = useStore()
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
  const list = useRuns()
  const lines = useMemo<Line[]>(() => (main ? story(s, role, list) : [...list.filter((r) => r.bot === id || r.chat === id).map((r) => ({ id: r.id, order: r.order, t: 'run' as const, r })), ...private_(s, id, role)].sort((a, b) => a.order - b.order)), [s, role, id, main, list])
  const log = useRef<HTMLDivElement>(null)
  const busy = !!job
  // 人刚点的那一件、刚写的批注正在做，先不摆问题；总管自己接着做的不耽误别人说话
  const mine = busy && (!job.auto || job.auto === 'note')
  const phase = phaseOf(s)
  const others = (['jia', 'yi', 'pi'] as Role[]).filter((r) => r !== role && asks(s, r).some((a) => a.main))
  const tail = lines.at(-1)?.id
  // 最新一稿直接摊开，旧稿收起。定稿后正文在最下面单独显示，这里都收起
  const lastOut = phase === 'final' ? undefined : lines.findLast((l) => l.t === 'run' && big(l.r))?.id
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
              <Said by={id}>{main ? INTRO[role] : hello(id, role, lines.length > 0, s.ideaView)}</Said>
              {main && role === 'pi' && <Digest />}
              {lines.map((l) => <LineView key={l.id} l={l} main={main} me={role} asked={ask?.show} fold={l.id !== lastOut} fresh={l.id === lines.at(-2)?.id && l.id.startsWith('m')} />)}
              {asking === id && <div className="typing"><span className="spin sm" /><span role="status">正在想</span></div>}
              {job && <LiveJob job={job} only={main ? undefined : id} />}
              {main && !mine && phase === 'final' && <Final />}
              {main && !busy && !ask && (phase !== 'final' || others.length > 0) && (
                <div className="idle">
                  <p>{interpretStatus(s).label}，{interpretStatus(s).desc}。</p>
                  {others.map((r) => <button key={r} className="btn sec" onClick={() => setRole(r)}>切到{MEMBERS[r].name}</button>)}
                </div>
              )}
              {main && <Slips />}
              {!mine && ask && <AskCard key={ask.id + JSON.stringify(ask.show)} ask={ask} />}
              {main && !busy && !ask && small.map((a) => <SmallAsk key={a.id} ask={a} />)}
              {main && !busy && ask && small.length > 0 && <button className="link more" onClick={() => go(`msg/${small[0].from}`)}>另外还有 {small.length} 件，在消息里</button>}
            </div>
          </div>
          <Composer id={id} />
        </>
      )}
    </div>
  )
}

/** 主线问题对应的 Bot */
const WHERE: Record<string, BotId> = { say: 'write', peer: 'stat', choose: 'gate', signoff: 'gate' }

const INTRO: Record<Role, string> = {
  jia: '你现在是甲，负责写论文。这一段怎么写，说一句就行，剩下的我来安排，做完告诉你。定稿以后也能接着改。',
  yi: '你现在是乙。统计 Bot 算完的，你什么时候看都行，觉得不对就说。也可以问我进度和结果。',
  pi: '你现在是张老师。选版本、写批注、定稿，什么时候都行。也可以问我进度和结果。',
}
const hello = (id: BotId, role: Role, any: boolean, view: IdeaView) => {
  const o = BOTS[id].owner
  return `${jobOf(id, role)}。${o && o !== role ? `我归${MEMBERS[o].name}管，你可以看我做了什么，也可以问我。${MEMBERS[o].name}私下跟我说的，你看不到；你问我的，别人也看不到。` : `${o ? `你跟我说的话只有你看得到。你现在写的想法，${whoSees(view, role)}` : ''}${any ? '' : '我还没有做过事。'}`}`
}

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
  const { s, notify } = useStore()
  const d = currentDraft(s)!
  const copy = () => navigator.clipboard.writeText(plainText(d.segs)).then(() => notify('已复制'), () => notify('浏览器不让复制，请手动选中'))
  return <div className="final"><OutputView out={{ t: 'draft', id: d.id }} /><Lacks list={lacksOf(s, d)} /><button className="btn pri" onClick={copy}>复制这一段</button></div>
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
      const show = l.r.out && (!main || big(l.r)) && !same(l.r.out, asked)
      return <><RunView r={l.r} chat={main} />{l.r.segs && <Written r={l.r} />}{show && (fold && main ? <details className="old"><summary>看{{ pair: '两版', table: '这张表', draft: '这一稿', checks: '检查结果' }[l.r.out!.t]}<Icon name="down" small /></summary><OutputView out={l.r.out!} why /></details> : <OutputView out={l.r.out!} why />)}</>
    }
  }
}

/** 在私人聊天里写的话，想当写作要求时带去总管那里。不落存档，用一次就清掉 */
let draft = ''
const leaveDraft = (t: string) => { draft = t }
const takeDraft = () => { const t = draft; draft = ''; return t }

/** 底部输入框：什么时候都能发。在总管这里，甲说的是写作要求，张老师说的是批注，其余是向 Bot 提问 */
function Composer({ id }: { id: BotId }) {
  const { s, role, act, notify, go, route, agent, tell } = useStore()
  const run = useOption()
  const [text, setText] = useState(() => (id === 'main' ? takeDraft() : ''))
  const [dropped, setDropped] = useState<string[]>([])
  const [weak, setWeak] = useState(false)
  // 自己的 Bot 是私人聊天：在那里打的字只当私聊。写作要求和批注大家都看得到，只能在总管这里说
  // 接上 Codex 以后，跟总管说什么都行，说了就派活
  // 示例那句永远放录制
  const codex = agent === 'codex' && !(id === 'main' && role === 'jia' && text.trim() === JIA_WORDS)
  const kind = id !== 'main' ? null : codex ? '要做的事' : role === 'jia' ? '写作要求' : role === 'pi' && s.drafts.length ? '批注' : null
  const jia = kind === '写作要求'
  // 锚点只能在总管这里改：甲、乙提议，张老师直接改。地图上的“去总管那里提议”也会带着是哪个锚点跳过来
  const propose = id === 'main'
  const [wish, setWish] = useState<Wish | null>(null)
  const linked = propose && route.sub?.startsWith('anchor') ? ((s.anchors.find((a) => `anchor-${a.id}` === route.sub)?.id ?? 'sample')) : null
  const open = wish ?? (linked && { id: linked })
  const asking = isQuestion(text) || !!toRemember(text) || toIdea(text) !== null
  /** 没听出是要求还是提问，先问清楚，不乱记成原话 */
  const [unsure, setUnsure] = useState<'ask' | 'idea' | 'anchor' | null>(null)
  const note = () => {
    const words = text.trim()
    const no = ideaWhyNot(s, role, words)
    if (no) return notify(no)
    if (act({ type: 'ideaAdd', as: role, text: words })) { clear(); notify(s.ideaView === 'all' ? '记下了，也告诉大家了' : '记成想法了') }
  }
  const slots: Slot[] = jia && !asking ? detectSlots(text).filter((x) => !dropped.includes(x.id)).map((x) => (x.id === 'strength' && weak ? { ...x, value: x.value === '强' ? '弱' : '强' } : x)) : []
  const clash = jia && !asking ? detectAnchorConflict(text, s.anchors) : null
  const clear = () => { setText(''); setDropped([]); setWeak(false); setUnsure(null) }
  // 发出去就清空，放过程的时候可以接着写别的
  const say = () => { if (codex) tell(id, text); else run(jia ? sayIt(text, slots) : { label: kind!, done: '批注记下了', run: () => [{ type: 'note', as: 'pi', text }] }); clear() }
  const chat = () => { if (act({ type: 'chat', as: role, bot: id, text, reply: answer(id, text, s, role) })) clear() }
  const send = () => {
    if (!text.trim()) return
    // 提到“想法”又听不准的，先问清楚，不能直接发给大家
    if (kind && !asking && maybeIdea(text)) return setUnsure('idea')
    if (kind && !asking && (slots.length > 0 || clash || (!jia && noteFits(s, text)))) return say()
    const want = propose && !asking ? detectAnchorWish(text, s.anchors) : null
    // 甲说怎么写时，也可能只是提到锚点，先问清楚，不直接弹窗
    if (want && jia) return setUnsure('anchor')
    if (want) return setWish({ ...want, reason: text })
    // “记住：”“我有个想法：”只记在本机，不发给后端
    if (codex && toRemember(text) === null && toIdea(text) === null) return say()
    if (kind && !asking && answer(id, text, s, role).startsWith(UNKNOWN)) return setUnsure('ask')
    chat()
  }
  const hint = codex ? (kind ? '要做什么，说一句就去做' : `跟${spaced(BOTS[id].name)}说，只有你看得到`) : !kind ? `问${spaced(BOTS[id].name)}一句，比如“${EG[id]}”` : !jia ? '想改什么，说一句' : s.drafts.length ? '还想怎么改，直接说' : '也可以用你自己的话说'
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
      {(codex || kind === '批注') && kind && !asking && text.trim() && <p className="mut" role="status">大家都看得到</p>}
      {slots.length > 0 && !clash && <p className="mut" role="status">发出去就是写作要求，张老师和{role === 'jia' ? '乙' : '甲'}都看得到。</p>}
      {role === 'jia' && id === homeOf(role) && !asking && detectSlots(text).length > 0 && <p className="mut" role="status">在这里说，只有你看得到。想当成写作要求，<button type="button" className="link" onClick={() => { leaveDraft(text); go('bot/main') }}>拿去总管那里说</button></p>}
      {clash && <p className="warn-t">这句话和主样本（{clash.before}）对不上。照样写，也告诉张老师，锚点不变。</p>}
      {unsure && <div className="unsure" role="status">{unsure === 'idea' ? `先记成你自己的想法，还是当成${kind}？${kind}大家都看得到。` : unsure === 'anchor' ? `是想改锚点，还是这一段的写作要求？写作要求大家都看得到。` : `这句是${kind}，还是在问我？${kind}大家都看得到。`}{unsure === 'anchor' && <button type="button" className="btn sec" onClick={() => { const w = detectAnchorWish(text, s.anchors); if (w) setWish({ ...w, reason: text }) }}>想改锚点</button>}{unsure === 'idea' && <button type="button" className="btn sec" onClick={note}>是想法，{s.ideaView === 'self' ? '只给自己看' : '记下来'}</button>}<button type="button" className="btn sec" onClick={say}>{kind}，记下来</button><button type="button" className="btn sec" onClick={chat}>只是问一句</button></div>}
      {propose && <div className="comp-opt"><button type="button" className="link" onClick={() => setWish({ id: 'sample' })}>{role === 'pi' ? '改锚点' : '提议改锚点'}</button><button type="button" className="link" onClick={() => go(`bot/${homeOf(role)}/ideas`)}>说个想法</button></div>}
      <div className="comp-row">
        <textarea rows={1} aria-label={kind ? hint : `问${spaced(BOTS[id].name)}一句`} placeholder={hint} value={text} onChange={(e) => { setText(e.target.value); setDropped([]); setWeak(false); setUnsure(null) }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <button className="send" aria-label="发送" disabled={!text.trim()}><Icon name="send" /></button>
      </div>
    </form>
    {open && <ProposeAnchor key={open.id} wish={open} onClose={(sent) => { if (sent && wish?.reason) clear(); setWish(null); if (linked) go('bot/main') }} />}
    </>
  )
}
const EG: Record<BotId, string> = { main: '现在到哪一步了？', write: '用了哪些规范？', stat: '拐点是多少？', check: '哪条红线没过？', gate: '两版差在哪里？' }
