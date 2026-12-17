import { useState } from 'react'
import { DATASET, TABLE2, TABLE3, artifactOf, isDemoArtifact, num } from '../domain/stats'
import type { ArtifactId } from '../domain/types'
import { Icon } from '../ui/Icon'
import { UChart } from './UChart'

/** 乙换一份数据。文件只在浏览器里读表头；离线版算不了别的数据，要说清楚 */
export function DataPicker() {
  const [data, setData] = useState<Loaded | null>(null)
  return (
    <div className="data">
      <h2>换一份数据</h2>
      <DropZone data={data} onLoad={setData} />
      {data?.ok && (
        <div className="out">
          <div className="out-h">{data.name}</div>
          <p>认出 {data.cols!.length} 个字段，{data.rows!.toLocaleString('en-US')} 行，需要的变量都在。</p>
          <p className="warn-t">演示版只录了示例数据的结果，算不了这份文件。接上后端以后就能算。</p>
        </div>
      )}
      <p className="mut">示例数据：{DATASET.file}，{DATASET.firms.toLocaleString('en-US')} 家企业，{DATASET.years}，{DATASET.obs.toLocaleString('en-US')} 条观测。</p>
    </div>
  )
}

interface Loaded { ok: boolean; name: string; rows?: number; cols?: string[]; problem?: string }
const NEEDED: Record<string, string> = { firm_id: '企业代码', year: '年份', green_pat: '绿色专利申请数', dig_index: '数字经济指数', size: '企业规模', lev: '负债率', roa: '利润率', age: '企业年龄' }

/** 只在浏览器里读表头和行数，文件不会上传 */
async function readCsv(f: File): Promise<Loaded> {
  if (!/\.csv$/i.test(f.name)) return { ok: false, name: f.name, problem: '只认 CSV 文件' }
  const lines = (await f.text()).replace(/^\uFEFF/, '').split(/\r?\n/).filter((x) => x.trim())
  const cols = (lines[0] ?? '').split(',').map((x) => x.trim().replace(/^"|"$/g, ''))
  const missing = Object.keys(NEEDED).filter((x) => !cols.includes(x))
  if (missing.length) return { ok: false, name: f.name, problem: `缺 ${missing.length} 列，或者列名不一样：${missing.map((x) => `${x}（${NEEDED[x]}）`).join('、')}。改好列名再放进来。` }
  return { ok: true, name: f.name, rows: lines.length - 1, cols }
}

function DropZone({ data, onLoad }: { data: Loaded | null; onLoad: (d: Loaded) => void }) {
  const [over, setOver] = useState(false)
  const take = async (f?: File) => { if (f) onLoad(await readCsv(f)) }
  return (
    <div className={over ? 'drop over' : 'drop'} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]) }}>
      <b>把 CSV 拖到这里</b>
      <p>文件不会上传</p>
      {data?.problem && <p className="warn-t" role="alert">{data.name}：{data.problem}</p>}
      <label className="btn sec">选择文件<input type="file" accept=".csv" className="sr" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} /></label>
    </div>
  )
}

export function Result({ id }: { id: ArtifactId | string }) {
  const hit = artifactOf(id)
  if (!hit) {
    return (
      <>
        <div className="r-h"><h2>未找到结果表</h2></div>
        <p className="mut pad">结果表「{id}」不存在或尚未同步。</p>
      </>
    )
  }
  const { artifact: a, live } = hit
  if (live || !isDemoArtifact(id)) {
    const entries = Object.entries(a.fields)
    return (
      <>
        <div className="r-h">
          <h2>{a.name}{a.title ? `　${a.title}` : ''}</h2>
          <div className="chips">
            <span className="ok"><Icon name="check" small />真实计算结果</span>
            {a.by && <span>{a.by}</span>}
          </div>
        </div>
        <div className="r-body">
          <div className="tbl">
            {entries.length > 0 ? (
              <table className="tline">
                <thead><tr><th>指标</th><th>字段键</th><th>数值</th></tr></thead>
                <tbody>
                  {entries.map(([k, f]) => (
                    <tr key={k}><td>{f.label}</td><td><code>{k}</code></td><td>{f.value}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="mut">该结果表暂无结构化字段。</p>}
          </div>
        </div>
        <div className="foot"><Icon name="file" small />结果存为{a.name}{a.hash ? `（${a.hash}）` : ''}</div>
      </>
    )
  }
  const rows = id === 't3' ? TABLE3 : TABLE2
  return (
    <>
      <div className="r-h">
        <h2>{a.name}　{a.title}</h2>
        <div className="chips"><span className="ok"><Icon name="check" small />两套算法结果一致</span><span>示例数据，不是真算的</span></div>
      </div>
      <div className="r-body">
        <div className="tbl">
          <table className="tline">
            <thead><tr><th /><th>(1) 基准实现</th><th>(2) 独立复算</th></tr></thead>
            <tbody>
              {rows.map((r) => [
                <tr key={r.name}><td>{r.name}</td><td>{r.b}</td><td>{r.b}</td></tr>,
                <tr key={r.name + 'se'}><td /><td className="se">{r.se}</td><td className="se">{r.se}</td></tr>,
              ])}
              <tr className="gap"><td>企业固定效应</td><td>是</td><td>是</td></tr>
              <tr><td>年份固定效应</td><td>是</td><td>是</td></tr>
              <tr><td>观测值</td><td>{a.fields.n.value}</td><td>{a.fields.n.value}</td></tr>
            </tbody>
          </table>
          <div className="tnote">括号内为企业层面聚类稳健标准误。*** p&lt;0.01，** p&lt;0.05。roa、age 已控制，未列出。(1) statsmodels，(2) linearmodels。表中数字是演示用的示例数据。</div>
        </div>
        {id === 't3' && <div className="chart"><div className="chart-h">倒 U 型拟合曲线</div><UChart /><div className="small muted">横轴为数字经济指数，纵轴为对绿色专利申请数的拟合影响，灰点是示意，不是由数据算出来的。虚线超出样本范围，只作参考。</div></div>}
      </div>
      {id === 't3' && (
        <div className="stats">
          <div className="stat hl"><div className="k">拐点</div><div className="v">{num('t3.turning')}</div><div className="s">在样本范围内</div></div>
          <div className="stat"><div className="k">拐点 95% 置信区间</div><div className="v">{num('t3.ciLow')} – {num('t3.ciHigh')}</div><div className="s">Fieller 法</div></div>
          <div className="stat"><div className="k">Sasabuchi 检验</div><div className="v">t = {num('t3.t')}</div><div className="s">p = {num('t3.p')}，拒绝单调</div></div>
          <div className="stat"><div className="k">样本中的取值</div><div className="v">{num('t3.xMin')} – {num('t3.xMax')}</div><div className="s">数字经济指数</div></div>
        </div>
      )}
      <div className="foot"><Icon name="file" small />结果存为{a.name}（{a.hash}）</div>
    </>
  )
}
