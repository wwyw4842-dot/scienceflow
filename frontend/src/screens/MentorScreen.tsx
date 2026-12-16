import { useState } from 'react'
import { CARD_LABEL, MEMBERS, SNIPPETS } from '../domain/copy'
import { comparePair, currentDraft, handled, inbox, jiaWords, type AnchorChoice } from '../domain/state'
import { num, statistics } from '../domain/stats'
import type { Card, Draft } from '../domain/types'
import { PI_NOTE, canReplayNote } from '../replay/fakeAi'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { Avatar, Paragraph, Quote } from '../ui/bits'

export function MentorScreen() {
  const { s } = useStore()
  const cards = inbox(s, 'pi')
  const order = { abConflict: 0, signoff: 1, anchor: 2, relay: 3 } as Record<string, number>
  const desk = [...cards].sort((a, b) => order[a.kind] - order[b.kind])
  const old = handled(s, 'pi')
  return (
    <div className="wrap mentor">
      <Week />
      <div className="desk">
        {desk.map((c) => (c.kind === 'abConflict' ? <Conflict key={c.id} c={c} /> : c.kind === 'signoff' ? <Signoff key={c.id} c={c} /> : c.kind === 'relay' ? <RelayCard key={c.id} c={c} /> : <AnchorCard key={c.id} c={c} />))}
        {desk.length === 0 && <div className="dcard blank in"><h2>现在没有需要您决定的事</h2><p>甲和乙意见不同、要改锚点，或者可以定稿时，卡片会出现在这里。</p></div>}
        {old.length > 0 && <div className="decided"><div className="grp-h">您已决定</div>{old.map((c) => <div key={c.id}><Icon name="check" small /><b>{c.title}</b><span>{c.result}，{c.doneAt}</span></div>)}</div>}
      </div>
    </div>
  )
}

function Week() {
  const { s } = useStore()
  const a = s.drafts.find((d) => d.id === 'v2')
  const items: { who: 'jia' | 'yi'; text: string; at: string; need?: boolean }[] = [
    { who: 'yi', text: '「基准面板回归」完成，两套算法结果一致', at: s.trace.find((e) => e.node === 'baseline' && e.kind === 'code')?.at ?? '表 2' },
    ...(s.utest === 'done' ? [{ who: 'yi' as const, text: String(statistics?.t3.fields.conclusion ?? '新增「非线性 U 型检验」，两套算法结果一致'), at: s.trace.find((e) => e.node === 'utest' && e.kind === 'code')?.at ?? '表 3' }] : []),
    ...(a && a.checks.every((c) => c.ok) ? [{ who: 'jia' as const, text: '「结果解读与成文」三条红线全部通过', at: a.at }] : []),
    ...(s.phase === 'blocked' ? [{ who: 'jia' as const, text: a ? '「结果解读与成文」未通过红线检查' : s.utest === 'done' ? '「结果解读与成文」等甲用表 3 重跑' : '「结果解读与成文」缺 U 型检验，甲和乙在补', at: s.now }] : []),
    ...inbox(s, 'pi').map((c) => ({ who: c.from as 'jia' | 'yi', text: c.kind === 'abConflict' ? '结果解读有 A、B 两版，等您选' : c.title, at: `${c.at}，见右侧`, need: true })),
  ]
  const stale = s.cards.filter((c) => c.kind === 'stale' && c.status === 'open').length
  return (
    <div className="week">
      <h2>这周有什么变化</h2>
      <div className="sub">本次演示的进展与待办</div>
      <div className="chg">{items.map((x, i) => <div key={i} className={x.need ? 'c need' : 'c'}><Avatar who={x.who} size="sm" /><div><div className="c-t">{x.text}</div><div className="c-d">{x.at}</div></div></div>)}</div>
      <div className="quiet-l"><Icon name={stale ? 'clock' : 'check'} small />{stale ? `${stale} 项产物可能过期，已提醒主责人核对` : '没有等待核对的过期产物'}</div>
    </div>
  )
}

function Conflict({ c }: { c: Card }) {
  const { s, act, go, notify } = useStore()
  const [choice, setChoice] = useState<'A' | 'B'>('A')
  const [note, setNote] = useState('')
  const { a, b } = comparePair(s)!
  const jia = jiaWords(s)!
  const yi = s.utterances.findLast((u) => u.by === 'yi' && u.where === '改判规范')!
  const opts: { id: 'A' | 'B'; name: string; d: Draft; by: 'jia' | 'yi'; words: string }[] = [
    { id: 'A', name: 'A 版，结论鲜明', d: a, by: 'jia', words: jia.text },
    { id: 'B', name: 'B 版，结论稳妥', d: b, by: 'yi', words: yi.text },
  ]
  return (
    <article className="dcard">
      <div className="dh"><span className="chip warn">{CARD_LABEL[c.type]}</span><span className="muted small">{c.body}</span><span className="tm">{c.at}</span></div>
      <h3>{c.title}</h3>
      <div className="only">两版只差一处：<b>「{SNIPPETS.conservative.name}」是否挂载</b>。数据、表 3 和其他规范完全相同。</div>
      <div className="opts" role="radiogroup" aria-label={c.title}>
        {opts.map((o) => (
          <div key={o.id} className={choice === o.id ? 'opt on' : 'opt'} onClick={() => setChoice(o.id)}>
            <label className="opt-h"><input type="radio" name="ab" checked={choice === o.id} onChange={() => setChoice(o.id)} /><b>{o.name}</b><span className="chip ok">红线 {o.d.checks.filter((x) => x.ok).length}/3</span></label>
            <div className="said-by"><Avatar who={o.by} size="sm" /><span className="words">“{o.words}”</span></div>
            <Paragraph segs={o.d.segs} small />
          </div>
        ))}
      </div>
      <div className="ev">两版都引用表 3：拐点 95% 置信区间 {num('t3.ciLow')} 至 {num('t3.ciHigh')}，样本上界 {num('t3.xMax')}，两套算法一致。</div>
      <div className="note-f">
        <label htmlFor="pn"><b>批注</b>会作为您的原话保存，之后的写作都会遵循</label>
        <textarea id="pn" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="可以不写" />
        {!note && choice === 'A' && <button className="btn ghost sm example" onClick={() => setNote(PI_NOTE)}>填入演示批注</button>}
        {note.trim() && !canReplayNote(note, choice) && <p className="clash">这条批注会保存，但没有录制对应的重写，正文不会变。</p>}
      </div>
      <div className="dact">
        <button className="btn pri lg" onClick={async () => { if (await act({ type: 'decide', as: 'pi', choice, note })) notify(`已采用 ${choice} 版，另一版保留为分支`) }}>采用 {choice} 版{note.trim() && '并保存批注'}</button>
        <button className="btn sec lg" onClick={() => go('trace/interpret')}>查看完整对比</button>
        <span className="muted">另一版会保留为分支，不会删除</span>
      </div>
    </article>
  )
}

function AnchorCard({ c }: { c: Card }) {
  const { s, act, notify } = useStore()
  const origin = c.change!.anchor === 'sample' ? s.utterances.find((u) => u.by === 'pi' && u.where === '锚点确认') : undefined
  const affected = s.nodes.filter((n) => n.zone === 'verify' && !n.custom).length
  const pick = async (choice: AnchorChoice, text: string) => { if (await act({ type: 'decideAnchor', as: 'pi', card: c.id, choice })) notify(text) }
  return (
    <article className="mini">
      <div className="dh"><span className="chip bot">{c.type === 'conflict' ? CARD_LABEL.conflict : '锚点变更'}</span><b className="mini-t">{c.title}</b><span className="tm">{c.at}</span></div>
      <div className="mini-q">
        {origin && <Quote by="pi" text={origin.text} meta={`您在 ${origin.at}确认锚点时说的`} />}
        <Quote by={c.from} text={c.change!.reason} meta={`${MEMBERS[c.from].name}，${c.at}`} />
      </div>
      <div className="dact">
        <button className="btn sec" onClick={() => pick('keep', '维持原锚点')}>维持原锚点</button>
        <button className="btn sec" onClick={() => pick('approve', '锚点已更新，下游主责人会收到提醒')}>批准，并提醒下游</button>
        <button className="btn sec" onClick={() => pick('parallel', '已在地图上加了一条稳健性支线')}>留作稳健性支线</button>
        <span className="muted">批准会影响校验区 {affected} 个步骤，不会自动重跑</span>
      </div>
    </article>
  )
}

function RelayCard({ c }: { c: Card }) {
  const { s, act } = useStore()
  const u = s.utterances.find((x) => x.id === c.utteranceId)!
  const done = (result: string) => act({ type: 'resolveCard', as: 'pi', card: c.id, result })
  return (
    <article className="mini">
      <div className="dh"><span className="chip line">{CARD_LABEL[c.type]}</span><b className="mini-t">{c.title}</b><span className="tm">{c.at}</span></div>
      <div className="mini-q"><Quote by="pi" text={u.text} meta={c.body.replace('你的', '您的')} /></div>
      <div className="dact"><button className="btn sec" onClick={() => done('已确认')}>是我说的</button><button className="btn sec" onClick={() => done('不是原话，未生效')}>不是我的原话</button></div>
    </article>
  )
}

function Signoff({ c }: { c: Card }) {
  const { s, act, go, notify } = useStore()
  const d = currentDraft(s)!
  return (
    <article className="dcard">
      <div className="dh"><span className="chip bot">{CARD_LABEL[c.type]}</span><span className="muted small">{c.body}</span><span className="tm">{c.at}</span></div>
      <h3>{c.title}</h3>
      <Paragraph segs={d.segs} />
      <div className="dact"><button className="btn pri lg" onClick={async () => { if (await act({ type: 'signoff', as: 'pi' })) notify('已定稿') }}>定稿</button><button className="btn sec lg" onClick={() => go('trace/interpret')}>查看过程</button></div>
    </article>
  )
}
