import { useState } from 'react'
import { MEMBERS, SNIPPETS, STRENGTH_LABEL, ZONE } from '../domain/copy'
import { changedAnchor, currentDraft, jiaWords, nodeStatus, relayedOn, staleOf } from '../domain/state'
import type { Decision, Slot, StepNode, Strength } from '../domain/types'
import { JIA_WORDS, canReplayRejudge, detectAnchorConflict, detectSlots } from '../replay/fakeAi'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { Avatar, Cells, DecisionRow, Paragraph, Quote, you } from '../ui/bits'
import { RejudgeDialog } from './RejudgeDialog'

export function Inspector() {
  const { s, route } = useStore()
  const n = s.nodes.find((x) => x.id === route.id) ?? s.nodes.find((x) => x.id === 'interpret')!
  return (
    <aside className="insp" key={n.id} aria-label={n.title}>
      <Head n={n} />
      {n.id === 'interpret' ? <Interpret /> : <Plain n={n} />}
    </aside>
  )
}

function Head({ n }: { n: StepNode }) {
  const { role, act } = useStore()
  const [edit, setEdit] = useState<string | null>(null)
  const canEdit = n.owner === role || role === 'pi'
  return (
    <div className="insp-h">
      <div className="insp-hm">
        {edit === null ? (
          <h2>{n.title}{canEdit && <button className="icon-btn" aria-label="改名" onClick={() => setEdit(n.title)}><Icon name="pen" small /></button>}</h2>
        ) : (
          <form onSubmit={async (e) => { e.preventDefault(); if (edit.trim() === n.title || await act({ type: 'renameNode', as: role, id: n.id, title: edit })) setEdit(null) }}>
            <input aria-label="步骤名称" autoFocus value={edit} maxLength={24} onChange={(e) => setEdit(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEdit(null)} />
            <button className="btn pri sm" disabled={!edit.trim()}>保存</button>
          </form>
        )}
        <div className="meta"><Avatar who={n.owner} size="sm" />{you(n.owner, role)}主责{n.reviewer && <><Avatar who={n.reviewer} size="sm" review />{you(n.reviewer, role)}复核</>}</div>
      </div>
      <span className="chip line">{ZONE[n.zone].name}</span>
    </div>
  )
}

function Composer() {
  const { play, job } = useStore()
  const { s } = useStore()
  const [text, setText] = useState('')
  const [dropped, setDropped] = useState<string[]>([])
  const [weak, setWeak] = useState(false)
  const slots = detectSlots(text).filter((x) => !dropped.includes(x.id)).map((x) => (x.id === 'strength' && weak ? { ...x, value: x.value === '强' ? '弱' : '强' } : x))
  const reset = () => { setDropped([]); setWeak(false) }
  const clash = detectAnchorConflict(text, s.anchors)
  const submit = () =>
    play({ title: clash ? '核对锚点' : '挑选规范，写初稿', by: 'jia' }, clash ? 500 : 1400, { type: 'say', as: 'jia', text, slots }, () => { setText(''); reset() })
  return (
    <div className="said">
      <label className="said-top" htmlFor="words"><Avatar who="jia" size="sm" /><b>说说这一段想怎么写</b></label>
      <textarea id="words" rows={3} value={text} placeholder="用你自己的话写，会逐字保留" onChange={(e) => { setText(e.target.value); reset() }} />
      {!text && <button className="btn ghost sm example" onClick={() => setText(JIA_WORDS)}>填入演示原话</button>}
      {slots.length > 0 && (
        <div className="slots">
          {slots.map((x: Slot) => (
            <span key={x.id} className="chip slot">
              {x.id === 'strength'
                ? <button className="chip-v" aria-label={`把${x.label}改为${x.value === '强' ? '弱' : '强'}`} onClick={() => setWeak(!weak)}>{x.label}：<u>{x.value}</u></button>
                : `${x.label}：${x.value}`}
              <button className="x" aria-label={`去掉标签 ${x.label}：${x.value}`} onClick={() => setDropped([...dropped, x.id])}>×</button>
            </span>
          ))}
          <span className="hint">识别有误就点掉，强弱可以点着改</span>
        </div>
      )}
      {clash && <p className="clash">这句话和主样本锚点（{clash.before}）不一致。提交后会请张老师决定，锚点先不变。</p>}
      <div className="said-a"><button className="btn pri" disabled={!text.trim() || !!job} onClick={submit}>{clash ? '提交，请张老师决定' : '按这句话写初稿'}</button></div>
    </div>
  )
}

function Interpret() {
  const { s, role, act, go, play, job, notify } = useStore()
  const [pick, setPick] = useState(false)
  const words = jiaWords(s)
  const draft = currentDraft(s)
  const gates: Decision[] | null = draft?.decisions ?? s.ruleDecisions
  const pending = s.cards.find((c) => c.kind === 'anchor' && c.type === 'conflict' && c.status === 'open')
  const handoff = s.cards.find((c) => c.kind === 'handoff')

  const onPick = (d: Decision) => (to: Strength) => {
    if (s.phase === 'passed' && role === 'yi' && canReplayRejudge(d.snippet, to)) return setPick(true)
    if (s.phase === 'passed' && canReplayRejudge(d.snippet, to)) return notify('这次改判由复核人乙来做，切到乙就能操作')
    notify(`没有录制“${SNIPPETS[d.snippet].name}”改为${STRENGTH_LABEL[to]}的结果，离线时不能分叉`)
  }

  return (
    <>
      {(s.phase === 'empty' || s.phase === 'unrecorded') && (role === 'jia' ? <Composer /> : <p className="empty">等甲在这里输入原话。{role === 'yi' ? '你负责复核这一步。' : ''}</p>)}
      {words && (
        <div className="said">
          <div className="said-top"><Avatar who="jia" size="sm" /><b>{role === 'jia' ? '你的原话' : '甲的原话'}</b><span className="t">{words.at}</span></div>
          <p className="words">“{words.text}”</p>
          {words.slots.length > 0 && <div className="slots">{words.slots.map((x) => <span key={x.id} className="chip slot">{x.label}：{x.value}</span>)}</div>}
          {pending && <p className="clash">已作为冲突裁决卡发给张老师，主样本锚点暂时不变。</p>}
        </div>
      )}
      <Relayed id="interpret" />
      {s.phase === 'unrecorded' && (
        <div className="redline">
          <div className="redline-t"><Icon name="warn" />{changedAnchor(s) ? '锚点改过后没有录制' : '这句话没有录制过'}</div>
          <p>离线时只能按规则挑选规范，不会编一段正文给你看。{changedAnchor(s) ? '锚点改回后可以继续。' : '换成演示原话，并保留全部标签，可以看到完整流程。'}</p>
        </div>
      )}

      {draft && <div className="insp-p"><div className="sec-h"><h3>段落 {draft.id === 'B' ? 'B' : draft.id}</h3><button className="btn ghost sm" onClick={() => go('trace/interpret')}>看它怎么来的</button></div><Paragraph segs={draft.segs} small /></div>}

      {s.phase === 'blocked' && s.utest !== 'done' && (
        <div className="redline">
          <div className="redline-t"><Icon name="warn" />{s.hypothesis ? '已标为待检验假说' : '结论还缺一份检验'}</div>
          <p>{s.hypothesis ? '段落保留，但还不能作为结论成文。补上 U 型检验后可以重跑。' : `初稿写了“显著的倒 U 型关系”，但课题里还没有 U 型检验结果。${role === 'jia' ? '你' : '甲'}的原话不会被改弱，补上证据就能通过。`}</p>
          {role === 'jia' ? (
            <div className="acts">
              {handoff ? (
                <button className="btn pri" disabled={handoff.status !== 'draft'} onClick={() => go(`inbox/${handoff.id}`)}>{handoff.status === 'draft' ? '查看交接卡草稿' : '已交给乙，等结果'}</button>
              ) : (
                <button className="btn pri" onClick={async () => { const id = `c${s.seq + 1}`; if (await act({ type: 'draftHandoff', as: 'jia' })) go(`inbox/${id}`) }}>请乙补跑 U 型检验</button>
              )}
              {!s.hypothesis && <button className="btn sec" onClick={() => act({ type: 'markHypothesis', as: 'jia' })}>先标为待检验假说</button>}
            </div>
          ) : role === 'yi' && handoff?.status === 'open' ? (
            <div className="acts"><button className="btn pri" onClick={() => go(`inbox/${handoff.id}`)}>打开甲的交接卡</button></div>
          ) : <p className="f-n">由甲决定下一步。</p>}
        </div>
      )}
      {s.phase === 'blocked' && s.utest === 'done' && (
        <div className="okline">
          <div className="okline-t"><Icon name="check" />表 3 已经有了</div>
          <p>{handoff?.status === 'open' ? '等乙回传表 3。' : draft?.id === 'v2' ? '当前检验不支持结论，不能定稿。' : '重跑后，正文会直接引用表 3 的数字，再查一遍三条红线。'}</p>
          <button className="btn pri" disabled={role !== 'jia' || !!job || handoff?.status === 'open' || draft?.id === 'v2'} onClick={() => play({ title: '重写并复查', by: 'jia' }, 1400, { type: 'rewrite', as: 'jia' })}>{role === 'jia' ? '重跑结果解读' : '由甲重跑'}</button>
        </div>
      )}
      {s.phase === 'forked' && <div className="okline"><div className="okline-t"><Icon name="branch" />有 A、B 两版</div><p>两版只差一条规范，等张老师裁决。</p><button className="btn sec" onClick={() => go('trace/interpret')}>并排对比</button></div>}

      {draft && <Cells draft={draft} />}

      {gates && (
        <div>
          <div className="sec-h"><h3>这一步挂了哪些规范</h3><span className="chip bot">{draft ? <><Icon name="spark" small />Bot 选的</> : '离线规则'}</span></div>
          {gates.map((d) => <DecisionRow key={d.snippet} d={d} onPick={draft ? onPick(d) : undefined} />)}
          {draft && <div className="g-foot"><Icon name="branch" small />改动任一项，会从这一步分出 B 版，现在这版保留</div>}
        </div>
      )}
      {pick && <RejudgeDialog onClose={() => setPick(false)} />}
    </>
  )
}

function Relayed({ id }: { id: string }) {
  const { s } = useStore()
  return <>{relayedOn(s, id).map((u) => <Quote key={u.id} by={u.by} text={u.text} meta={`${u.at}，${MEMBERS[u.relayedBy!].name}代录，本人已确认`} />)}</>
}

const ABOUT: Record<string, string> = {
  lit: '梳理数字经济与绿色创新的已有研究，说明本文补的是哪块空白。',
  idea: '数字经济可能通过缓解融资约束影响绿色创新。还在探索，不做红线拦截。',
  baseline: '双向固定效应回归，标准误按企业聚类，再用另一套算法复算。',
  robust: '依次替换被解释变量、缩短样本窗口、剔除直辖市，看结论是否稳定。',
  utest: '检验二次关系是否成立，报告拐点和它的 95% 置信区间。',
}

function Plain({ n }: { n: StepNode }) {
  const { s, role, act, go } = useStore()
  const st = nodeStatus(s, n)
  const stale = s.cards.find((c) => c.kind === 'stale' && c.nodeId === n.id && c.status === 'open')
  const rerun = !stale && staleOf(s, n.id) === 'rerun'
  const waiting = s.utterances.find((u) => u.relayedBy && !u.confirmed && u.nodeId === n.id && s.cards.some((c) => c.utteranceId === u.id && c.status === 'open'))
  const traced = s.trace.some((t) => t.node === n.id)
  return (
    <>
      <div className="status-line"><i className={`dot ${{ ok: 'g', run: 'b', warn: 'a', idle: 'x', idea: 'p' }[st.tone]}`} /><b>{st.label}</b><span>{st.desc}</span></div>
      <p className="about">{ABOUT[n.id] ?? (n.zone === 'explore' ? '新想法先放在这里，不做红线拦截。' : '新增的步骤，还没有运行记录。')}</p>
      <Relayed id={n.id} />
      {waiting && <p className="f-n">{MEMBERS[waiting.relayedBy!].name}代录了{MEMBERS[waiting.by].name}的一句话，等{MEMBERS[waiting.by].name}确认后才会出现在这里。</p>}
      {stale && (
        <div className="redline">
          <div className="redline-t"><Icon name="clock" />{stale.title}</div>
          <p>{stale.body}</p>
          {stale.to === role ? <div className="acts"><button className="btn pri" onClick={() => go(`inbox/${stale.id}`)}>去核对</button></div> : <p className="f-n">等{MEMBERS[stale.to].name}核对。</p>}
        </div>
      )}
      {rerun && (
        <div className="redline">
          <div className="redline-t"><Icon name="clock" />已标为待重跑</div>
          <p>原型没有重跑的录制，所以先停在这个状态。旧结果仍然保留。</p>
          {n.owner === role && s.stale[n.id] === 'rerun' && <div className="acts"><button className="btn sec" onClick={() => act({ type: 'settleStale', as: role, id: n.id })}>改为不用重跑</button></div>}
        </div>
      )}
      <div className="acts">
        {n.id === 'utest' && <button className="btn pri" onClick={() => go('node/utest')}>{s.utest === 'done' ? '查看表 3' : '打开这一步'}</button>}
        {n.id === 'baseline' && s.utest !== 'none' && <button className="btn sec" onClick={() => go('node/utest/t2')}>查看表 2</button>}
        {traced && <button className="btn sec" onClick={() => go(`trace/${n.id}`)}>看它怎么来的</button>}
        {n.custom && (n.owner === role || role === 'pi') && <button className="btn sec danger" onClick={async () => { if (await act({ type: 'removeNode', as: role, id: n.id })) go('map/interpret') }}><Icon name="trash" small />删除步骤</button>}
      </div>
    </>
  )
}
