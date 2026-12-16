import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { botOf } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { useStore } from '../store'
import { Avatar } from './bits'
import { Glide } from './motion'
import { Icon } from './Icon'
import { Paper } from './Paper'

/* 右边的预览窗口：稿子是第一页，别的文件一个一页。开了后端，自己打开的文件顺手存进全组资料；没开就只在这个浏览器里看 */
interface Doc { id: number; file: File; url: string; born: number }
let pane = { on: localStorage.getItem('scienceflow-pane') !== 'off', docs: [] as Doc[], at: 0 }   // at：0 是稿子，其余是文件编号
let next = 1
const subs = new Set<() => void>()
const set = (x: Partial<typeof pane>) => { pane = { ...pane, ...x }; localStorage.setItem('scienceflow-pane', pane.on ? 'on' : 'off'); subs.forEach((f) => f()) }
export const usePane = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => pane)
export const showPaper = () => set({ on: true, at: 0 })
/** Bot 动笔了：窗口开着就翻回稿子，关着的不硬打开 */
export const turnToPaper = () => { if (pane.on && pane.at) set({ at: 0 }) }
export const togglePane = () => set({ on: !pane.on })
export function openFiles(list: Iterable<File>) {
  const docs = [...list].map((file) => ({ id: next++, file, url: URL.createObjectURL(file), born: Date.now() }))
  if (docs.length) set({ on: true, docs: [...pane.docs, ...docs], at: docs.at(-1)!.id })
}
function closeDoc(id: number) {
  const i = pane.docs.findIndex((x) => x.id === id)
  URL.revokeObjectURL(pane.docs[i].url)
  const docs = pane.docs.filter((x) => x.id !== id)
  set({ docs, at: pane.at === id ? (docs[i] ?? docs[i - 1])?.id ?? 0 : pane.at })
}

const extOf = (name: string) => name.split('.').at(-1)!.toLowerCase()
const IMAGE = /^(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/, SOUND = /^(mp3|wav|m4a|ogg|flac)$/, FILM = /^(mp4|webm|mov|m4v)$/
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)

/** 带引号、带换行的也认 */
export function cells(text: string, by: string): string[][] {
  const rows: string[][] = [[]]
  let v = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"' && text[i + 1] === '"') { v += c; i++ } else if (c === '"') q = false; else v += c }
    else if (c === '"' && !v) q = true
    else if (c === by) { rows.at(-1)!.push(v); v = '' }
    else if (c === '\n') { rows.at(-1)!.push(v.replace(/\r$/, '')); v = ''; rows.push([]) }
    else v += c
  }
  rows.at(-1)!.push(v)
  return rows.filter((r) => r.some(Boolean))
}
/** 有的中文表格是 GBK 存的 */
async function read(f: File) {
  const b = await f.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('gb18030').decode(b) }
}

const MOST = 1000
function Grid({ sheets }: { sheets: { name: string; rows: unknown[][] }[] }) {
  const [at, setAt] = useState(0)
  const rows = sheets[at].rows
  const show = (v: unknown) => (v instanceof Date ? v.toLocaleDateString('zh-CN') : v === null || v === undefined ? '' : String(v))
  return (
    <div className="v-grid">
      {sheets.length > 1 && <div className="v-sheets" role="group" aria-label="工作表">{sheets.map((x, i) => <button key={x.name} className={i === at ? 'on' : ''} aria-pressed={i === at} onClick={() => setAt(i)}>{x.name}</button>)}</div>}
      <div className="v-scroll"><table><thead><tr><th />{rows[0]?.map((c, i) => <th key={i}>{show(c)}</th>)}</tr></thead>
        <tbody>{rows.slice(1, MOST + 1).map((r, i) => <tr key={i}><th>{i + 1}</th>{r.map((c, k) => <td key={k} className={typeof c === 'number' || (c !== '' && !isNaN(Number(c))) ? 'r' : ''}>{show(c)}</td>)}</tr>)}</tbody></table></div>
      <p className="v-foot">{Math.max(0, rows.length - 1)} 行，{rows[0]?.length ?? 0} 列{rows.length - 1 > MOST && `，先显示前 ${MOST} 行`}</p>
    </div>
  )
}

/** 网页和 Markdown 放进隔开的框里，里面的脚本不会跑 */
const Page = ({ html, name }: { html: string; name: string }) => <iframe className="v-frame" title={name} sandbox="" srcDoc={html} />
const MD = '<style>body{font:16px/1.85 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f;max-width:720px;margin:0 auto;padding:36px 34px 60px}h1,h2,h3{line-height:1.4}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #dcdce2;padding:5px 11px}code{background:#f4f4f6;border-radius:5px;padding:1px 5px}pre{background:#f4f4f6;border-radius:10px;padding:14px;overflow:auto}pre code{padding:0}blockquote{margin:0;padding-left:14px;border-left:3px solid #dcdce2;color:#63636a}a{color:#0056ae}</style>'

/** Word 和 PPT：插件直接往格子里画 */
function Office({ doc, ext, fail }: { doc: Doc; ext: string; fail: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let off = false
    const el = document.createElement('div')
    box.current!.replaceChildren(el)
    const go = async () => {
      if (ext === 'docx') await (await import('docx-preview')).renderAsync(doc.file, el, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: true })
      else await (await import('./pptx')).drawSlides(doc.file, el)
      if (!off) setBusy(false)
    }
    go().catch((e) => { console.warn('打不开', e); if (!off) fail() })
    return () => { off = true; el.remove() }
  }, [doc, ext])
  return <div className={`v-office ${ext}`}>{busy && <p className="v-wait" role="status"><span className="spin sm" />正在打开</p>}<div ref={box} /></div>
}

function Viewer({ doc }: { doc: Doc }) {
  const { file, url } = doc
  const ext = extOf(file.name)
  const [got, setGot] = useState<{ text?: string; html?: string; sheets?: { name: string; rows: unknown[][] }[]; bad?: boolean } | null>(null)
  const direct = IMAGE.test(ext) || SOUND.test(ext) || FILM.test(ext) || ext === 'pdf' || ext === 'docx' || ext === 'pptx'
  useEffect(() => {
    if (direct) return
    let off = false
    const load = async () => {
      if (ext === 'xlsx') return { sheets: (await (await import('read-excel-file/browser')).default(file) as unknown as { sheet: string; data: unknown[][] }[]).map((x) => ({ name: x.sheet, rows: x.data })) }
      const text = await read(file)
      if (text.slice(0, 4000).includes('\0')) return { bad: true }
      if (ext === 'csv' || ext === 'tsv') return { sheets: [{ name: file.name, rows: cells(text, ext === 'tsv' ? '\t' : ',') }] }
      if (ext === 'md' || ext === 'markdown') return { html: MD + (await (await import('marked')).marked.parse(text)) }
      if (ext === 'html' || ext === 'htm') return { html: text }
      if (ext === 'ipynb') { const nb = JSON.parse(text); const { marked } = await import('marked'); const esc = (t: string) => t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`); const j = (v: string | string[] = '') => (Array.isArray(v) ? v.join('') : v)
        return { html: MD + (await Promise.all(nb.cells.map(async (c: any) => c.cell_type === 'markdown' ? marked.parse(j(c.source)) : `<pre><code>${esc(j(c.source))}</code></pre>${(c.outputs ?? []).map((o: any) => o.data?.['image/png'] ? `<img src="data:image/png;base64,${j(o.data['image/png'])}">` : `<pre>${esc(j(o.text ?? o.data?.['text/plain'] ?? o.evalue))}</pre>`).join('')}`))).join('') } }
      return { text: ext === 'json' ? (() => { try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text } })() : text }
    }
    load().then((x) => !off && setGot(x), () => !off && setGot({ bad: true }))
    return () => { off = true }
  }, [doc])
  if (got?.bad) return <div className="v-none"><Icon name="file" /><b>{file.name}</b><p>这种文件这里打不开</p><a className="btn sec" href={url} download={file.name}>下载下来看</a></div>
  if (IMAGE.test(ext)) return <div className="v-media"><img src={url} alt={file.name} /></div>
  if (FILM.test(ext)) return <div className="v-media"><video src={url} controls /></div>
  if (SOUND.test(ext)) return <div className="v-media"><audio src={url} controls /></div>
  if (ext === 'pdf') return <iframe className="v-frame" title={file.name} src={`${url}#navpanes=0&view=FitH`} />
  if (ext === 'docx' || ext === 'pptx') return <Office doc={doc} ext={ext} fail={() => setGot({ bad: true })} />
  if (!got) return <p className="v-wait" role="status"><span className="spin sm" />正在打开</p>
  if (got.sheets) return <Grid sheets={got.sheets} />
  if (got.html !== undefined) return <Page html={got.html} name={file.name} />
  return <pre className="v-text">{got.text}</pre>
}

/** 全组的资料：谁的、哪天、第几版。点一下在右边打开 */
function Shelf({ onClose }: { onClose: () => void }) {
  const { files, load, dropFile, role } = useStore()
  const box = useRef<HTMLDivElement>(null)
  const [sure, setSure] = useState('')
  useEffect(() => {
    const out = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.parentElement?.contains(e.target as Node)) onClose() }
    addEventListener('pointerdown', out, true)
    addEventListener('keydown', out)
    return () => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', out) }
  }, [onClose])
  return (
    <div className="shelf pop" ref={box} role="dialog" aria-label="全组资料">
      {!files.length && <p className="mut">还没有资料</p>}
      <ul>{files.map((x) => (
        <li key={x.id}>
          <button onClick={() => void load(x.src, x.name).then((f) => { if (f) { openFiles([f]); onClose() } })}><Avatar who={x.who} size="sm" /><span><b>{x.name}{x.v > 1 && <em>第 {x.v} 版</em>}</b><span>{MEMBERS[x.who].name}{x.bot && `的${botOf(x.bot).name}`}，{x.at}，{size(x.size)}</span></span></button>
          {x.who === role && <button className="link" onClick={() => (sure === x.id ? dropFile(x.id) : setSure(x.id))}>{sure === x.id ? '确定删掉' : '删掉'}</button>}
        </li>
      ))}</ul>
    </div>
  )
}

export function Preview({ shut }: { shut?: boolean }) {
  const { docs, at } = usePane()
  const { notify, agent, files, share } = useStore()
  const [shelf, setShelf] = useState(false)
  const put = (list: FileList | null) => { const all = [...(list ?? [])]; if (all.length) { openFiles(all); share(all) } }
  const pick = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const doc = docs.find((x) => x.id === at)
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => { tabs.current?.querySelector('.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }) }, [at, docs.length])
  return (
    <aside className={`desk-p${over ? ' over' : ''}${shut ? ' shut' : ''}`} aria-label="预览" onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) put(e.dataTransfer.files); else notify('把文件拖进来就能打开') }}>
      <div className="v-tabs">
        <div className="v-list" ref={tabs} role="group" aria-label="打开的文件"><Glide sel=".v-tab.on" />
          <span className={at === 0 ? 'v-tab on' : 'v-tab'}><button aria-pressed={at === 0} onClick={() => set({ at: 0 })}><Icon name="pen" small />稿子</button></span>
          {docs.map((x) => <span key={x.id} className={`v-tab${x.id === at ? ' on' : ''}${Date.now() - x.born < 500 ? ' new' : ''}`}><button aria-pressed={x.id === at} title={`${x.file.name}，${size(x.file.size)}`} onClick={() => set({ at: x.id })}><Icon name="file" small /><span>{x.file.name}</span></button><button className="v-x" aria-label={`关掉 ${x.file.name}`} onClick={() => closeDoc(x.id)}><Icon name="close" small /></button></span>)}
        </div>
        {agent !== 'off' && <span className="shelf-w"><button className="btn sec" aria-expanded={shelf} onClick={() => setShelf(!shelf)}>全组资料{files.length > 0 && ` ${files.length}`}</button>{shelf && <Shelf onClose={() => setShelf(false)} />}</span>}
        <button className="btn sec" onClick={() => pick.current?.click()}><Icon name="plus" small />打开文件</button>
        <button className="icon-btn" aria-label="收起预览" title="收起预览" onClick={togglePane}><Icon name="close" small /></button>
        <input ref={pick} type="file" multiple hidden onChange={(e) => { put(e.target.files); e.target.value = '' }} />
      </div>
      {doc ? <div className="v-body" key={doc.id}><Viewer doc={doc} /></div> : <Paper />}
      {over && <div className="v-drop">松手就打开</div>}
    </aside>
  )
}
