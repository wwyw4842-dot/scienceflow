import { useEffect, useRef, useState } from 'react'
import { answer } from '../domain/answer'
import { BOTS, isBot, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { partyFull, threads, type Post } from '../domain/feed'
import { toIdea } from '../domain/ideas'
import { toRemember } from '../domain/memory'
import type { Party, Role } from '../domain/types'
import { useStore } from '../store'
import { AskCard } from '../ui/AskCard'
import { BotFace } from '../ui/Face'
import { Icon } from '../ui/Icon'
import { Hint, IdeaReply } from '../ui/Ideas'
import { Avatar, Quote } from '../ui/bits'

const FILTERS = [['all', '全部'], ['todo', '能回的'], ['people', '人'], ['bots', 'Bot']] as const
const TAG = { task: '任务', idea: '想法', suggest: '建议', work: '', msg: '' }

export function MessagesScreen() {
  const { s, role, route, go, act } = useStore()
  const [f, setF] = useState<(typeof FILTERS)[number][0]>('all')
  const all = threads(s, role)
  const list = all.filter((t) => f === 'all' || (f === 'todo' ? t.waiting : f === 'bots' ? isBot(t.key) : !isBot(t.key)))
  const open = all.find((t) => t.key === route.id)
  // 电脑上默认打开最新的一条；手机上先看列表
  const sel = open ?? (matchMedia('(min-width: 901px)').matches ? list[0] : undefined)
  const top = sel?.posts.filter((p) => p.from === sel.key).at(-1)?.order
  useEffect(() => {
    if (sel && top !== undefined && sel.unread > 0) act({ type: 'see', as: role, thread: sel.key, upto: top }, true)
  }, [sel, top, act, role])

  return (
    <div className={open ? 'msgs opened' : 'msgs'}>
      <div className="threads">
        <div className="chips" role="group" aria-label="筛选">{FILTERS.map(([k, t]) => <button key={k} className={f === k ? 'chip on' : 'chip'} aria-pressed={f === k} onClick={() => setF(k)}>{t}</button>)}</div>
        {list.map((t) => (
          <button key={t.key} className={t === sel ? 'th on' : 'th'} aria-current={t === sel} onClick={() => go(`msg/${t.key}`)}>
            {isBot(t.key) ? <BotFace bot={t.key} size="lg" /> : <Avatar who={t.key} size="lg" />}
            <span className="th-b"><span className="th-1"><b>{partyFull(t.key, role)}</b><time>{t.last?.at.split(' ')[0]}</time></span><span className="th-2"><span>{t.last ? `${t.last.from === role ? '你：' : ''}${t.last.text}` : '还没有消息'}</span>{t.unread > 0 ? <i className="n">{t.unread}<span className="sr"> 条未读</span></i> : t.waiting && <i className="todo">能回</i>}</span></span>
          </button>
        ))}
        {list.length === 0 && <p className="mut pad">这一类没有消息。</p>}
      </div>
      {sel ? <Conversation key={sel.key} who={sel.key} posts={sel.posts} /> : <div className="blank"><p>选一个会话看看。</p></div>}
    </div>
  )
}

function Conversation({ who, posts }: { who: Party; posts: Post[] }) {
  const { s, role, act, go, notify, agent, tell, asking } = useStore()
  const [text, setText] = useState('')
  const [task, setTask] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const tail = posts.at(-1)?.id
  useEffect(() => {
    const el = log.current
    if (!el) return
    // 有事等你回，就停在那一条；没有就看最新的
    const q = el.querySelector<HTMLElement>('.bub.todo-b')
    el.scrollTo({ top: q && !tail?.startsWith('m') ? q.offsetTop - el.offsetTop - 30 : el.scrollHeight })
  }, [tail, who])
  const bot = isBot(who)
  const send = () => {
    if (!text.trim()) return
    // 接了 Codex 就真的问它，只有自己看得到。“记住：”“我有个想法：”只记在本机
    if (bot && agent === 'codex' && toRemember(text) === null && toIdea(text) === null) { tell(who, text); return setText('') }
    const ok = bot ? act({ type: 'chat', as: role, bot: who, text, reply: answer(who, text, s, role) }) : act({ type: task ? 'assign' : 'message', as: role, to: who as Role, text })
    if (ok) { setText(''); if (task) { notify(`任务已派给${MEMBERS[who as Role].name}`); setTask(false) } }
  }
  let day = ''
  return (
    <div className="conv">
      <div className="conv-h">
        <button className="icon-btn back" aria-label="返回列表" onClick={() => go('msg')}><Icon name="back" /></button>
        <Avatar who={who} size="sm" /><b>{partyFull(who, role)}</b>
        {bot && <button className="link" onClick={() => go(`bot/${who}`)}>看它做了什么</button>}
      </div>
      <div className="conv-log" ref={log}>
        {posts.length === 0 && <p className="mut pad">还没有消息。</p>}
        {posts.map((p) => {
          const d = p.at.split(' ')[0]
          const sep = d !== day
          day = d
          return <div key={p.id} className="conv-i">{sep && <div className="day">{d}</div>}<Bubble p={p} me={role} /></div>
        })}
        {asking === who && <div className="typing"><span className="spin sm" /><span role="status">正在想</span></div>}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
        {!bot && role === 'pi' && <div className="comp-opt"><label><input type="checkbox" checked={task} onChange={(e) => setTask(e.target.checked)} />作为任务派给{MEMBERS[who as Role].name}</label></div>}
        {bot && <Hint text={text} bot={who} />}
        <div className="comp-row">
          <textarea rows={1} aria-label="写消息" placeholder={bot ? `问${spaced(BOTS[who].name)}一句` : task ? '写下要做什么，什么时候要' : '写消息'} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          <button className="send" aria-label="发送" disabled={!text.trim()}><Icon name="send" /></button>
        </div>
      </form>
    </div>
  )
}

function Bubble({ p, me }: { p: Post; me: Role }) {
  const { act, begin } = useStore()
  const out = p.from === me
  const tag = TAG[p.kind]
  return (
    <div className={`bub ${out ? 'out' : ''} ${p.kind} ${!out && (p.ask || p.task === 'open') ? 'todo-b' : ''}`}>
      {tag && <span className="tag">{tag}</span>}
      <div className="words">{p.text}</div>
      {p.quote && <Quote by={p.quote.by} text={p.quote.text} />}
      {p.idea && !out && <IdeaReply id={p.idea} />}
      {p.ask && !out && <AskCard key={p.ask.id} ask={p.ask} inBubble skip={p.quote?.text} />}
      {p.kind === 'task' && (p.task === 'done' ? <div className="res">✓ {out ? '对方' : '你'}已做完</div> : out ? <div className="res">还在做</div> : <div className="ops">{!p.nodeId && <button className="op rec" onClick={() => begin(p.id, p.text)}>让 Bot 开工</button>}<button className="op" onClick={() => act({ type: 'finishTask', as: me, id: p.id })}>做完了</button></div>)}
      {p.kind === 'task' && p.nodeId && <a className="link" href={`#/map/${p.nodeId}`}>在地图上看这一步</a>}
      {p.result && <div className="res">✓ {p.result}</div>}
      <time>{p.ghost && '总管代写，'}{p.at.split(' ')[1] ?? p.at}</time>
    </div>
  )
}
