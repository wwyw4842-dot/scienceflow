import { useState } from 'react'
import { CARD_LABEL, MEMBERS } from '../domain/copy'
import { RERUN, draftOf, handled, inbox, jiaWords, piNote } from '../domain/state'
import type { Card, CardType } from '../domain/types'
import { canReplayNote } from '../replay/fakeAi'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/Icon'
import { Avatar, Quote, you } from '../ui/bits'

const LOOK: Record<CardType, { icon: IconName; cls: string }> = {
  handoff: { icon: 'send', cls: 'send' },
  review: { icon: 'eye', cls: 'review' },
  stale: { icon: 'clock', cls: 'stale' },
  signoff: { icon: 'check', cls: 'done' },
  conflict: { icon: 'scale', cls: 'stale' },
}
const FILTERS = ['handoff', 'review', 'stale'] as const

export function InboxScreen() {
  const { s, role, route, go } = useStore()
  const [filter, setFilter] = useState<CardType | 'all'>('all')
  // 和列表的分组顺序一致，默认打开最上面那张
  const all = FILTERS.flatMap((t) => inbox(s, role).filter((c) => c.type === t))
  const cards = all.filter((c) => filter === 'all' || c.type === filter)
  const sel = cards.find((c) => c.id === route.id) ?? cards[0]
  const old = handled(s, role)
  return (
    <>
      <div className="list">
        <div className="seg" role="group" aria-label="筛选">
          <button className={filter === 'all' ? 'on' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部 {all.length}</button>
          {FILTERS.map((f) => <button key={f} className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>{CARD_LABEL[f]}</button>)}
        </div>
        {FILTERS.map((t) => {
          const list = cards.filter((c) => c.type === t)
          return list.length > 0 && (
            <div key={t}>
              <div className="grp-h">{CARD_LABEL[t]}</div>
              {list.map((c) => (
                <button key={c.id} className={c === sel ? 'item sel' : 'item'} aria-current={c === sel} onClick={() => go(`inbox/${c.id}`)}>
                  <span className={`ico ${LOOK[c.type].cls}`}><Icon name={LOOK[c.type].icon} /></span>
                  <span className="item-b"><span className="item-t">{c.status === 'draft' ? `交接给乙：${c.title}` : c.title}</span><span className="item-d">{c.status === 'draft' ? 'Bot 已起草好，等你确认后发出' : `来自${MEMBERS[c.from].name}`}</span></span>
                  <span className="item-tm">{c.at}</span>
                </button>
              ))}
            </div>
          )
        })}
        {cards.length === 0 && <p className="empty">{all.length ? '这一类没有待处理的卡片。' : '没有需要你处理的事。'}</p>}
        {old.length > 0 && (
          <div className="old">
            <div className="grp-h">已处理</div>
            {old.slice(-3).map((c) => <div key={c.id} className="item dim"><span className="ico done"><Icon name="check" /></span><span className="item-b"><span className="item-t">{c.title}</span><span className="item-d">{c.result}</span></span><span className="item-tm">{c.doneAt}</span></div>)}
          </div>
        )}
      </div>
      <div className="detail">{sel ? <Letter key={sel.id + sel.status} c={sel} /> : <div className="blank"><h2>都处理完了</h2><p>有新的判断需要你做时，会出现在这里。运行进度不会打扰你。</p></div>}</div>
    </>
  )
}

function Letter({ c }: { c: Card }) {
  const { role } = useStore()
  const draft = c.status === 'draft'
  return (
    <article className="letter">
      <div className="to">
        <span className="muted">{draft ? '交接给' : '来自'}</span><Avatar who={draft ? c.to : c.from} /><b>{MEMBERS[draft ? c.to : c.from].name}</b>
        <span className="muted">{draft ? `由${you(c.from, role)}发起，Bot 起草` : c.at}</span>
        <span className={draft ? 'chip warn' : 'chip line'}>{draft ? '草稿，还没发出' : CARD_LABEL[c.type]}</span>
      </div>
      <h2>{c.title}</h2>
      <p className="why">{c.body}</p>
      <Body c={c} />
    </article>
  )
}

function Body({ c }: { c: Card }) {
  const { s, role, act, go, play, job, notify } = useStore()
  const words = jiaWords(s)
  const done = async (result: string) => { if (await act({ type: 'resolveCard', as: role, card: c.id, result })) go('inbox') }
  switch (c.kind) {
    case 'handoff':
      return <Handoff c={c} />
    case 'relay': {
      const u = s.utterances.find((x) => x.id === c.utteranceId)!
      return (
        <>
          <div><div className="blk-h">{MEMBERS[c.from].name}替你记下的话</div><Quote by={u.by} text={u.text} meta={`${u.at}，${u.where}`} /></div>
          <div className="acts"><button className="btn pri lg" onClick={() => done('已确认')}>是我说的</button><button className="btn sec lg" onClick={() => done('不是原话，未生效')}>不是我的原话</button></div>
        </>
      )
    }
    case 'override':
      return (
        <>
          {words && <div><div className="blk-h">甲的原话</div><Quote by="jia" text={words.text} meta={`${words.at}，在「${words.where}」`} /></div>}
          <div className="acts"><button className="btn pri lg" onClick={() => done('已知悉')}>知道了</button><button className="btn sec lg" onClick={() => go('map/interpret')}>看这一步</button></div>
        </>
      )
    case 'stale':
      return (
        <div className="acts">
          {s.anchorStale[c.nodeId!]
            ? <><button className="btn pri lg" onClick={() => done(RERUN)}>{RERUN}</button><button className="btn sec lg" onClick={() => go(`map/${c.nodeId}`)}>看这一步</button></>
            : <><button className="btn pri lg" onClick={() => done('核对过，不用重跑')}>核对过，不用重跑</button><button className="btn sec lg" onClick={() => done(RERUN)}>{RERUN}</button></>}
        </div>
      )
    case 'handoffReturn':
      return (
        <div className="acts">
          <button className="btn pri lg" disabled={!!job} onClick={() => play({ title: '重写并复查', by: 'jia' }, 1400, { type: 'rewrite', as: 'jia' }, () => go('map/interpret'))}>重跑结果解读</button>
          <button className="btn sec lg" onClick={() => go('node/utest')}>先看表 3</button>
        </div>
      )
    case 'abReview':
      return (
        <>
          {words && <div><div className="blk-h">甲的原话</div><Quote by="jia" text={words.text} meta={words.at} /></div>}
          <div className="acts"><button className="btn pri lg" onClick={() => go('trace/interpret')}>去过程追溯里复核</button></div>
        </>
      )
    case 'applyNote': {
      const note = piNote(s)!
      const hit = canReplayNote(note.text, draftOf(s, s.adopted)!.branch)
      return (
        <>
          <div><div className="blk-h">张老师的批注</div><Quote by="pi" text={note.text} meta={note.at} /></div>
          {!hit && <p className="clash">这条批注没有录制对应的重写。批注会保留，正文不会变，定稿卡上也会写明。</p>}
          <div className="acts"><button className="btn pri lg" disabled={!!job} onClick={() => play({ title: hit ? '按批注重写' : '送张老师定稿', by: 'jia' }, 1400, { type: 'applyNote', as: 'jia' }, () => { notify('已送张老师定稿'); go('map/interpret') })}>{hit ? '按批注重写，送张老师定稿' : '正文不变，送张老师定稿'}</button></div>
        </>
      )
    }
    default:
      return null
  }
}

function Handoff({ c }: { c: Card }) {
  const { s, role, act, go, notify } = useStore()
  const [edit, setEdit] = useState(false)
  const [note, setNote] = useState(c.note ?? '')
  const words = jiaWords(s)!
  const draft = c.status === 'draft'
  const ran = s.utest === 'done'
  return (
    <>
      <div><div className="blk-h">附上{you('jia', role)}的原话</div><Quote by="jia" text={words.text} meta={`${words.at}，在「${words.where}」`} /></div>
      {(edit || c.note) && (
        <div><label className="blk-h" htmlFor="hn">补充说明</label>
          {edit ? <textarea id="hn" autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="想对乙多说一句什么" /> : <p className="why">{c.note}</p>}
        </div>
      )}
      <div>
        <div className="blk-h">怎样算完成</div>
        <div className="checks">
          <div className={ran ? 'ck ok' : 'ck'}><i>{ran && <Icon name="check" small />}</i>乙产出 U 型检验结果，包括拐点和它的置信区间</div>
          <div className="ck"><i />甲重跑结果解读后，「强论断必须有检验」通过</div>
        </div>
      </div>
      <div>
        <div className="blk-h">{role === 'yi' ? '你' : '乙'}点一下就能运行</div>
        <div className="flow"><span className="play"><Icon name="play" /></span><div><b>U 型检验与拐点置信区间</b><div className="muted">固定流程，变量由课题锚点带出</div></div></div>
      </div>
      <div className="acts">
        {draft ? (
          edit ? (
            <><button className="btn pri lg" onClick={async () => { if (await act({ type: 'editHandoff', as: 'jia', note: note.trim() })) setEdit(false) }}>保存</button><button className="btn sec lg" onClick={() => { setNote(c.note ?? ''); setEdit(false) }}>取消</button></>
          ) : (
            <><button className="btn pri lg" onClick={async () => { if (await act({ type: 'sendHandoff', as: 'jia' })) { notify('已发给乙。切到乙可以接着做'); go('map/interpret') } }}><Icon name="send" />发送给乙</button><button className="btn sec lg" onClick={() => setEdit(true)}>补充说明</button><span className="note">Bot 只负责起草，发不发由你决定</span></>
          )
        ) : <button className="btn pri lg" onClick={async () => { if (s.utest !== 'none' || await act({ type: 'addUTest', as: 'yi' })) go('node/utest') }}>{ran ? '查看结果并回传' : '接手，去运行'}</button>}
      </div>
    </>
  )
}
