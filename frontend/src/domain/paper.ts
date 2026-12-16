/**
 * 写作台右边那份稿子。全课题一份，分几个小节，旧的几稿都留着。
 * 从三样东西推出来，不另存：演示线的几稿、Bot 写的每一段（para 事件）、人自己动手改的。
 * 别人私下的活后端不会推过来，所以各人看到的只有大家的，加上自己的。
 */
import { isBot } from './bots'
import { plainText, runRedlines } from './checks'
import { when, type Ev } from './fold'
import { orderOf, type Run } from './runs'
import { OLD, changedAnchor, currentDraft, draftName } from './state'
import { num } from './stats'
import type { AppState, BotId, Draft, Party, Role, Seg, Show } from './types'

/** op：最后一次是哪一下改的，变了就是刚改过。t：哪一刻写的，演示线的没有 */
export interface Para { id: string; segs: Seg[]; by: Party; op: string; t?: number; warn?: string; lacks?: boolean; only?: Role }
/** run：哪趟活写的；draft：演示线的哪一稿 */
export interface Version { id: string; name: string; at: string; by: Party; paras: Para[]; run?: string; draft?: Draft['id']; pen?: boolean; only?: Role }
/** now：现在用的是第几稿 */
export interface Part { name: string; versions: Version[]; now: number }
/** 说了没说清是哪个小节的，都进这里 */
export const LOOSE = '草稿'
export const RESULT = '结果解读'

/** 放过的录制，和后端推来的是同一种事件 */
export interface Reel { show: Show; events: Ev[] }

type Op = { key: number[] } & (
  | { t: 'para'; e: Ev; root: string; bot: Party; ids: string[] }
  | { t: 'draft'; d: Draft }
  | { t: 'pen'; i: number }
)
const before = (a: Op, b: Op) => { for (let i = 0; i < 3; i++) if ((a.key[i] ?? 0) !== (b.key[i] ?? 0)) return (a.key[i] ?? 0) - (b.key[i] ?? 0); return 0 }

/** 一稿里有空行，就是几段 */
export function split(segs: Seg[]): Seg[][] {
  const out: Seg[][] = [[]]
  for (const x of segs) {
    const [first, ...more] = typeof x === 'string' ? x.split(/\n\s*\n/) : [x]
    out.at(-1)!.push(first)
    for (const y of more) out.push([y])
  }
  return out.map((p) => p.filter((x) => x !== '')).filter((p) => p.length)
}
/** 人改过字以后，没动的数字还认得出来自哪张表 */
export function relink(text: string, old: Seg[]): Seg[] {
  const out: Seg[] = []
  let rest = text
  const refs = (list: Seg[]): Extract<Seg, { ref: unknown }>[] => list.flatMap((x) => (typeof x === 'string' ? [] : 'ref' in x ? [x] : refs(x.text)))
  for (const r of refs(old)) {
    const at = rest.indexOf(num(r.ref))
    if (at < 0) continue
    if (at) out.push(rest.slice(0, at))
    out.push(r)
    rest = rest.slice(at + num(r.ref).length)
  }
  return rest ? [...out, rest] : out
}

const CLAIM = { backlink: '有数字找不到出处', claim: '橙色这句还没有检验', unit: '没取对数的变量，读成了百分比' }

/** open：连了课题组服务器，稿子全组都看得到，对话还是各人的 */
/** 连了服务器，自己刚写、刚改，服务器还没排好的，先放在最后 */
export const LATE = 1e9
export function paperOf(s: AppState, me: Role, events: Ev[], reels: Reel[] = [], open = false): Part[] {
  const ops: Op[] = []
  const take = (list: Ev[], ids: (run: string) => string[], key: (e: Ev, i: number) => number[], since = 0) => {
    const bots = new Map<string, BotId>()
    const told = new Map<string, string[]>()
    list.forEach((e, i) => {
      if (e.kind === 'start' && Date.parse(e.at) >= since) {
        bots.set(e.run, e.data.bot as BotId)
        if (Array.isArray(e.data.ids)) told.set(e.run, e.data.ids as string[])
      }
      // 别人私下让 Bot 写的：只有写出来的段落，没有那趟活。是他自己建的 Bot，就算他写的
      const bot = bots.get(e.run) ?? (e.data.from ? ((e.data.bot || e.data.from) as Party) : undefined)
      const root = e.run.split('/')[0]
      if (e.kind === 'para' && bot) ops.push({ t: 'para', e, root, bot, ids: told.get(root) ?? (Array.isArray(e.data.ids) ? (e.data.ids as string[]) : ids(root)), key: key(e, i) })
    })
  }
  // 连了服务器，自己写的按服务器排的先后算，不按写出来的时候，不然两个人同时改一段，各看各的
  const placed = new Map(open ? events.flatMap((e) => (e.kind === 'placed' ? [[Number(e.data.seq), e.seq]] : [])) : [])
  take(events, (run) => s.messages.find((m) => m.run === run)?.paras ?? [], (e) => [!open || e.data.from ? e.seq : placed.get(e.seq) ?? e.seq + LATE], s.epoch)
  for (const { show, events: list } of reels) if (show.by === me) take(list, () => show.paras, (_, i) => [show.after + 0.5, orderOf(show.id), i])
  // 记进故事线的那份是照写作台抄的，不重复放
  for (const d of s.drafts) if (d.cause !== 'codex') ops.push({ t: 'draft', d, key: [(d.after ?? 0) + 0.5, orderOf(s.trace.find((e) => e.draft === d.id)!.id)] })
  s.pens.forEach((p, i) => { if (!p.only || p.only === me) ops.push({ t: 'pen', i, key: [p.after + 0.5, orderOf(p.id)] }) })

  const parts: Part[] = []
  const partOf = (name: string) => parts.find((p) => p.name === name) ?? (parts.push({ name, versions: [], now: -1 }), parts.at(-1)!)
  const top = (p: Part) => p.versions[p.now] as Version | undefined
  const find = (id: string) => { for (const p of parts) { const i = top(p)?.paras.findIndex((x) => x.id === id) ?? -1; if (i >= 0) return { p, i } } }
  const add = (p: Part, v: Version) => { p.versions.push(v); p.now = p.versions.length - 1; return v }
  /** 第几稿只数 Bot 写的。人改过的、用回来的，还叫原来的名字 */
  const next = (p: Part) => { const n = p.versions.filter((v) => !v.pen && v.draft !== 'B').length + 1; return draftName(`v${n}`) }

  for (const op of ops.sort(before)) {
    if (op.t === 'draft') {
      const { d } = op
      const p = partOf(RESULT)
      const lacks = d.checks.some((c) => c.id === 'claim' && !c.ok)
      const bad = [...d.checks.filter((c) => !c.ok).map((c) => CLAIM[c.id]), ...(d.adherence === 'drift' ? ['可能偏离了甲的原话'] : [])]
      const was = p.now
      add(p, { id: d.id, name: draftName(d.id), at: d.at, by: 'write', draft: d.id, paras: split(d.segs).map((segs, k) => ({ id: `${d.id}.${k}`, segs, by: 'write', op: d.id, lacks, warn: bad.join('，') || undefined })) })
      // B 版是另写的，张老师选了才算数
      if (d.branch === 'B' && was >= 0) p.now = was
      continue
    }
    if (op.t === 'pen') {
      const pen = s.pens[op.i]
      const p = partOf(pen.part)
      // 改的是另写的 B 版，就从 B 版接着往下
      const cur = /^B\./.test(pen.slot ?? '') && !top(p)?.paras.some((x) => x.id === pen.slot) ? p.versions.findLast((v) => v.draft === 'B') : top(p)
      if (pen.back !== undefined) {
        const to = p.versions.find((v) => v.id === pen.back)
        if (to && to !== cur) add(p, { ...to, id: pen.id, at: pen.at, by: pen.by, name: to.name, pen: true, run: undefined, draft: undefined, only: pen.only ?? to.only })
        continue
      }
      const at = cur?.paras.findIndex((x) => x.id === pen.slot) ?? -1
      if (!cur || at < 0) continue
      const old = cur.paras[at]
      const texts = split(relink(pen.text ?? '', old.segs))
      const fresh = texts.map((segs, k): Para => ({ id: k ? `${pen.id}.${k}` : old.id, segs, by: pen.by, op: pen.id, only: old.only }))
      const paras = cur.paras.toSpliced(at, 1, ...fresh)
      // 一个人连着改的，算一稿
      if (cur.pen && cur.by === pen.by) Object.assign(cur, { paras, at: pen.at })
      else add(p, { id: pen.id, name: cur.name, at: pen.at, by: pen.by, pen: true, paras, only: pen.only ?? cur.only })
      continue
    }
    const { e, root, bot } = op
    const n = Number(e.data.n)
    const slotOf = (k: number) => op.ids[k - 1] ?? `${root}:${k}`
    const warn = typeof e.data.warn === 'string' && e.data.warn ? e.data.warn : undefined
    const hit = find(slotOf(n))
    if (e.data.how === 'note') {
      if (hit && warn) { const x = top(hit.p)!.paras; x[hit.i] = { ...x[hit.i], warn: [x[hit.i].warn, warn].filter(Boolean).join('；') } }
      continue
    }
    const set = e.data.how === 'set' ? hit : undefined
    const after = typeof e.data.after === 'number' ? find(slotOf(e.data.after)) : undefined
    const p = (set ?? after)?.p ?? partOf(typeof e.data.part === 'string' && e.data.part.trim() ? e.data.part.trim() : LOOSE)
    // 同一趟活里写的几段，算一稿
    let v = top(p)
    if (v?.run !== root) v = add(p, { id: `${root}@${parts.flatMap((x) => x.versions).filter((x) => x.run === root).length}`, name: next(p), at: '', by: bot, run: root, paras: [...(v?.paras ?? [])] })
    const only = e.to && !open ? me : undefined
    Object.assign(v, { at: when(e.at), only: v.only ?? only })
    const para: Para = { id: set ? slotOf(n) : `${root}:${n}`, segs: (e.data.segs as Seg[]) ?? [], by: bot, op: `${e.run}#${e.seq}`, t: Date.parse(e.at), warn, only }
    if (set) v.paras[set.i] = para
    else if (after) v.paras.splice(after.i + 1, 0, para)
    else v.paras.push(para)
  }

  const r = parts.find((p) => p.name === RESULT)
  const d = currentDraft(s)
  // 张老师选了哪一版，就用哪一版；后来又写了、又改了的，用新的
  if (r && d && d.branch === 'B') { const b = r.versions.findIndex((v) => v.draft === 'B'); if (b > r.now) r.now = b }
  return parts
}

/** 这一稿定稿了没有。张老师定的是故事线上的那一份 */
export const isFinal = (s: AppState, v: Version) => !!s.final && (v.draft === s.final || (!!v.run && textOf(v) === plainText(s.drafts.find((d) => d.id === s.final)!.segs)))
export const textOf = (v: Version) => v.paras.map((x) => plainText(x.segs)).join('\n\n')
export const nowOf = (p: Part) => p.versions[p.now]
/** 段落下面那一行提醒。按旧锚点算的、乙还没看过的，是现在的事，不写进旧稿 */
export function asideOf(s: AppState, v: Version, x: Para): string {
  const late = v.draft && x.id.startsWith(`${v.draft}.`) ? [changedAnchor(s) && OLD, s.tested && !s.looked && plainText(x.segs).includes(num('t3.turning')) && '表 3 乙还没看过'] : []
  // 年份不算
  const typed = !isBot(x.by) && !runRedlines(x.segs.map((y) => (typeof y === 'string' ? y.replace(/(19|20)\d\d/g, '') : y)), ['t2', 't3'])[0].ok && '有数字没有出处'
  return [x.warn, ...late, typed].filter(Boolean).join('，')
}

/** 说话时带给后端的稿子：从上往下排好段号。ids 记住每个段号是哪一段 */
export function carry(parts: Part[], shared = false): { draft: { n: number; text: string; part: string; id: string }[]; ids: string[] } {
  // shared：这趟活大家都看得到，只有自己看得到的段落不带
  const all = parts.flatMap((p) => nowOf(p).paras.filter((x) => !shared || !x.only).map((x) => ({ id: x.id, text: plainText(x.segs), part: p.name })))
  return { draft: all.map((x, i) => ({ n: i + 1, ...x })), ids: all.map((x) => x.id) }
}

const HAN = '一二三四五六七八九十'
/** “第二段太平”说的是第几段。没说就是 0 */
export const aimed = (t: string) => { const m = t.match(/第\s*([一二三四五六七八九十]|\d{1,2})\s*段/); return m ? HAN.indexOf(m[1]) + 1 || Number(m[1]) : 0 }
const PARTS: [RegExp, string][] = [[/引言|开头/, '引言'], [/综述/, '文献综述'], [/结果解读/, RESULT], [/摘要/, '摘要'], [/结论/, '结论']]
/** 正在写的是哪里：改某一段，或者接着往下写。看不出在写就是空的。still：还有子 Agent 没交 */
export function writing(r: Run, still: boolean): { by: BotId; part?: string; n?: number } | null {
  const text = r.words ?? r.task
  const n = aimed(text)
  if (n) return r.wrote ? null : { by: r.bot, n }
  if (!/写|稿|段|引言|综述|摘要/.test(text) || (still && !r.wrote) || (!r.calls.length && !r.talks?.length)) return null
  return { by: r.bot, part: PARTS.find(([re]) => re.test(text))?.[1] }
}
