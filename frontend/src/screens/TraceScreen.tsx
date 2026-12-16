import { useState } from 'react'
import { MEMBERS, SNIPPETS, STRENGTH_LABEL } from '../domain/copy'
import { comparePair, currentDraft, draftOf } from '../domain/state'
import { DATASET, statistics } from '../domain/stats'
import type { Draft, TraceEvent, TraceKind } from '../domain/types'
import { useStore } from '../store'
import { Icon, type IconName } from '../ui/Icon'
import { Avatar, Cells, DecisionRow, Paragraph } from '../ui/bits'
import { Result } from './NodeScreen'
import { RejudgeDialog } from './RejudgeDialog'

const MARK: Partial<Record<TraceKind, { cls: string; icon: IconName }>> = {
  gate: { cls: 'bot', icon: 'spark' },
  write: { cls: 'ai', icon: 'pen' },
  check: { cls: 'chk', icon: 'warn' },
  recheck: { cls: 'chk ok', icon: 'check' },
  code: { cls: 'code', icon: 'code' },
}

export function TraceScreen() {
  const { s, role, route, go, notify } = useStore()
  const id = route.id ?? 'interpret'
  const events = s.trace.filter((t) => t.node === id)
  const pair = id === 'interpret' ? comparePair(s) : null
  const firstB = events.findIndex((e) => e.branch === 'B')
  const lastA = events.findLastIndex((e) => e.branch === 'A')
  const lastB = events.findLastIndex((e) => e.branch === 'B')
  const [open, setOpen] = useState<string | null>(null)
  const [pick, setPick] = useState(false)
  const traced = s.nodes.filter((n) => s.trace.some((t) => t.node === n.id) || n.id === 'interpret')
  const ask = () => (role === 'yi' ? setPick(true) : notify('这次改判由复核人乙来做，切到乙就能操作'))

  return (
    <>
      <div className="tree">
        <div className="tree-h"><h2>这一步是怎么来的</h2><span className="chip line">{events.length} 条记录</span></div>
        <label className="tree-pick">查看步骤
          <select value={id} onChange={(e) => go(`trace/${e.target.value}`)}>{traced.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}</select>
        </label>
        {pair && <div className="branches"><span className="bpill a"><i />A 版，按甲的原话</span><span className="bpill b"><i />B 版，乙改判后</span></div>}
        {events.length === 0 && <p className="empty">还没有记录。甲输入原话后，每一步都会记在这里。</p>}
        <ol className="steps">
          {events.map((e, i) => {
            const b = e.branch === 'B'
            const railA = i <= lastA
            const railB = firstB >= 0 && i >= firstB && i <= lastB
            return (
              <li key={e.id} className={`st ${b ? 'b' : ''} ${e.kind === 'rejudge' ? 'sel' : ''}`}>
                {railA && <span className={`rl a ${i === 0 ? 'first' : ''} ${i === lastA ? 'last' : ''}`} />}
                {railB && <span className={`rl b ${i === firstB ? 'first' : ''} ${i === lastB ? 'last' : ''}`} />}
                <Marker e={e} />
                <button className="st-b" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
                  <span className="st-t">{e.title}<span className="tm">{e.at}{e.durationMs != null ? ` · ${e.durationMs.toFixed(2)} ms` : statistics && ' · 示例记录，耗时未知'}</span></span>
                  <span className="st-d">{e.detail}{e.quote && <q className="words">{e.quote}</q>}</span>
                </button>
                {open === e.id && <Detail e={e} canRejudge={s.phase === 'passed' && e.kind === 'gate'} onRejudge={ask} />}
              </li>
            )
          })}
        </ol>
      </div>
      <div className="cmp">
        {pair ? <Compare /> : <Single id={id} onRejudge={ask} />}
      </div>
      {pick && <RejudgeDialog onClose={() => setPick(false)} />}
    </>
  )
}

function Marker({ e }: { e: TraceEvent }) {
  const m = MARK[e.kind]
  return m ? <span className={`mk ${m.cls}`}><Icon name={m.icon} /></span> : <span className="mk p"><Avatar who={e.by ?? 'jia'} /></span>
}

function Detail({ e, canRejudge, onRejudge }: { e: TraceEvent; canRejudge: boolean; onRejudge: () => void }) {
  const { s, go } = useStore()
  const d = e.draft && draftOf(s, e.draft)
  if (e.kind === 'gate' && !d && e.decisions)
    return <div className="st-x">{e.decisions.map((x) => <DecisionRow key={x.snippet} d={x} />)}</div>
  if (e.kind === 'gate' && d)
    return (
      <div className="st-x">
        {d.decisions.map((x) => <DecisionRow key={x.snippet} d={x} />)}
        {canRejudge && <button className="btn sec sm" onClick={onRejudge}>改判「{SNIPPETS.conservative.name}」</button>}
      </div>
    )
  if (d && (e.kind === 'check' || e.kind === 'recheck')) return <Cells draft={d} />
  if (d) return <div className="st-x"><Paragraph segs={d.segs} small /></div>
  if (e.kind === 'code')
    return <div className="st-x"><dl><dt>输入</dt><dd>{DATASET.file}，{DATASET.obs.toLocaleString('en-US')} 条观测</dd><dt>数据编号</dt><dd style={{ overflowWrap: 'anywhere' }}>{statistics?.dataHash ?? '#a91f'}</dd><dt>运行方式</dt><dd>{statistics ? '本机计算，模拟数据' : '录制回放，示例数据'}</dd></dl>{s.utest !== 'none' && <button className="btn ghost sm" onClick={() => go(`node/utest/${e.title.startsWith('U') ? 't3' : 't2'}`)}>打开结果表</button>}</div>
  return <div className="st-x"><p className="f-n">{e.by ? `${MEMBERS[e.by].name}在${e.at.replace('，', ' ')}操作。` : '由代码自动执行。'}</p></div>
}

function Single({ id, onRejudge }: { id: string; onRejudge: () => void }) {
  const { s, role, act, job } = useStore()
  const d = id === 'interpret' ? currentDraft(s) : undefined
  if (id === 'baseline' || (id === 'utest' && s.utest === 'done')) return <div className="card result"><Result id={id === 'baseline' ? 't2' : 't3'} /></div>
  if (!d) return <div className="blank"><h2>{id === 'interpret' ? '还没有段落' : '这一步没有分支'}</h2><p>{id === 'interpret' ? '生成段落后，可以在这里看正文和它引用的数字。' : '左侧点开任意一条记录，可以看它的输入和结果。'}</p></div>
  return (
    <>
      <div className="diff-banner"><div className="diff-big">现在只有一版</div><div className="diff-txt">{s.phase === 'passed' ? '复核人认为规范挂得不合适时，可以改判其中一条，从那一步分出 B 版并排比较。' : '有人改判规范后，这里会并排显示两版，并指出唯一的差别。'}</div></div>
      <div className="pair"><Version d={d} name={`段落 ${d.id}`} /></div>
      {s.phase === 'passed' && (
        <div className="cmp-foot"><span>{role === 'yi' ? '请你复核 v2。' : '等乙复核 v2。'}</span>
          <button className="btn sec" disabled={!!job} onClick={onRejudge}>改判规范</button>
          <button className="btn pri" disabled={role !== 'yi' || !!job} onClick={() => act({ type: 'approveDraft', as: 'yi' })}>复核通过</button>
        </div>
      )}
    </>
  )
}

function Compare() {
  const { s, role, go, setRole } = useStore()
  const { a, b } = comparePair(s)!
  const card = s.cards.find((c) => c.kind === 'abConflict')!
  const diff = a.decisions.filter((x) => b.decisions.find((y) => y.snippet === x.snippet)!.strength !== x.strength)
  const final = draftOf(s, 'v3')
  return (
    <>
      <div className="diff-banner">
        <div className="diff-big">两版只差{diff.length === 1 ? '一' : diff.length}处</div>
        <div className="diff-txt">
          {diff.map((x) => <div key={x.snippet}>「{SNIPPETS[x.snippet].name}」在 A 版<span className="toggle off">{STRENGTH_LABEL[x.strength]}</span>，在 B 版<span className="toggle on">{STRENGTH_LABEL[b.decisions.find((y) => y.snippet === x.snippet)!.strength]}</span>，由乙在 {b.at} 改判。</div>)}
          <div className="same"><Icon name="check" small />原话、数据、表 3 和其他规范完全相同</div>
        </div>
      </div>
      <div className="pair">
        <Version d={a} name="A 版" by="jia" note="按原话，结论鲜明" diff={diff.map((x) => x.snippet)} />
        <Version d={b} name="B 版" by="yi" note="改判后，结论稳妥" diff={diff.map((x) => x.snippet)} />
      </div>
      {final && <div className="final-note"><Icon name="check" small />按张老师批注，{final.branch} 版已更新为 v3，补上了拐点的置信区间。左侧点开“按批注重写”可以看全文。</div>}
      <div className="cmp-foot">
        <span>蓝色数字直接引用统计结果，点开能看到来源。</span>
        {s.phase === 'forked' ? <button className="btn pri" onClick={() => (role === 'pi' ? go(`inbox/${card.id}`) : setRole('pi', `inbox/${card.id}`))}>{role === 'pi' ? '去裁决' : '切到张老师，看冲突裁决卡'}</button> : <span className="chip ok"><Icon name="check" small />张老师已{card.result}</span>}
      </div>
    </>
  )
}

function Version({ d, name, by, note, diff = [] }: { d: Draft; name: string; by?: 'jia' | 'yi'; note?: string; diff?: string[] }) {
  const { s } = useStore()
  // v3 由 A 或 B 改写而来，采用标记跟着分支走
  const adopted = s.adopted && draftOf(s, s.adopted)!.branch === d.branch
  return (
    <article className={`ver ${d.branch}`}>
      <div className="ver-h"><span className="nm">{name}</span>{by && <span className="by"><Avatar who={by} size="sm" />{note}</span>}
        <span className={adopted ? 'chip ok' : 'chip line'}>{adopted ? '已采用' : s.phase === 'forked' ? '待裁决' : by ? '保留为分支' : '最新'}</span>
      </div>
      <Paragraph segs={d.segs} />
      <div className="used">
        <div className="u-h">这一版的规范</div>
        {d.decisions.map((x) => <div key={x.snippet} className={diff.includes(x.snippet) ? 'u diff' : 'u'}><span>{SNIPPETS[x.snippet].name}</span><b>{STRENGTH_LABEL[x.strength]}</b></div>)}
      </div>
      <Cells draft={d} />
    </article>
  )
}
