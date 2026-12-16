import { useEffect, useRef, useState } from 'react'
import { BOTS, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { REPLY, VIEW, homeOf, ideaOf, ideaWhyNot, ideasFor, toIdea, whoSees } from '../domain/ideas'
import { toRemember } from '../domain/memory'
import type { BotId, Idea, IdeaView } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Avatar } from './bits'

/** 发出去之前，写明谁看得到。聊天页和消息页共用 */
export function Hint({ text, bot }: { text: string; bot: BotId }) {
  const { s, role } = useStore()
  const home = homeOf(role)
  if ((bot === 'main' || bot === home) && toIdea(text)) return <p className={s.ideaView === 'self' ? 'mut' : 'warn-t'} role="status">这条想法{s.ideaView === 'all' ? '' : '，'}{whoSees(s.ideaView, role)}</p>
  if (toRemember(text) && BOTS[bot].owner === null) return <p className="warn-t" role="status">记在{spaced(BOTS[bot].name)}这里，大家都看得到。只想自己看，就跟{spaced(BOTS[home].name)}说。</p>
  return null
}

/** 回一个公开的想法。回不回都行，不催 */
export function IdeaReply({ id }: { id: string }) {
  const { s, role, act, notify } = useStore()
  const [kind, setKind] = useState<'add' | 'ask' | null>(null)
  const [text, setText] = useState('')
  const i = ideaOf(s, id)
  if (!i || i.by === role) return null
  const liked = i.replies.some((r) => r.by === role && r.kind === 'like')
  const name = MEMBERS[i.by].name
  return (
    <div className="idea-r">
      <div className="ops">
        <button className="op" disabled={liked} onClick={() => act({ type: 'ideaReply', as: role, id, kind: 'like', text: '' }) && notify(`已告诉${name}`)}>{liked ? '✓ 已支持' : '支持'}</button>
        <button className="op" aria-expanded={kind === 'add'} onClick={() => setKind(kind === 'add' ? null : 'add')}>我来补充</button>
        <button className="op" aria-expanded={kind === 'ask'} onClick={() => setKind(kind === 'ask' ? null : 'ask')}>有疑问</button>
        {role === 'pi' && !i.tried && <button className="op" onClick={() => act({ type: 'ideaTry', as: role, id }) && notify('已经变成地图上正式的一步')}>试试看</button>}
      </div>
      {kind && (
        <form className="memo-f" onSubmit={(e) => { e.preventDefault(); if (act({ type: 'ideaReply', as: role, id, kind, text })) { setText(''); setKind(null); notify(`已告诉${name}`) } }}>
          <input autoFocus aria-label={kind === 'add' ? '补充什么' : '有什么疑问'} placeholder={kind === 'add' ? '补充什么' : '有什么疑问'} maxLength={120} value={text} onChange={(e) => setText(e.target.value)} />
          <button className="btn pri" disabled={!text.trim()}>发送</button>
        </form>
      )}
    </div>
  )
}

/** 大家的回应 */
export function IdeaReplies({ i }: { i: Idea }) {
  const { role } = useStore()
  if (!i.replies.length) return null
  return <ul className="idea-l">{i.replies.map((r) => <li key={r.seq}><Avatar who={r.by} size="sm" /><span><b>{r.by === role ? '你' : MEMBERS[r.by].name}{r.kind === 'like' ? '支持' : `${REPLY[r.kind]}：`}</b>{r.text}</span><time>{r.at}</time></li>)}</ul>
}

/** 张老师定：以后新写的想法给谁看。之前写的不变，改了会通知甲和乙 */
function ViewSwitch() {
  const { s, act, notify } = useStore()
  const set = (view: IdeaView) => { if (view !== s.ideaView && act({ type: 'ideaView', as: 'pi', view })) notify('改好了，已经告诉甲和乙') }
  return (
    <div className="view-s">
      <b id="view-l">新写的想法给谁看</b>
      <div className="seg" role="group" aria-labelledby="view-l">{(Object.keys(VIEW) as IdeaView[]).map((v) => <button key={v} className={s.ideaView === v ? 'on' : ''} aria-pressed={s.ideaView === v} onClick={() => set(v)}>{VIEW[v].replace(/都?看得到$/, '')}</button>)}</div>
      <p className="mut">只管以后新写的。已经写下的，照当时说好的来。改了会马上通知甲和乙。</p>
    </div>
  )
}

/** 自己 Bot 里的“想法”页 */
export function Ideas({ at }: { at?: string }) {
  const box = useRef<HTMLDivElement>(null)
  // 从地图点“去回一句”过来，直接停在那一条
  useEffect(() => { if (at) box.current?.querySelector<HTMLElement>(`[data-idea="${at}"]`)?.scrollIntoView({ block: 'center' }) }, [at])
  /** 按钮换掉以后，焦点放回那一条；那一条没了，就放到小标题 */
  const [back, setBack] = useState<string | null>(null)
  useEffect(() => {
    if (!back) return
    const el = box.current?.querySelector<HTMLElement>(`[data-idea="${back}"] button`) ?? box.current?.querySelector<HTMLElement>('h2')
    el?.focus()
    setBack(null)
  }, [back])
  const { s, role, act, notify } = useStore()
  const [text, setText] = useState('')
  const [sure, setSure] = useState<string | null>(null)
  const mine = s.ideas.filter((i) => i.by === role).reverse()
  const secret = mine.filter((i) => !i.open && !i.dropped)
  const told = mine.filter((i) => i.open)
  const gone = mine.filter((i) => i.dropped)
  const others = s.ideas.filter((i) => i.by !== role && i.open).reverse()
  const shown = ideasFor(s, role).filter((i) => i.by !== role && !i.open).reverse()
  const add = () => {
    const words = toIdea(text) || text
    const no = ideaWhyNot(s, role, words)
    if (no) return notify(no)
    if (act({ type: 'ideaAdd', as: role, text: words })) { setText(''); notify(s.ideaView === 'all' ? '记下了，也告诉大家了' : '记下了') }
  }
  return (
    <div className="files ideas" ref={box}>
      {role === 'pi' && <ViewSwitch />}
      <p className={s.ideaView === 'self' || (s.ideaView === 'pi' && role === 'pi') ? 'lock-n' : 'lock-n eye'}><Icon name={s.ideaView === 'self' || (s.ideaView === 'pi' && role === 'pi') ? 'lock' : 'eye'} small />现在写的想法，{whoSees(s.ideaView, role)}</p>
      <form className="memo-f" onSubmit={(e) => { e.preventDefault(); if (text.trim()) add() }}>
        <input aria-label="说一个想法" placeholder="想到什么写什么，不用想清楚" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn pri" disabled={!text.trim()}>{s.ideaView === 'all' ? '记下并告诉大家' : '记下'}</button>
      </form>
      <h2 tabIndex={-1}>还没告诉大家的</h2>
      {secret.length === 0 && <p className="mut">还没有。</p>}
      {secret.map((i) => (
        <article key={i.id} data-idea={i.id} className="idea-c secret">
          <p className="words">{i.text}</p>
          <div className="idea-h"><Icon name={i.pi ? 'eye' : 'lock'} small />{i.pi ? '你和张老师看得到' : '只有你看得到'}<time>{i.at}</time></div>
          {sure === i.id ? (
            <div key="sure" className="ops"><span className="mut">发出去就收不回来。</span><button className="op rec" autoFocus onClick={() => { if (act({ type: 'ideaShare', as: role, id: i.id })) { setSure(null); setBack(i.id); notify('告诉大家了，地图的探索区也有了') } }}>确定告诉大家</button><button className="op" onClick={() => { setSure(null); setBack(i.id) }}>再想想</button></div>
          ) : <div key="ops" className="ops"><button className="op" onClick={() => setSure(i.id)}>告诉大家</button><button className="link" onClick={() => act({ type: 'ideaDrop', as: role, id: i.id }) && setBack('-')}>不要了</button></div>}
        </article>
      ))}
      {shown.length > 0 && <h2>同学写的，还没告诉大家</h2>}
      {shown.map((i) => <article key={i.id} className="idea-c secret"><div className="idea-h"><Avatar who={i.by} size="sm" />{MEMBERS[i.by].name}的想法<time>{i.at}</time></div><p className="words">{i.text}</p><p className="mut">只有{MEMBERS[i.by].name}和你看得到。要不要告诉大家，由{MEMBERS[i.by].name}决定。</p></article>)}
      <h2>你告诉大家的</h2>
      {told.length === 0 && <p className="mut">还没有。</p>}
      {told.map((i) => <Public key={i.id} i={i} />)}
      <h2>别人告诉大家的</h2>
      {others.length === 0 && <p className="mut">还没有。</p>}
      {others.map((i) => <Public key={i.id} i={i} />)}
      {gone.length > 0 && <details className="memo-g"><summary>不要了的 {gone.length} 条<Icon name="down" small /></summary>{gone.map((i) => <article key={i.id} className="idea-c off"><p className="words">{i.text}</p><div className="ops"><button className="link" onClick={() => act({ type: 'ideaKeep', as: role, id: i.id }) && setBack(i.id)}>捡回来</button></div></article>)}</details>}
    </div>
  )
}

function Public({ i }: { i: Idea }) {
  const { role } = useStore()
  return (
    <article className="idea-c" data-idea={i.id}>
      <div className="idea-h"><Avatar who={i.by} size="sm" />{i.by === role ? '你' : MEMBERS[i.by].name}的想法<time>{i.open!.at}</time></div>
      <p className="words">{i.text}</p>
      {i.tried && <p className="pass-n">张老师说试试看，已经是正式的一步。</p>}
      <IdeaReplies i={i} />
      <IdeaReply id={i.id} />
      <a className="link" href={`#/map/${i.nodeId}`}>在地图上看</a>
    </article>
  )
}
