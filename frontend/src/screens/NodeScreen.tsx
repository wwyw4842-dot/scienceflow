import { useState } from 'react'
import { connected, inspect } from '../../api'
import { statistics, ARTIFACTS, DATASET, TABLE2, TABLE3, num } from '../domain/stats'
import type { ArtifactId } from '../domain/types'
import { changedAnchor } from '../domain/state'
import { useStore } from '../store'
import { Icon } from '../ui/Icon'
import { Avatar, you } from '../ui/bits'
import { UChart } from './UChart'

const FIXED_FIELDS: [string, string, string?][] = [
  ['控制变量', 'size、lev、roa、age'],
  ['固定效应', '企业、年份'],
  ['标准误', '按企业聚类'],
]

export function NodeScreen() {
  const { s } = useStore()
  const measure = s.anchors.find((a) => a.id === 'measure')!.value
  return <NodeForm key={measure} measure={measure} />
}

function NodeForm({ measure }: { measure: string }) {
  const { s, role, route, act, play, job, go, notify } = useStore()
  const [choice, setY] = useState('green_pat')
  const [selected, setData] = useState<Loaded | null>(null)
  const mine = role === 'yi'
  const stale = connected && !!changedAnchor(s)
  const table: ArtifactId | null = stale ? null : route.sub === 't2' ? 't2' : s.utest === 'done' ? 't3' : null
  const data = table ? null : selected
  const inspecting = connected && data?.own
  const result = statistics?.dataset.variables
  const variables = inspecting ? data.variables : table ? result : undefined
  const y = variables?.y ?? (table ? 'green_pat' : choice)
  const x = variables?.x ?? result?.x ?? 'dig_index'
  const handoff = s.cards.find((c) => c.kind === 'handoff' && c.status !== 'draft')
  const yi = you('yi', role)
  const jia = you('jia', role)

  if (s.utest === 'none')
    return (
      <div className="blank">
        <h2>地图上还没有这一步</h2>
        <p>{mine ? '加上以后，数据和变量会按课题锚点自动带出。' : '这一步由乙添加和运行。'}</p>
        {mine ? <button className="btn pri lg" onClick={() => act({ type: 'addUTest', as: 'yi' })}>添加「非线性 U 型检验」</button> : <button className="btn sec lg" onClick={() => go('map/interpret')}>回到研究地图</button>}
      </div>
    )

  const run = () => {
    if (data?.own) return notify(connected ? '当前仅识别自选文件，演示计算请用示例数据' : '这份数据没有录制结果。接上后端以后才能真的计算')
    if (y !== 'green_pat') return notify('没有录制换变量后的结果。改回 green_pat 可以运行')
    play({ title: 'U 型检验与拐点置信区间', by: 'yi' }, 1200, { type: 'runUTest', as: 'yi', x, y }, () => go('node/utest'))
  }
  const ready = !!table || data?.ok === true
  const closed = handoff?.result?.startsWith('已闭环')

  return (
    <div className="wrap col">
      {stale && <p className="clash" role="alert">锚点已变更，旧结果仅供追溯，不能用于当前测度。可选择 CSV 识别字段。</p>}
      {handoff && (
        <div className="handoff">
          <Avatar who="jia" />
          <div><div className="from">{jia}交给{yi}，{handoff.at}，Bot 起草，{jia}确认发送</div><div className="what">{handoff.title}</div></div>
          <div className="done">
            {s.utest !== 'done' ? <span className="chip warn">等{yi}运行</span>
              : closed ? <span className="chip ok"><Icon name="check" small />{handoff.result}</span>
              : handoff.status === 'open' ? <span className="chip ok"><Icon name="check" small />检验已完成，待回传</span>
              : <span className="chip warn">已回传，等{jia}重跑后闭环</span>}
            {handoff.status === 'open' && s.utest === 'done' && <button className="btn pri" disabled={!mine || stale} onClick={async () => { if (await act({ type: 'returnHandoff', as: 'yi' })) notify('已回传给甲') }}>回传给甲</button>}
          </div>
        </div>
      )}
      <div className="cols">
        <div className="card inputs">
          {!ready ? <DropZone measure={measure} stale={stale} mine={mine} data={data} onLoad={setData} /> : <>
          <div className="file"><div className="file-ic">CSV</div><div><b>{data?.name ?? DATASET.file}</b><div className="muted">{data?.own ? `${data.rows!.toLocaleString('en-US')} 行，${data.cols!.length} 个字段` : `${DATASET.firms.toLocaleString('en-US')} 家企业，${DATASET.years}，${DATASET.obs.toLocaleString('en-US')} 条观测`}</div></div>
            {mine && !table && <button className="btn ghost sm" onClick={() => setData(null)}>换一份</button>}</div>
          <div>
            <div className="lab">字段已识别</div>
            {connected && data?.own && <p>已识别 {data.cols?.join('、')}。自选文件仅供识别，演示使用模拟面板。</p>}
            <div className="roles">
              <div className="role-r">
                <label className="k" htmlFor="y">被解释变量</label>
                <select id="y" value={y} disabled={!mine || !!table || !!inspecting} onChange={(e) => setY(e.target.value)}><option value="green_pat">green_pat 绿色专利申请数</option><option value="green_inv">green_inv 绿色发明专利数</option>{!['green_pat', 'green_inv'].includes(y) && <option value={y}>{y}</option>}</select>
                <span className="src"><Icon name="lock" small />{table ? '计算使用' : '锚点带出'}</span>
              </div>
              <div className="role-r"><span className="k">核心解释变量</span><span className="v">{x}{x === 'dig_index' && <small>数字经济指数</small>}</span><span className="src"><Icon name="lock" small />{table ? '计算使用' : '锚点带出'}</span></div>
              <div className="role-r"><span className="k">二次项</span><span className="v">{x}²<small>自动生成</small></span></div>
              {FIXED_FIELDS.map(([k, v, note]) => <div className="role-r" key={k}><span className="k">{k}</span><span className="v">{v}{note && <small>{note}</small>}</span></div>)}
            </div>
          </div>
          <div className="actions">
            <div className="lab">{stale ? '当前测度没有可用的演示计算' : connected && data?.own ? '请换回示例数据' : connected ? '复用同一次面板计算' : '可以直接运行'}</div>
            <div className={`act ${s.utest === 'done' ? 'done' : 'next'}`}>
              <div className="act-t"><Icon name={s.utest === 'done' ? 'check' : 'play'} />U 型检验与拐点置信区间</div>
              <div className="row"><p>Sasabuchi 检验，拐点区间用 Fieller 法</p>
                {s.utest === 'done' && !stale ? <button className="btn sec" onClick={() => go('node/utest')}>看表 3</button> : <button className="btn pri" disabled={!mine || !!job || stale || !!inspecting} onClick={run}>{mine ? '运行' : '由乙运行'}</button>}
              </div>
            </div>
            <div className="act">
              <div className="act-t"><Icon name="play" />双向固定效应回归，并用另一套算法复算</div>
              <div className="row"><p>{connected ? '同一份模拟面板' : (mine ? '你' : '乙') + '周二用相同设定跑过'}</p><button className="btn sec" disabled={stale || !!inspecting} onClick={() => go('node/utest/t2')}>复用表 2</button></div>
            </div>
          </div>
          </>}
        </div>
        <div className="card result">
          {table ? <Result id={table} /> : (
            <div className="blank in"><Icon name="file" /><h2>运行后，结果会出现在这里</h2><p>包括三线表、拟合曲线、拐点和它的置信区间。</p></div>
          )}
        </div>
      </div>
    </div>
  )
}

interface Loaded { measure?: string; variables?: { x: string; y: string }; ok: boolean; name: string; own?: boolean; rows?: number; cols?: string[]; problem?: string }
const NEEDED = ['firm_id', 'year', 'green_pat', 'dig_index', 'size', 'lev', 'roa', 'age']

/** API 版发给本机 Python 识别，独立原型只读表头与行数。 */
async function readCsv(f: File): Promise<Loaded> {
  if (!/\.csv$/i.test(f.name)) return { ok: false, name: f.name, problem: '只认 CSV 文件' }
  if (connected) {
    try { return { ...await inspect(f), name: f.name, own: true } }
    catch (error) { return { ok: false, name: f.name, problem: String(error) } }
  }
  const lines = (await f.text()).replace(/^\uFEFF/, '').split(/\r?\n/).filter((x) => x.trim())
  const cols = (lines[0] ?? '').split(',').map((x) => x.trim().replace(/^"|"$/g, ''))
  const missing = NEEDED.filter((x) => !cols.includes(x))
  if (missing.length) return { ok: false, name: f.name, problem: `缺少字段：${missing.join('、')}` }
  return { ok: true, own: true, name: f.name, rows: lines.length - 1, cols }
}

function DropZone({ measure, stale, mine, data, onLoad }: { measure: string; stale: boolean; mine: boolean; data: Loaded | null; onLoad: (d: Loaded) => void }) {
  const [over, setOver] = useState(false)
  const take = async (f?: File) => {
    if (!f || !mine) return
    const loaded = await readCsv(f)
    if (connected && loaded.ok && loaded.measure !== measure)
      return onLoad({ ok: false, name: f.name, problem: '测度已改变，请重新选择文件' })
    onLoad(loaded)
  }
  if (!mine) return <p className="empty">等乙放入面板数据。</p>
  return (
    <div className={over ? 'drop over' : 'drop'} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]) }}>
      <div className="file-ic">CSV</div>
      <b>把面板数据拖到这里</b>
      <p>放进来就会识别字段，并按课题锚点填好变量。{connected ? '由本机服务识别，不保存文件。' : '文件只在本机读取，不会上传。'}</p>
      {data?.problem && <p className="clash" role="alert">{data.name}：{data.problem}</p>}
      <div className="drop-a">
        <button className="btn pri" disabled={stale} onClick={() => onLoad({ ok: true, name: DATASET.file })}>用示例数据</button>
        <label className="btn sec">选择文件<input type="file" accept=".csv" className="sr" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} /></label>
      </div>
    </div>
  )
}

export function Result({ id }: { id: ArtifactId }) {
  const a = ARTIFACTS[id]
  const table = statistics?.[id]
  const rows = id === 't3' ? TABLE3 : TABLE2
  return (
    <>
      <div className="r-h">
        <h2>{a.name}　{a.title}</h2>
        <div className="chips"><span className="chip ok"><Icon name="check" small />{table && !table.check.agree ? '复算不一致' : '两套算法结果一致'}</span><span className="chip line">{table ? '本机计算' : '录制回放'}</span></div>
      </div>
      <div className="r-body">
        <div className="tbl">
          <table className="tline">
            <thead><tr><th /><th>(1) 基准实现</th><th>(2) 独立复算</th></tr></thead>
            <tbody>
              {rows.map((r, i) => [
                <tr key={r.name}><td>{r.name}</td><td>{r.b}</td><td>{table ? table.rows[i].b_check.toFixed(3) : r.b}</td></tr>,
                <tr key={r.name + 'se'}><td /><td className="se">{r.se}</td><td className="se">{table ? "(" + table.rows[i].se_check.toFixed(3) + ")" : r.se}</td></tr>,
              ])}
              <tr className="gap"><td>企业固定效应</td><td>是</td><td>是</td></tr>
              <tr><td>年份固定效应</td><td>是</td><td>是</td></tr>
              <tr><td>观测值</td><td>{a.fields.n.value}</td><td>{a.fields.n.value}</td></tr>
            </tbody>
          </table>
          <div className="tnote">括号内为企业层面聚类稳健标准误。*** p&lt;0.01，** p&lt;0.05。{table ? table.check.reason + (table.absorbed.length ? '。被固定效应吸收的变量为 ' + table.absorbed.join('、') : '') : 'roa、age 已控制，未列出。'}(1) statsmodels，(2) linearmodels。表中数字是演示用的示例数据。</div>
        </div>
        {id === 't3' && <div className="chart"><div className="chart-h">二次拟合曲线</div><UChart /><div className="small muted">横轴为数字经济指数，纵轴为对绿色专利申请数的拟合影响。</div></div>}
      </div>
      {id === 't3' && (
        <div className="stats">
          <div className="stat hl"><div className="k">拐点</div><div className="v">{num('t3.turning')}</div><div className="s">{table && !table.fields.inRange ? '不在样本范围内' : '在样本范围内'}</div></div>
          <div className="stat"><div className="k">拐点 95% 置信区间</div><div className="v">{num('t3.ciLow')} – {num('t3.ciHigh')}</div><div className="s">Fieller 法</div></div>
          <div className="stat"><div className="k">Sasabuchi 检验</div><div className="v">t = {num('t3.t')}</div><div className="s">p = {num('t3.p')}，{table ? table.fields.conclusion : '拒绝单调'}</div></div>
          <div className="stat"><div className="k">样本中的取值</div><div className="v">{num('t3.xMin')} – {num('t3.xMax')}</div><div className="s">数字经济指数</div></div>
        </div>
      )}
      <div className="foot"><Icon name="file" small />结果存为{a.name}（<span style={{ overflowWrap: 'anywhere' }}>{a.hash}</span>）。正文直接引用这里的数字，结果更新后会提醒引用的人。</div>
    </>
  )
}
