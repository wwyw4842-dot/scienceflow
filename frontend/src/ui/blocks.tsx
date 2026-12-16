import { useCallback, useEffect, useRef, useState } from 'react'
import { REDLINES, SNIPPETS } from '../domain/copy'
import { BOTS } from '../domain/bots'
import { groups } from '../domain/live'
import { mcpOf } from '../domain/mcp'
import { DRAFT_NAME, closeTip, crewOf, fateOf, planOf, type Call, type Output, type Run } from '../domain/runs'
import { partyName } from '../domain/feed'
import { comparePair, draftOf, jiaWords } from '../domain/state'
import { ARTIFACTS, num } from '../domain/stats'
import type { Draft } from '../domain/types'
import { UChart } from '../screens/UChart'
import { useStore } from '../store'
import { Icon } from './Icon'
import { Replay } from './Live'
import { Avatar, Num, Paragraph, Quote } from './bits'

/** Bot 交出来的东西：正文、检查结果、表、两版对比、交接单 */
export function OutputView({ out, bare, why }: { out: Output; bare?: boolean; why?: boolean }) {
  const { s, setPanel } = useStore()
  switch (out.t) {
    case 'draft': {
      const d = draftOf(s, out.id)
      if (!d) return null
      const gave = d.decisions.find((x) => x.overridden)
      const lacks = d.checks.some((c) => c.id === 'claim' && !c.ok)
      return (
        <div className={lacks ? 'out lacks' : 'out'}>
          <div className="out-h">{s.phase === 'final' && d.id === s.adopted ? '定稿' : DRAFT_NAME[d.id]}{lacks && <span className="warn-t">橙色那句还缺检验</span>}</div>
          <Paragraph segs={d.segs} />
          {why && gave && <p className="mut">按甲的原话，这次没用「{SNIPPETS[gave.snippet].name}」。{d.decisions.length - 1} 条别的规范照常挑选。</p>}
        </div>
      )
    }
    case 'checks':
      return <Checks d={draftOf(s, out.id)!} />
    case 'table':
      return (
        <div className="out">
          <div className="out-h"><span>{ARTIFACTS[out.id].name}，{ARTIFACTS[out.id].title}<em className="eg">示例数据</em></span><button className="link" onClick={() => setPanel({ t: 'table', id: out.id })}>看完整的表</button></div>
          {out.id === 't3' ? (
            <>
              {!bare && <div className="mini-chart"><UChart /></div>}
              <dl className="kv"><div><dt>拐点</dt><dd>{num('t3.turning')}</dd></div><div><dt>95% 区间</dt><dd>{num('t3.ciLow')} – {num('t3.ciHigh')}</dd></div><div><dt>p 值</dt><dd>{num('t3.p')}</dd></div></dl>
            </>
          ) : <dl className="kv"><div><dt>数字经济指数的系数</dt><dd>{num('t2.b')}</dd></div><div><dt>标准误</dt><dd>{num('t2.se')}</dd></div><div><dt>观测值</dt><dd>{num('t2.n')}</dd></div></dl>}
        </div>
      )
    case 'pair': {
      const p = comparePair(s)
      if (!p) return null
      return (
        <div className="pair">
          {([['A 版：第二稿，甲的意思', p.a], ['B 版：乙的意思', p.b]] as const).map(([name, d]) => <div className="out" key={d.id}><div className="out-h">{name}</div><Paragraph segs={d.segs} /></div>)}
        </div>
      )
    }
    case 'handoff': {
      const w = jiaWords(s)
      const h = s.cards.find((c) => c.kind === 'handoff')
      const ran = s.utest === 'done'
      const closed = !!h?.result?.startsWith('检验补好了')
      return (
        <details className="out fold">
          <summary>交接单：补一份倒 U 型检验<Icon name="down" small /></summary>
          {w && <Quote by="jia" text={w.text} />}
          {h?.note && <p className="words">{h.note}</p>}
          <div className="out-h">怎样算完成</div>
          <ul className="cks"><Tick ok={ran}>乙交出检验结果，有拐点和置信区间</Tick><Tick ok={closed}>甲更新正文后，「{REDLINES.claim.name}」通过</Tick></ul>
        </details>
      )
    }
  }
}

function Tick({ ok, bad, children }: { ok: boolean; bad?: boolean; children: React.ReactNode }) {
  return <li className={ok ? 'ok' : bad ? 'bad' : ''}><span aria-hidden="true">{ok ? '✓' : bad ? '!' : '○'}</span><span>{children}<span className="sr">{ok ? '，已通过' : bad ? '，没通过' : '，还没做'}</span></span></li>
}

function Checks({ d }: { d: Draft }) {
  const words = { ok: '没有偏离甲的原话', rejudged: '语气按乙的意见放稳了', drift: '可能偏离了甲的原话' }[d.adherence]
  return (
    <div className="out">
      <div className="out-h">{DRAFT_NAME[d.id]}的检查结果</div>
      <ul className="cks">
        {d.checks.map((c) => <Tick key={c.id} ok={c.ok} bad={!c.ok}>{REDLINES[c.id].name}{!c.ok && c.id === 'claim' && '：还没有倒 U 型检验'}{c.deferred && '，已标成待检验'}</Tick>)}
        <Tick ok={d.adherence !== 'drift'} bad={d.adherence === 'drift'}>{words}</Tick>
      </ul>
      {d.id === 'v2' && <p className="tip"><span><b>建议：</b>{closeTip()}</span></p>}
    </div>
  )
}

/** 一次工具调用。点开看查到了什么、来自哪里 */
export function CallRow({ c, n, open, href }: { c: Call; n: number; open?: boolean; href?: string }) {
  const { go } = useStore()
  const m = mcpOf(c.code)
  return (
    <details className={c.bad ? 'call bad' : 'call'} open={open}>
      <summary>
        <span className="call-ic">{c.bad ? '!' : n}</span>
        <span className="call-t"><b>{c.tool}</b><span>{c.ask}</span></span>
        {c.sub && <span className="call-w">子 Agent {c.sub}{c.wait ? `，${c.wait}` : c.tries ? `，试了 ${c.tries.length + 1} 次` : ''}</span>}
        {c.help && <span className="call-w"><Avatar who={c.help} size="sm" />{BOTS[c.help].name}</span>}
        <Icon name="down" small />
      </summary>
      <div className="call-x">
        {c.need && <div><span className="k">要求</span><span>{c.need}{!c.wait && <em className="pass">✓ 组长核对过</em>}</span></div>}
        {c.asked && <div><span className="k">问过</span><span>“{c.asked.q}”<br />组长答：“{c.asked.a}”</span></div>}
        {c.tries?.map((x, i) => <div key={x.got}><span className="k">第 {i + 1} 次</span><span>{x.got}。<br />{x.then}。</span></div>)}
        <div><span className="k">得到</span><span className="words">{c.got}</span></div>
        {c.items && <ul>{c.items.map((x) => <li key={x.k}><span>{x.k}</span>{x.ref ? <Num r={x.ref} /> : x.v && <b>{x.v}</b>}{x.note && <em>{x.note}</em>}</li>)}</ul>}
        {c.from && <div><span className="k">来自</span><span>{c.from.join('、')}</span></div>}
        <div><span className="k">工具</span><span><code>{c.code}</code>{m ? <button className="link via" onClick={() => go(`library/mcp/${m.id}`)}>{m.name} MCP</button> : <em className="via">Bot 自带</em>}</span></div>
        {href && <a className="link" href={href}>看子 Agent {c.sub} 的副聊天</a>}
      </div>
    </details>
  )
}

export const isLookup = (c: Call) => /^(search|read|probe|trace|check|ask_bot)/.test(c.code)

/** 一趟活：先一句话结果，展开是组长怎么安排、每一步谁做的 */
export function RunView({ r, open = false, only, chat, full }: { r: Run; open?: boolean; only?: (c: Call) => boolean; chat?: boolean; full?: boolean }) {
  const { s, go } = useStore()
  const [on, setOn] = useState(open)
  const [again, setAgain] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const ended = useRef(false)
  const stop = useCallback(() => { ended.current = true; setAgain(false) }, [])
  // 重放完，焦点回到按钮上
  useEffect(() => { if (!again && ended.current) { ended.current = false; btn.current?.focus({ preventScroll: true }) } }, [again])
  const fate = full ? fateOf(s, r) : null
  const calls = only ? r.calls.filter(only) : r.calls
  const crew = crewOf({ calls })
  if (!calls.length) return null
  if (again) return <Replay r={r} onEnd={stop} />
  return (
    <div className={`run ${r.status}`}>
      <button className="run-h" aria-expanded={on} onClick={() => setOn(!on)}>
        <Avatar who={r.bot} size="sm" />
        <span className="run-t">{r.line}</span>
        <span className="run-m">{[crew > 0 && `${crew} 个子 Agent`, r.status === 'run' ? '进行中' : `${calls.length} 步`, r.status !== 'run' && r.cost].filter(Boolean).join('，')}</span>
        <Icon name="down" small />
      </button>
      {on && (
        <div className="run-x">
          <div className="run-by">{r.at}，{partyName(r.by)}让它做的：{r.task}</div>
          {!only && <p className="plan"><b>怎么安排：</b>{planOf(r)}</p>}
          {groups(calls).map((g) => {
            const rows = g.list.map(({ c, i }) => <CallRow key={i} c={c} n={i + 1} href={c.sub ? `#/bot/${r.bot}/sub-${r.id}-${c.sub}` : undefined} />)
            return g.crew ? <div key={g.list[0].i} className="crew" role="group" aria-label="子 Agent 做的">{rows}</div> : rows
          })}
          {full && r.out && <details className="gave"><summary>交出了什么<Icon name="down" small /></summary><OutputView out={r.out} /></details>}
          {fate && <p className="fate">后来：{fate}</p>}
          <div className="run-a">{!only && r.status !== 'run' && <button ref={btn} className="link" onClick={() => setAgain(true)}><Icon name="play" small />重放调度过程</button>}{chat && <button className="link" onClick={() => go(`bot/${r.bot}`)}>打开它的聊天</button>}</div>
        </div>
      )}
    </div>
  )
}
