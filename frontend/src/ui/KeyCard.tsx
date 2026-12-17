/*
 * Portions adapted from Orca (github.com/stablyai/orca):
 *   - src/renderer/src/components/settings/voice/OpenAiCompatibleProviderDialog.tsx
 *   - src/shared/speech/openai-compatible-endpoint.ts
 *   - src/renderer/src/components/agent/AgentLaunchInstallPrompt.tsx
 *   - src/renderer/src/lib/agent-catalog/agent-catalog-entries-secondary.ts
 *
 * MIT License
 * Copyright (c) 2026 Lovecast Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Role } from '../domain/types'
import { useStore } from '../store'
import { Icon } from './Icon'

type Provider = 'codex' | 'codebuddy'

/** 后端给的单个引擎状态。永远只有最后四位，拿不到整个 key */
interface Status {
  set: boolean
  tail?: string
  url?: string
  urlEnv?: boolean
  model?: string
  modelEnv?: boolean
  models?: string[]
  at?: string
  env?: boolean
  checked?: boolean
  /** 张老师从服务器发来的 */
  team?: boolean
  /** CodeBuddy CLI 本机安装检测与一键下载/安装配置 */
  installed?: boolean
  downloadUrl?: string
  installCmd?: string
}

interface Panel {
  active: Provider
  codex: Status
  codebuddy: Status
  checked?: boolean
}

type Body = { provider?: Provider; key?: string; url?: string; model?: string; useOnly?: boolean; install?: boolean }
type Got = Panel | { error: string } | 'off'

const cleanEnd = (u: string) => u.trim().replace(/\/+$/, '').replace(/\/(models|responses|chat\/completions)\/*$/, '')

function toPanel(x: unknown): Got {
  if (!x || typeof x !== 'object') return 'off'
  const o = x as Record<string, unknown>
  if (typeof o.error === 'string') return { error: o.error }
  if ((o.active === 'codex' || o.active === 'codebuddy') && o.codex && o.codebuddy) {
    return o as unknown as Panel
  }
  if (typeof o.set === 'boolean') {
    const st = o as unknown as Status
    return { active: 'codex', codex: st, codebuddy: { set: false, env: false }, checked: st.checked }
  }
  return 'off'
}

const panelWatchers = new Set<() => void>()
const bumpPanels = () => { for (const fn of panelWatchers) fn() }

/** 后端没开，或者答的不是我们要的，都算没开 */
async function ask(as: Role, method: 'GET' | 'PUT' | 'DELETE', body?: Body): Promise<Got> {
  try {
    const headers: Record<string, string> = { 'x-sf-providers': '1', ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) }
    const r = await fetch(`/api/key?as=${as}`, { method, cache: 'no-store', headers, ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }) })
    const got = toPanel(await r.json())
    if (method !== 'GET' && got !== 'off' && !('error' in got)) bumpPanels()
    return got
  } catch {
    return 'off'
  }
}

/** 我自己的 Agent（Codex / CodeBuddy）、一键下载安装入口、请求地址与 API key */
export function KeyCard() {
  const { notify, role, checkAgent } = useStore()
  const [panel, setPanel] = useState<Panel | 'off' | null>(null)
  const [tab, setTab] = useState<Provider>('codex')
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [text, setText] = useState('')
  const [bad, setBad] = useState('')
  const [busy, setBusy] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [sure, setSure] = useState(false)
  const [change, setChange] = useState(false)

  useEffect(() => {
    let on = true
    const pull = () => void ask(role, 'GET').then((x) => {
      if (!on) return
      if (x === 'off' || 'error' in x) return setPanel('off')
      setPanel(x)
      setTab(x.active)
      setUrl(x[x.active].url ?? '')
      setModel(x[x.active].model ?? '')
    })
    pull()
    panelWatchers.add(pull)
    return () => { on = false; panelWatchers.delete(pull) }
  }, [role])

  if (!panel) return <p className="mut">正在看……</p>
  if (panel === 'off') return <p className="mut">后端没开，现在填不了</p>

  const now = panel[tab]
  const pickTab = (next: Provider) => {
    setTab(next)
    setUrl(panel[next].url ?? '')
    setModel(panel[next].model ?? '')
    setText('')
    setBad('')
    setSure(false)
    setChange(false)
  }

  const send = async (method: 'PUT' | 'DELETE', body: Body, done: (x: Panel) => string) => {
    setBusy(true)
    setBad('')
    const x = await ask(role, method, body)
    setBusy(false)
    if (x === 'off') return setBad('后端没开，没有保存')
    if ('error' in x) return setBad(x.error)
    setPanel(x)
    setText('')
    setUrl(x[tab].url ?? '')
    setModel(x[tab].model ?? '')
    setChange(false)
    setSure(false)
    checkAgent()
    notify(done(x))
  }

  const install = async () => {
    setInstalling(true)
    setBad('')
    const x = await ask(role, 'PUT', { provider: 'codebuddy', install: true })
    setInstalling(false)
    if (x === 'off') return setBad('后端没开，无法安装')
    if ('error' in x) return setBad(x.error)
    setPanel(x)
    setTab(x.active)
    checkAgent()
    notify('CodeBuddy 装好了，已切换')
  }

  const copyCmd = () => {
    if (!now.installCmd) return
    navigator.clipboard.writeText(now.installCmd).then(() => notify('安装命令已复制'), () => notify('浏览器不让复制，请手动复制'))
  }

  const activeUrl = now.urlEnv ? (now.url ?? '') : url
  const cleanedActive = cleanEnd(activeUrl)
  const keepsKey = !now.env && !now.urlEnv && !!now.tail && !now.team && !!cleanedActive && cleanedActive === cleanEnd(now.url ?? '')
  const canSave = !busy && !installing && (!!text.trim() || keepsKey || !!activeUrl.trim())
  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    const nextModel = activeUrl.trim() && !now.modelEnv ? model : ''
    void send(
      'PUT',
      { provider: tab, key: text, url: now.urlEnv ? '' : url, model: nextModel },
      (x) => {
        const cur = x[tab]
        const suffix = cur.model ? `（模型 ${cur.model}）` : ''
        if (cur.tail) return (x.checked ? '存好了，这个 key 能用' : '存下了，已切到' + (tab === 'codebuddy' ? ' CodeBuddy' : ' Codex')) + suffix
        return (x.checked ? '存好了，请求地址已连上' : '存下了，但现在没法确认能不能连上') + suffix
      },
    )
  }

  const typing = !now.env && (!now.set || change)
  const canDrop = !now.urlEnv || !!now.tail
  const isCb = tab === 'codebuddy'
  const canSwitch = panel.active !== tab && (tab === 'codex' || !!now.installed || now.set)
  const quickModels = !typing && !sure && !now.env && !now.urlEnv && !now.modelEnv && !now.team && !!now.url && (now.models?.length ?? 0) > 1 ? (now.models ?? []) : []
  const formModels = typing && !!cleanedActive && !now.modelEnv && cleanedActive === cleanEnd(now.url ?? '') ? (now.models ?? []) : []

  return (
    <>
      <div className="key-tabs" role="tablist" aria-label="选择 Agent 引擎">
        {(['codex', 'codebuddy'] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={tab === p}
            className={tab === p ? 'on' : ''}
            onClick={() => pickTab(p)}
          >
            {p === 'codex' ? 'Codex' : 'CodeBuddy'}
            {panel.active === p && <i>当前</i>}
          </button>
        ))}
      </div>

      {isCb && (
        <div className="cb-bar">
          <i className={now.installed ? 'dot g' : 'dot a'} />
          <span>{now.installed ? '本机已装 CodeBuddy CLI' : '本机还没装 CodeBuddy CLI'}</span>
          <span className="key-ops">
            {now.downloadUrl && (
              <a className="btn sec" href={now.downloadUrl} target="_blank" rel="noopener noreferrer">
                官网下载
              </a>
            )}
            {!now.installed && (
              <button type="button" className="btn pri" disabled={installing || busy} onClick={() => void install()}>
                {installing ? '正在安装…' : '一键安装'}
              </button>
            )}
            {!now.installed && now.installCmd && (
              <button type="button" className="btn sec" onClick={copyCmd}>
                复制安装命令
              </button>
            )}
            {canSwitch && (
              <button type="button" className="btn pri" disabled={busy || installing} onClick={() => void send('PUT', { provider: 'codebuddy', useOnly: true }, () => '已改用 CodeBuddy')}>
                改用 CodeBuddy
              </button>
            )}
          </span>
        </div>
      )}

      <div className="key-now">
        <i className={now.set ? 'dot g' : 'dot x'} />
        <b>{now.set ? (now.tail ? `已填，最后四位 ${now.tail}` : '已设请求地址') : isCb && now.installed ? '未填专属 key（默认用本机登录）' : '还没填'}</b>
        {now.url && <span className="mut key-url">{now.url}</span>}
        {now.model && <span className="key-model">{now.model}</span>}
        {(now.env || now.urlEnv || now.modelEnv) && <span className="mut">来自环境变量</span>}
        {now.team && <span className="mut">张老师发的</span>}
        {now.at && <time>{new Date(now.at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</time>}
        <span className="key-ops">
          {!isCb && canSwitch && !sure && (
            <button type="button" className="btn sec" disabled={busy} onClick={() => void send('PUT', { provider: 'codex', useOnly: true }, () => '已改用 Codex')}>
              改用 Codex
            </button>
          )}
          {now.set && !now.env && !change && !sure && (
            <>
              <button type="button" className="btn sec" onClick={() => { setUrl(now.url ?? ''); setModel(now.model ?? ''); setText(''); setBad(''); setChange(true) }}>{now.tail ? '换一个' : '修改'}</button>
              {canDrop && <button type="button" className="btn sec" onClick={() => setSure(true)}>删掉</button>}
            </>
          )}
          {sure && (
            <>
              <button type="button" className="btn sec" disabled={busy} onClick={() => void send('DELETE', { provider: tab }, () => '删掉了')}>确定删掉</button>
              <button type="button" className="btn sec" autoFocus onClick={() => setSure(false)}>不删</button>
            </>
          )}
        </span>
      </div>

      {quickModels.length > 1 && (
        <div className="key-models" role="group" aria-label="切换网关模型">
          <span className="mut">模型</span>
          {quickModels.map((m) => (
            <button
              key={m}
              type="button"
              className={now.model === m ? 'on' : ''}
              disabled={busy || installing}
              onClick={() => {
                if (now.model === m) return
                void send('PUT', { provider: tab, key: '', url: now.url ?? '', model: m }, () => `已切到模型 ${m}`)
              }}
            >
              {m}
            </button>
          ))}
        </div>
      )}

      {typing && (
        <form className="key-form" onSubmit={save}>
          <input
            type="text"
            aria-label={isCb ? 'CodeBuddy 请求地址' : '请求地址'}
            placeholder={isCb ? '请求地址（选填，留空走 CodeBuddy 默认服务）' : '请求地址（选填，留空走 OpenAI）'}
            autoComplete="off"
            spellCheck={false}
            disabled={busy || installing || !!now.urlEnv}
            value={activeUrl}
            onChange={(e) => {
              const next = e.target.value
              if (cleanEnd(next) !== cleanEnd(now.url ?? '') && model === (now.model ?? '')) setModel('')
              setUrl(next)
              setBad('')
            }}
          />
          {!!activeUrl.trim() && (
            <>
              <input
                type="text"
                aria-label="模型名称"
                placeholder="模型名称（选填，留空自动识别网关可用模型）"
                autoComplete="off"
                spellCheck={false}
                disabled={busy || installing || !!now.modelEnv}
                value={now.modelEnv ? (now.model ?? '') : model}
                onChange={(e) => { setModel(e.target.value); setBad('') }}
              />
              {formModels.length > 0 && (
                <div className="key-models" role="group" aria-label="网关可用模型">
                  <span className="mut">可用</span>
                  {formModels.map((m) => (
                    <button key={m} type="button" className={model === m ? 'on' : ''} onClick={() => setModel(m)}>
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          <div className="acct-link">
            <input
              type="password"
              aria-label={isCb ? 'CodeBuddy 的 key' : 'OpenAI 的 key'}
              placeholder={keepsKey ? `留空保留最后四位 ${now.tail} 的 key` : activeUrl.trim() ? '粘贴 key（本机服务可留空）' : isCb ? '粘贴 CodeBuddy key' : '粘贴 key，sk- 开头'}
              autoComplete="off"
              spellCheck={false}
              autoFocus={change}
              disabled={busy || installing}
              value={text}
              onChange={(e) => { setText(e.target.value); setBad('') }}
            />
            <button className="btn pri" disabled={!canSave}>{busy ? '正在确认' : '保存'}</button>
            {change && <button type="button" className="btn sec" onClick={() => { setChange(false); setText(''); setUrl(now.url ?? ''); setModel(now.model ?? ''); setBad('') }}>取消</button>}
          </div>
        </form>
      )}
      {bad && <p className="warn-t" role="alert">{bad}</p>}
    </>
  )
}

/** 聊天输入栏左下角的内联模型与引擎切换器（对齐 Orca 输入栏模型下拉） */
export function ModelPicker() {
  const { role, agent, engine, checkAgent, notify, go } = useStore()
  const [panel, setPanel] = useState<Panel | null>(null)
  const [open, setOpen] = useState(false)
  const [viewTab, setViewTab] = useState<Provider>(engine)
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let on = true
    const pull = () => void ask(role, 'GET').then((x) => {
      if (!on || x === 'off' || 'error' in x) return
      setPanel(x)
      setViewTab(x.active)
    })
    pull()
    panelWatchers.add(pull)
    return () => { on = false; panelWatchers.delete(pull) }
  }, [role, engine, agent])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('pointerdown', down, true)
    addEventListener('keydown', key)
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', key) }
  }, [open])

  if (agent === 'off' || !panel) return null

  const activeProv = panel.active
  const activeSt = panel[activeProv]
  const curSt = panel[viewTab]
  const engineLabel = (p: Provider) => (p === 'codebuddy' ? 'CodeBuddy' : 'Codex')
  const buttonLabel = activeSt.model || `${engineLabel(activeProv)} 默认`
  const models = curSt.models?.length ? curSt.models : (curSt.model ? [curSt.model] : [])

  const pickEngine = async (next: Provider) => {
    setViewTab(next)
    if (panel.active === next) return
    const target = panel[next]
    if (next === 'codebuddy' && !target.installed && !target.set) return
    setBusy(true)
    const got = await ask(role, 'PUT', { provider: next, useOnly: true })
    setBusy(false)
    if (got === 'off' || 'error' in got) {
      if (got !== 'off') notify(got.error)
      return
    }
    setPanel(got)
    checkAgent()
    notify(`已切到 ${engineLabel(next)}${got[next].model ? ` · ${got[next].model}` : ''}`)
  }

  const pickModel = async (m: string, prov: Provider = viewTab) => {
    const clean = m.trim()
    if (!clean) return
    const st = panel[prov]
    if (!st.set && !(prov === 'codebuddy' && st.installed)) {
      setOpen(false)
      go('me')
      notify('先填好 API key 或网关地址')
      return
    }
    setBusy(true)
    const got = await ask(role, 'PUT', { provider: prov, key: '', url: st.url ?? '', model: clean })
    setBusy(false)
    if (got === 'off' || 'error' in got) {
      if (got !== 'off') notify(got.error)
      return
    }
    let latest = got
    if (latest.active !== prov) {
      const switched = await ask(role, 'PUT', { provider: prov, useOnly: true })
      if (switched !== 'off' && !('error' in switched)) latest = switched
    }
    setPanel(latest)
    setCustom('')
    setOpen(false)
    checkAgent()
    notify(`已切到模型 ${clean}`)
  }

  return (
    <div className="mpick" ref={box}>
      <button
        type="button"
        className={`mpick-b${open ? ' on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`切换模型，当前 ${buttonLabel}`}
        title={`${engineLabel(activeProv)}${activeSt.model ? ` · ${activeSt.model}` : ''}`}
        onClick={() => { setViewTab(panel.active); setOpen(!open) }}
      >
        <Icon name="spark" small />
        <span className="mpick-t">{buttonLabel}</span>
        {activeSt.model && <em className="mpick-e">{engineLabel(activeProv)}</em>}
        <Icon name="down" small />
      </button>
      {open && (
        <div className="mpick-m" role="dialog" aria-label="选择模型与引擎">
          <div className="mpick-tabs" role="tablist">
            {(['codebuddy', 'codex'] as const).map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={viewTab === p}
                className={viewTab === p ? 'on' : ''}
                disabled={busy}
                onClick={() => void pickEngine(p)}
              >
                {engineLabel(p)}
                {panel.active === p && <i>当前</i>}
              </button>
            ))}
          </div>
          {models.length > 0 ? (
            <div className="mpick-list" role="listbox" aria-label="可选模型">
              {models.map((m) => {
                const selected = panel.active === viewTab && curSt.model === m
                return (
                  <button
                    key={m}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={selected ? 'on' : ''}
                    disabled={busy}
                    onClick={() => void pickModel(m)}
                  >
                    <span>{m}</span>
                    {selected && <Icon name="check" small />}
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="mpick-empty">{curSt.set ? '当前走默认模型，可在下方直接指定模型名' : '还未配置该引擎的请求地址或 key'}</p>
          )}
          {!!curSt.url && !curSt.modelEnv && (
            <div className="mpick-in">
              <input
                type="text"
                aria-label="自定义模型名"
                placeholder="输入其他模型名回车…"
                value={custom}
                disabled={busy}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.stopPropagation()
                    void pickModel(custom)
                  }
                }}
              />
              {custom.trim() && (
                <button type="button" className="btn sec" disabled={busy} onClick={() => void pickModel(custom)}>
                  切换
                </button>
              )}
            </div>
          )}
          <div className="mpick-f">
            <button type="button" className="link" onClick={() => { setOpen(false); go('me') }}>
              管理 API key 与请求地址…
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
