import { useEffect, useRef, useState, type FormEvent } from 'react'
import './research.css'
import { ResearchMap } from './ResearchMap'
import {
  projectStorageKey,
  taskTone,
  type ResearchAsset as Asset,
  type ResearchData as Data,
  type ResearchProject as Project,
  type ResearchRow as Row,
  type ResearchTask as Task,
} from './researchModel'
import { useStore } from './store'

type Fields = Record<string, unknown>
const tabs = ['研究锚点', '共享文件', '任务与成果', '研究地图', '项目讨论', '个人 Bot', '项目成员']
const CREATE_TAB = tabs.length
const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const read = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error('无法读取文件'))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })

export function Research({ user, group, mentor }: { user: string; group: string; mentor: boolean }) {
  const { research } = useStore()
  const storage = projectStorageKey(group, user)
  const initialTab = (() => {
    const raw = Number(new URLSearchParams(location.search).get('tab'))
    return Number.isInteger(raw) && raw >= 0 && raw < tabs.length ? raw : 0
  })()
  const [data, set] = useState<Data>()
  const [tab, show] = useState(initialTab)
  const wantTab = useRef<number | null>(initialTab)
  const [error, warn] = useState('')
  const [busy, wait] = useState(false)
  const [folder, choose] = useState('')
  const [bot, select] = useState('')
  const [proposal, preview] = useState('')
  const [view, display] = useState('')
  const serial = useRef(0)
  const screen = useRef(0)
  const p = data?.project
  const people = data?.people ?? {}
  const name = (id: string) => people[id] ?? '原成员'
  const stamp = (r: Row) => name(r.by) + ' · ' + new Date(r.at).toLocaleString()
  const current = data?.bots?.find((b) => b.id === bot)
  const change = (i: number) => {
    screen.current++
    show(i)
    warn('')
    preview('')
    display('')
  }
  async function run(op: string, fields: Fields = {}, file?: File) {
    const origin = screen.current
    const ticket = ++serial.current
    wait(true)
    warn('')
    try {
      if (file) {
        if (!file.name || file.size > 33554432) throw Error('请选择 32 MB 以内的文件')
        fields.content = await read(file)
      }
      const response = await research(user, group, { op, project: p?.id, rev: p?.rev, ...fields })
      const result = await response.json()
      if (ticket !== serial.current) return false
      if (!response.ok) throw Error(result.error || '请求失败')
      if (op === 'create' || (op === 'list' && p?.id !== result.project?.id)) {
        const nextTab = op === 'list' && wantTab.current !== null ? wantTab.current : 0
        wantTab.current = null
        change(nextTab)
        choose('')
        select('')
      }
      if (op === 'removeFolder' || (folder && !result.project?.folders.some((f: Row) => f.id === folder))) choose('')
      if (op === 'ask' && origin === screen.current) preview(result.chat.at(-1).answer)
      if (op === 'folders' || op === 'anchor') preview('')
      if (result.project) localStorage.setItem(storage, result.project.id)
      else localStorage.removeItem(storage)
      set(result)
      return true
    } catch (e) {
      if (ticket === serial.current) {
        if (op === 'list') {
          set(undefined)
          change(0)
          localStorage.removeItem(storage)
        }
        warn(msg(e))
      }
      return false
    } finally {
      if (ticket === serial.current) wait(false)
    }
  }
  useEffect(() => {
    const saved = localStorage.getItem(storage)
    void run('list', { project: saved }).then((ok) => {
      if (!ok && saved) void run('list', { project: null })
    })
  }, [])
  async function get(f: Asset, inspect = false) {
    const origin = screen.current
    try {
      const response = await research(user, group, { op: 'download', project: p?.id, id: f.id })
      if (!response.ok) throw Error((await response.json()).error)
      const blob = await response.blob()
      if (inspect) {
        const text = await blob.slice(0, 60000).text()
        if (origin !== screen.current) return
        display(text.includes('\u0000') || text.includes('�') ? '请下载后用对应软件查看该格式。' : text || '空文件')
        return
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = f.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (e) {
      warn(msg(e))
    }
  }
  function form(op: string, extras: Fields = {}) {
    return async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      const el = e.currentTarget,
        d = new FormData(el),
        fields: Fields = { ...Object.fromEntries(d), ...extras }
      if (['create', 'edit'].includes(op)) fields.members = d.getAll('members')
      if (op === 'folders') fields.names = lines(String(d.get('names')))
      if (op === 'ask' || op === 'submit') fields.files = d.getAll('files')
      if (op === 'ask') {
        if (!confirm('发送给已配置的 Codex 模型？包含题目、方向、锚点、任务标题与状态、职责、问题和勾选的文件内容。'))
          return
        fields.consent = true
      }
      const file = d.get('file')
      if (file instanceof File) {
        fields.name = file.name
        delete fields.file
      }
      if (await run(op, fields, file instanceof File ? file : undefined)) el.reset()
    }
  }
  function settings(project?: Project) {
    return (
      <form key={String(project?.id) + ':' + project?.rev} onSubmit={form(project ? 'edit' : 'create')}>
        <h2>{project ? '项目设置' : '创建空白科研项目'}</h2>
        <input name="title" placeholder="项目题目" defaultValue={project?.title} required />
        <textarea name="direction" placeholder="研究方向" defaultValue={project?.direction} />
        <b>选择成员</b>
        <small>仅勾选的组员和创建者可访问本项目全部共享内容。私聊只留在本机。</small>
        <div>
          {Object.entries(people).map(([id, text]) => (
            <label key={id}>
              <input
                type="checkbox"
                name="members"
                value={id}
                disabled={id === data?.me}
                defaultChecked={id === data?.me || project?.members.includes(id)}
              />
              {text} · {id.slice(0, 4)}
            </label>
          ))}
        </div>
        <button className="primary">{project ? '保存设置' : '确认创建'}</button>
      </form>
    )
  }
  function checks() {
    return p?.files.map((f) => (
      <label key={f.id}>
        <input name="files" type="checkbox" value={f.id} />
        {p.folders.find((x) => x.id === f.folder)?.name || '根目录'} / {f.name} v{f.version} · {f.id.slice(0, 5)}
      </label>
    ))
  }
  function ai(question: string) {
    return (
      <form onSubmit={form('ask', { question })}>
        <button>✧ 请 AI 建议</button>
      </form>
    )
  }
  function task(t: Task) {
    const mine = t.person === data?.me
    return (
      <article key={t.id}>
        <small>
          {p?.anchors.find((a) => a.id === t.anchor)?.kind || t.source || '独立任务'} ·{' '}
          {t.person ? name(t.person) : '开放领取'}
        </small>
        <h3>
          {t.title}　<em className={`st-${taskTone(t.state)}`}>{t.state}</em>
        </h3>
        {t.history.map((h, i) => (
          <div className="hist-item" key={h.at + '-' + i}>
            <small>
              {stamp(h)} · {h.state}
            </small>
            <div className="hist-line">
              {h.text && <span>{h.text}</span>}
              {h.files.length > 0 && (
                <span className="hist-files">
                  {h.files.map((id) => {
                    const f = p?.files.find((x) => x.id === id)
                    return (
                      f && (
                        <button key={id} type="button" onClick={() => get(f)}>
                          {f.name} v{f.version} ↓
                        </button>
                      )
                    )
                  })}
                </span>
              )}
            </div>
          </div>
        ))}
        {t.state === '待领取' && <button onClick={() => run('claim', { id: t.id })}>领取任务</button>}
        {mine && ['待执行', '进行中', '需调整'].includes(t.state) && (
          <>
            <form onSubmit={form('progress', { id: t.id })}>
              <input name="text" placeholder="进度说明" />
              <button>更新进度</button>
            </form>
            <form onSubmit={form('submit', { id: t.id })}>
              <input name="text" placeholder="成果说明" />
              <div>{checks()}</div>
              <button className="primary">提交成果</button>
            </form>
          </>
        )}
        {mentor && t.state === '待审核' && (
          <>
            {['return', 'final'].map((action) => (
              <form key={action} onSubmit={form(action, { id: t.id })}>
                <input name="text" placeholder={action === 'return' ? '调整意见' : '定稿意见'} />
                <button>{action === 'return' ? '退回调整' : '确认定稿'}</button>
              </form>
            ))}
          </>
        )}
      </article>
    )
  }
  return (
    <div className="research">
      <aside>
        <strong>ScienceFlow</strong>
        <small>
          {group}　/　{data && name(data.me)}
        </small>
        <h3>科研项目</h3>
        {data?.projects.map((x) => (
          <button
            key={x.id}
            className={x.id === p?.id && tab !== CREATE_TAB ? 'selected' : ''}
            onClick={() => run('list', { project: x.id })}
          >
            {x.title}
          </button>
        ))}
        {mentor && <button onClick={() => change(CREATE_TAB)}>＋ 新建项目</button>}
        <footer>
          <a href="/#/map">全局研究地图</a>
          <a href="/#/me">账号和成员</a>
          <a href="/">返回演示项目</a>
        </footer>
      </aside>
      <main>
        <header>
          <div>
            <small>科研工作台　/　{tab === CREATE_TAB ? '新建' : p ? tabs[tab] : '项目列表'}</small>
            <h1>{tab === CREATE_TAB ? '新建项目' : p?.title || '选择项目'}</h1>
          </div>
          <button onClick={() => run('list')}>刷新</button>
        </header>
        {busy && <small>正在处理…</small>}
        {error && <p role="alert">{error}</p>}
        {tab === CREATE_TAB && mentor && data ? (
          settings()
        ) : !p ? (
          <article>
            {data?.projects.length
              ? '从左侧打开项目。'
              : mentor
                ? '点击左侧「新建项目」开始。'
                : '暂时没有项目，请联系导师加入。'}
          </article>
        ) : (
          <>
            <p>{p.direction || '研究方向待补充'}</p>
            <nav>
              {tabs.map((x, i) => (
                <button key={x} className={i === tab ? 'selected' : ''} onClick={() => change(i)}>
                  {x}
                </button>
              ))}
            </nav>
            <section key={p.id + ':' + tab + ':' + p.rev}>
              {tab === 0 && (
                <>
                  {!p.anchors.length && <p>还没有锚点。可从研究问题、假说、方法、数据要求或目标开始。</p>}
                  {mentor && ai('根据课题和进展建议一个研究锚点，只返回该锚点正文。')}
                  {p.anchors.map((a) =>
                    mentor ? (
                      <article key={a.id}>
                        <form onSubmit={form('anchor', { id: a.id })}>
                          <input name="kind" defaultValue={a.kind} />
                          <textarea name="text" defaultValue={a.text} />
                          <button>保存修改</button>
                          <button
                            type="button"
                            onClick={() => confirm('删除锚点？保留关联任务。') && run('removeAnchor', { id: a.id })}
                          >
                            删除
                          </button>
                        </form>
                      </article>
                    ) : (
                      <article key={a.id}>
                        <h3>{a.kind || '研究锚点'}</h3>
                        <p>{a.text}</p>
                      </article>
                    ),
                  )}
                  {mentor && (
                    <form key={proposal} onSubmit={form('anchor')}>
                      <input name="kind" placeholder="自定义锚点类型，如假说" />
                      <textarea name="text" placeholder="内容可留空" defaultValue={proposal} />
                      <button className="primary">{proposal ? '确认采用锚点' : '添加锚点'}</button>
                    </form>
                  )}
                </>
              )}
              {tab === 1 && (
                <>
                  {mentor && (
                    <>
                      {ai('根据题目、锚点和进度推荐共享目录，只输出一级目录名称，每行一个，不加编号或解释。')}
                      <form key={proposal} onSubmit={form('folders')}>
                        <textarea name="names" defaultValue={proposal} placeholder="目录预览与调整，每行一个文件夹" />
                        <button>确认添加目录</button>
                      </form>
                    </>
                  )}
                  <form onSubmit={form('upload', { folder })}>
                    <select value={folder} onChange={(e) => choose(e.target.value)}>
                      <option value="">根目录</option>
                      {p.folders.map((f) => (
                        <option value={f.id} key={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                    <input type="file" name="file" required />
                    <button className="primary">上传文件</button>
                    <small>单个文件 ≤ 32 MB。同目录同名文件会追加版本，保留历史。</small>
                  </form>
                  {mentor && folder && (
                    <form key={folder} onSubmit={form('rename', { id: folder })}>
                      <input name="name" defaultValue={p.folders.find((x) => x.id === folder)?.name} />
                      <button>重命名</button>
                      <button
                        type="button"
                        onClick={() =>
                          confirm('删除目录并将文件全部移到根目录？') && run('removeFolder', { id: folder })
                        }
                      >
                        删除目录
                      </button>
                    </form>
                  )}
                  {!p.files.some((x) => x.folder === folder) && <p>此目录还没有文件。</p>}
                  {p.files
                    .filter((x) => x.folder === folder)
                    .reverse()
                    .map((f) => (
                      <article key={f.id}>
                        <b>
                          {f.name}　v{f.version}
                        </b>
                        <small>
                          {stamp(f)} · {f.size} B · {f.id.slice(0, 5)}
                        </small>
                        <button onClick={() => get(f, true)}>预览文本</button>
                        <button onClick={() => get(f)}>下载</button>
                      </article>
                    ))}
                  {view && <pre>{view}</pre>}
                </>
              )}
              {tab === 2 && (
                <>
                  {mentor && (
                    <form onSubmit={form('assign')}>
                      <input name="title" placeholder="任务名称" required />
                      <select name="anchor">
                        <option value="">选择关联锚点</option>
                        {p.anchors.map((a) => (
                          <option value={a.id} key={a.id}>
                            {a.kind} · {a.text.slice(0, 30)}
                          </option>
                        ))}
                      </select>
                      <select name="person">
                        <option value="">组员自由领取</option>
                        {p.members.map((id) => (
                          <option key={id} value={id}>
                            {name(id)} · {id.slice(0, 4)}
                          </option>
                        ))}
                      </select>
                      <button className="primary">发布任务</button>
                    </form>
                  )}
                  {!p.tasks.length && <p>暂时没有任务。</p>}
                  {p.tasks.map(task)}
                </>
              )}
              {tab === 3 && (
                <ResearchMap
                  project={p}
                  people={people}
                  mentor={mentor}
                  onDownload={(f) => void get(f)}
                  onJumpWorkbench={(nextTab) => change(nextTab)}
                  embedded
                />
              )}
              {tab === 4 && (
                <>
                  <form onSubmit={form('message')}>
                    <textarea name="text" placeholder="所有项目成员可见" required />
                    <button className="primary">发布讨论</button>
                  </form>
                  {p.messages
                    .slice()
                    .reverse()
                    .map((x) => (
                      <article key={x.id}>
                        <small>{stamp(x)}</small>
                        <p>{x.text}</p>
                      </article>
                    ))}
                </>
              )}
              {tab === 5 && (
                <>
                  <small>个人配置与问答仅保存在本机本项目。每次独立提问，确认后发送给 Codex。</small>
                  <select value={bot} onChange={(e) => select(e.target.value)}>
                    <option value="">默认助手 / 新建 Bot</option>
                    {data?.bots.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                  <form key={bot} onSubmit={form('bot', { id: bot })}>
                    <input name="name" placeholder="Bot 名称" defaultValue={current?.name} required />
                    <textarea name="job" placeholder="职责和偏好" defaultValue={current?.job} />
                    <button>{current ? '保存配置' : '创建 Bot'}</button>
                  </form>
                  <form onSubmit={form('ask', { id: bot })}>
                    <textarea name="question" placeholder="输入私聊问题" required />
                    <small>引用共享资料（最多 5 份，每份 ≤ 64 KB，UTF-8 文本）</small>
                    <div>{checks()}</div>
                    <button className="primary">发送给 Codex</button>
                  </form>
                  {data?.chat
                    .slice()
                    .reverse()
                    .map((x, i) => (
                      <article key={i}>
                        <small>{x.bot}</small>
                        <b>{x.question}</b>
                        <p>{x.answer}</p>
                      </article>
                    ))}
                </>
              )}
              {tab === 6 && (mentor ? settings(p) : p.members.map((id) => <article key={id}>{name(id)}</article>))}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
