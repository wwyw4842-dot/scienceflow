import { useEffect, useState, type CSSProperties, type MouseEvent } from 'react'
import type { Lab } from '../domain/runs'
import { Icon } from './Icon'
import { Fold, flyRight, useNew } from './motion'
import { cells, openFiles } from './Preview'
import { useStore } from '../store'

/** 录好的文件随页面带着；后端给的是网址 */
const KEPT = import.meta.glob('../replay/lab/*', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const urlOf = (src: string) => KEPT[`../replay/lab/${src}`] ?? src
type Got = Lab['files'][number]
const picture = (x: Got) => /\.(png|jpe?g|svg|webp)$/i.test(x.name)
function useShow() {
  const { load } = useStore()
  return async (x: Got, e: MouseEvent) => {
    const from = e.currentTarget.closest('.lab-f')
    const f = await load(urlOf(x.src), x.name)
    if (f) { openFiles([f]); flyRight(from) }
  }
}
const nth = (i: number) => ({ '--i': i }) as CSSProperties

/** 对话里只摆个样子，小数留三位；原样的在右边看 */
const short = (c: string) => (/^-?\d+\.\d{4,}$/.test(c) ? String(Number(Number(c).toPrecision(Math.abs(Number(c)) < 1 ? 3 : 5))) : c)

function Table({ x }: { x: Got }) {
  const [rows, setRows] = useState<string[][]>([])
  const { load } = useStore()
  useEffect(() => { let off = false; void load(urlOf(x.src), x.name).then((f) => f?.text()).then((t) => !off && t && setRows(cells(t, ','))); return () => { off = true } }, [x.src, x.name, load])
  return <div className="lab-t"><table><thead><tr>{rows[0]?.map((c, i) => <th key={i}>{c}</th>)}</tr></thead><tbody>{rows.slice(1, 11).map((r, i) => <tr key={i} style={nth(i)}>{r.map((c, k) => <td key={k} className={c !== '' && !isNaN(Number(c)) ? 'r' : ''}>{short(c)}</td>)}</tr>)}</tbody></table>{rows.length > 11 && <p>还有 {rows.length - 11} 行</p>}</div>
}

function Card({ x }: { x: Got }) {
  const show = useShow()
  return (
    <figure className={picture(x) ? 'lab-f pic' : 'lab-f'}>
      <figcaption><Icon name="file" small /><b>{x.name}</b><button className="link" onClick={(e) => void show(x, e)}>放到右边看<Icon name="right" small /></button></figcaption>
      {picture(x) ? <button className="lab-i" aria-label={`放到右边看 ${x.name}`} onClick={(e) => void show(x, e)}><img src={urlOf(x.src)} alt={x.name} /></button> : /\.csv$/i.test(x.name) && <Table x={x} />}
    </figure>
  )
}

function One({ x }: { x: Lab }) {
  const [on, setOn] = useState<boolean | null>(null)
  const born = useNew()
  const open = on ?? !!x.wait                                       // 正在跑的摊开，跑完收起来，点过的听人的
  return (
    <li className={(x.wait ? 'lab run-now' : 'lab') + born}>
      <button className="lab-h" aria-expanded={open} onClick={() => setOn(!open)}>
        {x.wait ? <span className="spin sm" /> : <i className={x.bad ? 'mk bad' : 'mk done'}>{x.bad ? '!' : <Icon name="check" />}</i>}
        <b>{x.title}</b>{x.skill && <span className="tag-s"><Icon name="spark" small />{x.skill}</span>}<span className="tag-p"><Icon name="code" small />Python</span><span className="lab-s">{x.wait ? '正在跑' : open ? '收起代码' : '看代码'}</span><Icon name="down" small />
      </button>
      <Fold open={open}><pre className="lab-c">{x.code.split('\n').map((l, i) => <span key={i} style={nth(i)}>{l + '\n'}</span>)}</pre></Fold>
      {x.out && <pre className="lab-o">{x.out}</pre>}
      {x.files.length > 0 && <div className="lab-g">{x.files.map((f) => <Card key={f.src} x={f} />)}</div>}
    </li>
  )
}

/** 跑代码的过程，直接摆在对话里：用了哪个技能、代码、输出、出来的表和图 */
export const Labs = ({ list }: { list: Lab[] }) => <ol className="labs" aria-label="跑了什么">{list.map((x) => <One key={x.id} x={x} />)}</ol>
