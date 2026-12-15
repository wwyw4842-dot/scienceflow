import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { answer } from '../domain/answer'
import { asks } from '../domain/asks'
import { BOTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { orderOf, runs, type Output, type Run } from '../domain/runs'
import { changedAnchor, nextStep } from '../domain/state'
import type { AppState, BotId, Party, Role, Slot } from '../domain/types'
import { detectAnchorConflict, detectSlots } from '../replay/fakeAi'
import { useStore } from '../store'
import { AskCard, useOption } from '../ui/AskCard'
import { BotFiles } from '../ui/BotFiles'
import { Icon } from '../ui/Icon'
import { Avatar } from '../ui/bits'
import { OutputView, RunView } from '../ui/blocks'

type Line = { id: string; order: number } & ({ t: 'said'; by: Party; text: string; at: string } | { t: 'did'; by: Role; text: string; at: string } | { t: 'run'; r: Run })

/** 总管的聊天：课题组三个人看到的是同一条故事线 */
function story(s: AppState, role: Role): Line[] {
  const out: Line[] = []
  for (const u of s.utterances)
    if (['结果解读与成文', '改判规范', '冲突裁决'].includes(u.where) || u.where.endsWith('变更提议'))
      out.push({ id: u.id, order: orderOf(u.id) + (u.where === '冲突裁决' ? 0.05 : 0), t: 'said', by: u.by, text: u.text, at: u.at })
  for (const e of s.trace)
    if (e.node === 'interpret' && e.by && (e.kind === 'decide' || e.kind === 'final'))
      out.push({ id: e.id, order: orderOf(e.id), t: 'did', by: e.by, text: e.title.replace(/^(张老师|乙)/, ''), at: e.at })
  for (const r of runs(s)) if (orderOf('c10') < r.order) out.push({ id: r.id, order: r.order, t: 'run', r })
  return [...out, ...private_(s, 'main', role)].sort((a, b) => a.order - b.order)
}
/** 自己和这个 Bot 的问答，只有自己看得到 */
const private_ = (s: AppState, bot: BotId, role: Role): Line[] =>
  s.messages.filter((m) => (m.from === role && m.to === bot) || (m.from === bot && m.to === role)).map((m) => ({ id: m.id, order: orderOf(m.id), t: 'said', by: m.from, text: m.text, at: m.at }))

/** 这几样在故事线里直接摊开。正在问的那件事已经带着内容，就不再重复一遍 */
const SHOW_OUT = new Set(['r-w-v2', 'r-w-v3', 'r-g-pair'])
const same = (a?: Output, b?: Output) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b)

export function BotScreen({ id }: { id: BotId }) {
  const { s, role, route, go, job, setRole } = useStore()
  const files = route.sub === 'files'
  const main = id === 'main'
  const queue = useMemo(() => asks(s, role), [s, role])
  const ask = main ? queue[0] : undefined
  const lines = useMemo<Line[]>(() => (main ? story(s, role) : [...runs(s).filter((r) => r.bot === id).map((r) => ({ id: r.id, order: r.order, t: 'run' as const, r })), ...private_(s, id, role)].sort((a, b) => a.order - b.order)), [s, role, id, main])
  const log = useRef<HTMLDivElement>(null)
  const tail = lines.at(-1)?.id
  useEffect(() => {
    const el = log.current
    if (!el) return
    // 滚到底；但问题比屏幕还高时，从问题的第一行开始看
    const q = el.querySelector<HTMLElement>('.ask')
    const bottom = el.scrollHeight - el.clientHeight
    el.scrollTo({ top: q && !job ? Math.min(bottom, q.offsetTop - el.offsetTop - 14) : bottom })
  }, [tail, ask?.id, job, files])
  const turn = nextStep(s)

  return (
    <div className="chat">
      <div className="tabs" role="group" aria-label="看什么">
        <button className={files ? '' : 'on'} aria-pressed={!files} onClick={() => go(`bot/${id}`)}>聊天</button>
        <button className={files ? 'on' : ''} aria-pressed={files} onClick={() => go(`bot/${id}/files`)}>档案</button>
      </div>
      {files ? <div className="files-w"><BotFiles id={id} /></div> : (
        <>
          <div className="log" ref={log}>
            <div className="log-in">
              <Said by={id}>{main ? '你说想法就行。我安排别的 Bot 去做，做完告诉你。需要你决定的时候，我才来问。' : hello(id, role)}</Said>
              {lines.map((l) => <LineView key={l.id} l={l} main={main} me={role} asked={ask?.show} />)}
              {job && main && <div className="typing" role="status"><span className="spin sm" />{job.title}</div>}
              {main && !job && !ask?.main && (
                <div className="idle">
                  <p>{turn ? `论文这边在等${MEMBERS[turn.role].name}${turn.text}。` : changedAnchor(s) ? '锚点改过了，论文这边先停下，等张老师决定。' : '这一段已经定稿。'}{ask ? '等的时候，有件小事要你回一下：' : '没有要你决定的事。'}</p>
                  {turn && <button className="btn sec" onClick={() => setRole(turn.role)}>切到{MEMBERS[turn.role].name}看看</button>}
                </div>
              )}
              {main && !job && ask && <AskCard key={ask.id} ask={ask} />}
              {main && queue.length > 1 && <button className="link more" onClick={() => go('msg')}>还有 {queue.length - 1} 件不急的事，在消息里</button>}
            </div>
          </div>
          <Composer id={id} ask={ask} />
        </>
      )}
    </div>
  )
}

const hello = (id: BotId, role: Role) => {
  const o = BOTS[id].owner
  return `${BOTS[id].job}。${o && o !== role ? `我归${MEMBERS[o].name}管，你可以看我做了什么，也可以问我。` : '下面是我做过的事，点开能看到每一步。'}`
}

function Said({ by, children, at }: { by: Party; children: ReactNode; at?: string }) {
  return <div className="said"><Avatar who={by} size="sm" /><div className="said-b"><div className="words">{children}</div>{at && <time>{at}</time>}</div></div>
}

function LineView({ l, main, me, asked }: { l: Line; main: boolean; me: Role; asked?: Output }) {
  switch (l.t) {
    case 'said':
      return l.by === me ? <div className="mine"><div className="words">{l.text}</div><time>{l.at}</time></div> : <Said by={l.by} at={l.at}>{l.by in MEMBERS && <b className="nm">{MEMBERS[l.by as Role].name}</b>}{l.text}</Said>
    case 'did':
      return <div className="did"><Avatar who={l.by} size="sm" />{l.by === me ? '你' : MEMBERS[l.by].name}{l.text}<time>{l.at}</time></div>
    case 'run':
      return <><RunView r={l.r} chat={main} />{l.r.out && (!main || (SHOW_OUT.has(l.r.id) && !same(l.r.out, asked))) && <OutputView out={l.r.out} />}</>
  }
}

/** 底部输入框：轮到你说想法或理由时，发出去就生效；其余时候是向 Bot 提问 */
function Composer({ id, ask }: { id: BotId; ask?: ReturnType<typeof asks>[number] }) {
  const { s, role, act, job } = useStore()
  const run = useOption()
  const [text, setText] = useState('')
  const [dropped, setDropped] = useState<string[]>([])
  const [weak, setWeak] = useState(false)
  const submit = ask?.input?.submit
  const asking = /[?？]\s*$/.test(text)
  const slots: Slot[] = ask?.input?.slots && !asking ? detectSlots(text).filter((x) => !dropped.includes(x.id)).map((x) => (x.id === 'strength' && weak ? { ...x, value: x.value === '强' ? '弱' : '强' } : x)) : []
  const clash = ask?.input?.slots ? detectAnchorConflict(text, s.anchors) : null
  const clear = () => { setText(''); setDropped([]); setWeak(false) }
  const send = () => {
    if (!text.trim() || job) return
    if (submit && !asking) return run(submit(text, slots), text, clear)
    if (act({ type: 'chat', as: role, bot: id, text, reply: answer(id, text, s) })) clear()
  }
  return (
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
      {clash && <p className="warn-t">这句话和主样本（{clash.before}）对不上。发出去以后，我会先问张老师，锚点不变。</p>}
      <div className="comp-row">
        <textarea rows={1} aria-label={submit ? ask!.input!.hint : `问${spaced(BOTS[id].name)}一句`} placeholder={submit ? `${ask!.input!.hint}` : `问${spaced(BOTS[id].name)}一句，比如“${EG[id]}”`} value={text} onChange={(e) => { setText(e.target.value); setDropped([]); setWeak(false) }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <button className="send" aria-label="发送" disabled={!text.trim() || !!job}><Icon name="send" /></button>
      </div>
    </form>
  )
}
const EG: Record<BotId, string> = { main: '现在到哪一步了？', write: '用了哪些规范？', stat: '拐点是多少？', check: '哪条红线没过？', gate: '两版差在哪里？' }
