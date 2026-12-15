import { useState } from 'react'
import { FLOWS, REDLINES, SNIPPETS, SNIPPET_IDS, STRENGTH_LABEL, ZONE } from '../domain/copy'
import { blockedCount, snippetStats } from '../domain/state'
import type { SnippetId } from '../domain/types'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'

export function LibraryScreen() {
  const { s, go } = useStore()
  const [sel, setSel] = useState<SnippetId>('conservative')
  const used = s.drafts.map((d) => ({ d, x: d.decisions.find((k) => k.snippet === sel)! }))
  return (
    <div className="wrap col lib">
      <div className="intro"><p>课题组的规矩分三层。Bot 每一步从第二层里挑选，第一层由代码执行，第三层决定步骤顺序。</p><span className="chip line">只读</span></div>

      <section className="tier t1">
        <div className="tier-h"><span className="lv">1</span><h3>代码红线</h3><p>只拦事实性错误，不评判观点。由代码执行，模型绕不开。</p></div>
        <div className="grid">
          {(Object.keys(REDLINES) as (keyof typeof REDLINES)[]).map((k) => (
            <div className="sk" key={k}><div className="sk-t">{REDLINES[k].name}</div><div className="sk-d">{REDLINES[k].desc}</div><div className="sk-f">{REDLINES[k].scope}<span className="r">本周拦下 {blockedCount(s, k, REDLINES[k].seed)} 次</span></div></div>
          ))}
        </div>
      </section>

      <section className="tier t2">
        <div className="tier-h"><span className="lv">2</span><h3>规范片段</h3><p>可挂可不挂。和成员的原话冲突时，自动让位并告诉复核人。</p></div>
        <div className="grid">
          {SNIPPET_IDS.map((id) => {
            const n = snippetStats(s, id)
            return (
              <button className={sel === id ? 'sk sel' : 'sk'} key={id} aria-pressed={sel === id} onClick={() => setSel(id)}>
                <span className="sk-t">{SNIPPETS[id].name}</span><span className="sk-d">管“{SNIPPETS[id].slot}”</span>
                <span className="zones"><span className="z ex">{ZONE.explore.name}<b>{STRENGTH_LABEL[SNIPPETS[id].explore]}</b></span><span className="z">{ZONE.verify.name}<b>{STRENGTH_LABEL[SNIPPETS[id].verify]}</b></span></span>
                <span className="sk-f">被原话覆盖 {n.overridden} 次<span className="r">被改判 {n.rejudged} 次</span></span>
              </button>
            )
          })}
          <div className="sk-log">
            <b>「{SNIPPETS[sel].name}」在结果解读里的记录</b>
            {used.length === 0 ? <span>这一步还没有运行过。</span> : used.map(({ d, x }) => <span key={d.id}>段落 {d.id}：{STRENGTH_LABEL[x.strength]}，{x.by === 'human' ? `乙改判，“${x.reason}。”` : x.reason}</span>)}
            {used.length > 0 && <button className="btn ghost sm" onClick={() => go('trace/interpret')}>打开过程追溯</button>}
          </div>
        </div>
      </section>

      <section className="tier t3">
        <div className="tier-h"><span className="lv">3</span><h3>流程配方</h3><p>常用步骤的固定顺序。每个“运行”按钮，背后就是这里的一条流程。</p></div>
        <div className="flows">
          {FLOWS.map((f) => (
            <div className="fl" key={f.name}>
              <div className="fl-n"><b>{f.name}</b><span>用于 {s.nodes.filter((n) => f.uses.includes(n.id)).length} 个步骤</span></div>
              <div className="chain">{f.steps.map((x, i) => <span key={x.text} className="chain-i">{i > 0 && <Icon name="right" small />}<span className={`stp ${x.by}`}>{x.text}</span></span>)}</div>
            </div>
          ))}
          <div className="key"><span><i className="code" />代码执行</span><span><i className="ai" />模型执行</span><span><i className="human" />由人确认</span></div>
        </div>
      </section>
    </div>
  )
}
