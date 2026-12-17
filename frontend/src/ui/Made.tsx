import { useState, type FormEvent } from 'react'
import { botOf, isBot, spaced } from '../domain/bots'
import { MEMBERS } from '../domain/copy'
import { useStore } from '../store'
import { Icon } from './Icon'

/** 解析 stdio 命令参数：支持双引号、单引号与反斜杠转义 */
export function parseArgs(raw: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let hasToken = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < raw.length && (raw[i + 1] === '"' || raw[i + 1] === '\\')) {
        cur += raw[++i]
      } else if (ch === quote) {
        quote = null
      } else {
        cur += ch
      }
      hasToken = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
    } else if (ch === '\\' && i + 1 < raw.length) {
      cur += raw[++i]
      hasToken = true
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        out.push(cur)
        cur = ''
        hasToken = false
      }
    } else {
      cur += ch
      hasToken = true
    }
  }
  if (hasToken) out.push(cur)
  return out
}

/** 构造添加外部 MCP 后的提示文案：缺环境变量时给出明确警告而非纯成功 */
export function addMcpNotice(
  name: string,
  r: {
    ok?: boolean
    name?: string
    warn?: string
    mcp?: { name?: string; key?: string; missingKey?: boolean }
    library?: { mcps?: { name: string; key?: string; missingKey?: boolean }[] }
  },
  keyInput = '',
): { text: string; warn: boolean } {
  const low = name.trim().toLowerCase()
  const libMatches = (r.library?.mcps ?? []).filter((m) => m.name.trim().toLowerCase() === low)
  const libHit = libMatches.find((m) => m.missingKey) ?? libMatches[0]
  const missing = r.mcp?.missingKey !== undefined ? !!r.mcp.missingKey : !!libHit?.missingKey
  const envName = r.mcp?.key || libHit?.key || keyInput.trim()
  if (missing) {
    return {
      warn: true,
      text: `已登记 MCP ${name}，但环境变量 ${envName || '密钥'} 未设置，当前不会生效`,
    }
  }
  if (r.warn) return { warn: true, text: `已添加 MCP ${name}（${r.warn}）` }
  return { warn: false, text: `已添加 MCP ${name}` }
}

const day = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
const GROUPS = [['skills', 'skill', '技能', '做的'], ['mcps', 'mcp', 'MCP', '接的'], ['plugins', 'plugin', '插件', '装的']] as const

/** Bot 自己找来的、要在这台电脑上跑的程序，和要把私下做的技能给全组用，先点一下。只停这一件 */
export function Slips() {
  const { lib, allow } = useStore()
  return (lib?.asks ?? []).filter((a) => a.may).map((a) => (
    <div key={a.id} className="ask ok-card">
      <div className="permit-h"><span className="permit-t">要你点头</span>{day(a.at)}</div>
      <p className="words">{a.line}</p>
      <div className="ops"><button className="op rec" onClick={() => allow(a.id, true)}>可以</button><button className="op" onClick={() => allow(a.id, false)}>不要</button></div>
    </div>
  ))
}

/** 添加外部 MCP 折叠表单（科研软件/仪器网关/外部服务） */
function AddMcpForm({ onDone }: { onDone: () => void }) {
  const { addMcp, notify } = useStore()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'http' | 'stdio'>('http')
  const [url, setUrl] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [key, setKey] = useState('')
  const [scope, setScope] = useState<'team' | 'self'>('self')
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const n = name.trim()
    if (!n) return setBad('请填写 MCP 名称（英文/数字/短横线）')
    const u = url.trim()
    if (kind === 'http' && !/^https?:/i.test(u)) return setBad('http 类型请填写完整服务地址（以 http 或 https 开头）')
    if (kind === 'stdio' && !command.trim()) return setBad('stdio 类型请填写启动命令')
    setBad('')
    setBusy(true)
    const parsedArgs = parseArgs(args)
    const r = await addMcp({
      name: n,
      kind,
      url: kind === 'http' ? url.trim() : '',
      command: kind === 'stdio' ? command.trim() : '',
      args: kind === 'stdio' ? parsedArgs : [],
      key: key.trim(),
      scope,
    })
    setBusy(false)
    if ('error' in r) return setBad(r.error)
    const notice = addMcpNotice(n, r, key)
    notify(notice.text)
    onDone()
  }

  return (
    <form className="mcp-add" onSubmit={(e) => void submit(e)}>
      <div className="mcp-grid">
        <div>
          <label className="f-l" htmlFor="mcp-name">名称</label>
          <input id="mcp-name" placeholder="如 zotero / hpc-jobs / lab-visa" value={name} onChange={(e) => { setName(e.target.value); setBad('') }} />
        </div>
        <div>
          <label className="f-l" htmlFor="mcp-kind">类型</label>
          <select id="mcp-kind" value={kind} onChange={(e) => { setKind(e.target.value as 'http' | 'stdio'); setBad('') }}>
            <option value="http">http（远程服务）</option>
            <option value="stdio">stdio（本机命令行）</option>
          </select>
        </div>
        <div>
          <label className="f-l" htmlFor="mcp-scope">作用域</label>
          <select id="mcp-scope" value={scope} onChange={(e) => setScope(e.target.value as 'team' | 'self')}>
            <option value="self">仅自己可用</option>
            <option value="team">全组共享</option>
          </select>
        </div>
      </div>
      {kind === 'http' ? (
        <div>
          <label className="f-l" htmlFor="mcp-url">服务地址 URL</label>
          <input id="mcp-url" placeholder="例如 localhost:8080/mcp（含协议头）" value={url} onChange={(e) => { setUrl(e.target.value); setBad('') }} />
        </div>
      ) : (
        <div className="mcp-grid two">
          <div>
            <label className="f-l" htmlFor="mcp-cmd">启动命令</label>
            <input id="mcp-cmd" placeholder="如 python3 或 npx" value={command} onChange={(e) => { setCommand(e.target.value); setBad('') }} />
          </div>
          <div>
            <label className="f-l" htmlFor="mcp-args">命令参数（空格分隔，可选）</label>
            <input id="mcp-args" placeholder="如 backend/tools/sci_templates/async_job_mcp.py" value={args} onChange={(e) => setArgs(e.target.value)} />
          </div>
        </div>
      )}
      <div>
        <label className="f-l" htmlFor="mcp-key">环境变量名（可选，仅填变量名不填密钥本身）</label>
        <input id="mcp-key" placeholder="如 ZOTERO_API_KEY" value={key} onChange={(e) => setKey(e.target.value)} />
      </div>
      <div className="own-a">
        <button className="btn pri" disabled={busy}>{busy ? '添加中…' : '确认添加'}</button>
        <button type="button" className="btn sec" disabled={busy} onClick={onDone}>取消</button>
        {bad && <span className="warn-t" role="alert">{bad}</span>}
      </div>
    </form>
  )
}

/** Bot 自己做的技能、接的 MCP、装的插件。自带的那些在另外三个页签里 */
export function Made() {
  const { lib, role, flip } = useStore()
  const [adding, setAdding] = useState(false)
  if (!lib) return <p className="mut pad">后端没开。</p>
  return (
    <>
      <Slips />
      {GROUPS.map(([key, what, name, did]) => (
        <section key={key} className="cat">
          <div className="cat-h">
            <h2>{name}<span>{lib[key].length} 个</span></h2>
            {key === 'mcps' && (
              <button type="button" className="btn sec" aria-expanded={adding} onClick={() => setAdding(!adding)}>
                <Icon name="plus" small />{adding ? '收起表单' : '添加外部 MCP'}
              </button>
            )}
          </div>
          {key === 'mcps' && adding && <AddMcpForm onDone={() => setAdding(false)} />}
          {lib[key].length === 0 && <p className="mut">还没有。</p>}
          <div className="grid">
            {lib[key].map((x) => (
              <div key={x.only + x.name} className={x.on ? 'sk' : 'sk off'}>
                <div className="made-h"><b>{x.name}</b><input type="checkbox" role="switch" className="sw" aria-label={`用${x.name}`} checked={x.on} onChange={() => flip(what, x)} /></div>
                <p>{x.when}</p>
                {(x.url || x.command || x.source) && <code>{x.url || x.source || [x.command, ...(x.args ?? [])].join(' ')}</code>}
                {x.missingKey && <p className="warn-t">环境变量 {x.key || '密钥'} 未设置，当前不会生效</p>}
                <em>{x.bot && isBot(x.bot) && `${spaced(botOf(x.bot).name)}替`}{x.by === role ? '你' : MEMBERS[x.by]?.name}{did}，{day(x.at)}{what === 'skill' && x.version && x.version !== '1' && `，第 ${x.version} 版`}</em>
                {x.only && <em><Icon name="lock" small />只有你看得到</em>}
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}
