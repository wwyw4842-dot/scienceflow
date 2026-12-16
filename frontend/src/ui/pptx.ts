/** 把 PPT 一页页画出来：底色、图片、色块、文字、表格照原来的位置摆。动画、图表、特效不画 */
import JSZip from 'jszip'

const kids = (e: Element | null | undefined, name: string) => [...(e?.children ?? [])].filter((x) => x.localName === name)
const kid = (e: Element | null | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((x, n) => kids(x, n)[0], e ?? undefined)
const deep = (e: Element | Document, name: string) => [...e.getElementsByTagNameNS('*', name)]
const num = (e: Element | undefined, a: string, or = 0) => Number(e?.getAttribute(a) ?? or)

export async function drawSlides(file: File, host: HTMLElement): Promise<void> {
  const zip = await JSZip.loadAsync(file)
  const xml = async (p: string) => { const t = await zip.file(p)?.async('string'); return t ? new DOMParser().parseFromString(t, 'application/xml') : null }
  const at = (from: string, to: string) => (to.startsWith('/') ? to.slice(1) : new URL(to, `http://x/${from}`).pathname.slice(1))
  const rels = async (p: string) => { const d = await xml(p.replace(/([^/]+)$/, '_rels/$1.rels')); return new Map((d ? deep(d, 'Relationship') : []).filter((r) => r.getAttribute('TargetMode') !== 'External').map((r) => [r.getAttribute('Id')!, { to: decodeURIComponent(at(p, r.getAttribute('Target')!)), type: r.getAttribute('Type')!.split('/').at(-1)! }])) }
  const deck = (await xml('ppt/presentation.xml'))!
  const links = await rels('ppt/presentation.xml')
  const W = num(deep(deck, 'sldSz')[0], 'cx', 12192000), H = num(deep(deck, 'sldSz')[0], 'cy', 6858000)
  const pct = (v: number, of: number) => `${(v / of) * 100}%`
  const pt = (v: number) => `${((v * 12700) / W) * 100}cqw`          // 字号跟着页面一起缩放
  const urls = new Map<string, string>()
  const image = async (p: string) => {
    if (!urls.has(p)) { const b = await zip.file(p)?.async('blob'); urls.set(p, b ? URL.createObjectURL(p.endsWith('.svg') ? new Blob([b], { type: 'image/svg+xml' }) : b) : '') }
    return urls.get(p)!
  }
  for (const id of kids(kid(deck.documentElement, 'sldIdLst'), 'sldId').map((x) => x.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')!)) {
    const path = links.get(id)!.to
    const slide = (await xml(path))!, own = await rels(path)
    const up = async (m: Awaited<ReturnType<typeof rels>>, type: string) => { const p = [...m.values()].find((x) => x.type === type)?.to; return p ? { doc: (await xml(p))!, rel: await rels(p) } : null }
    const layout = await up(own, 'slideLayout'), master = layout && (await up(layout.rel, 'slideMaster')), theme = master && (await up(master.rel, 'theme'))
    const map = master && deep(master.doc, 'clrMap')[0]
    const color = (e?: Element): string | undefined => {
      const c = e?.firstElementChild ?? undefined
      if (!c) return
      let hex = c.getAttribute('val') ?? ''
      if (c.localName === 'sysClr') hex = c.getAttribute('lastClr') ?? '000000'
      if (c.localName === 'schemeClr') { const s = theme && deep(theme.doc, map?.getAttribute(hex) ?? hex)[0]?.firstElementChild; hex = s?.getAttribute('lastClr') ?? s?.getAttribute('val') ?? '000000' }
      if (!/^[0-9a-f]{6}$/i.test(hex)) return
      return `#${hex}${Math.round(num(kid(c, 'alpha'), 'val', 100000) / 100000 * 255).toString(16).padStart(2, '0')}`
    }
    const page = document.createElement('div')
    page.className = 'slide-v'
    page.style.aspectRatio = `${W} / ${H}`
    for (const x of [master, layout, { doc: slide, rel: own }]) {
      const bg = x && deep(x.doc, 'bg')[0]
      if (!bg) continue
      const pr = kid(bg, 'bgPr'), pic = pr && deep(pr, 'blip')[0]
      const c = color(kid(pr, 'solidFill')) ?? color(kid(bg, 'bgRef'))
      if (c) page.style.background = c
      const r = pic && x!.rel.get(pic.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')!)
      if (r) page.style.background = `url("${await image(r.to)}") center / 100% 100%`
    }
    const spot = (sp: Element): Element | undefined => {                 // 没写位置的，用版式里那一格的
      const own = kid(sp, 'spPr', 'xfrm')
      const ph = deep(sp, 'ph')[0]
      if (own || !ph) return own
      const same = (x: Element) => { const p = deep(x, 'ph')[0]; return !!p && (p.getAttribute('type') ?? 'body') === (ph.getAttribute('type') ?? 'body') }
      for (const x of [layout, master]) for (const s of x ? deep(x.doc, 'sp') : []) if (same(s) && kid(s, 'spPr', 'xfrm')) return kid(s, 'spPr', 'xfrm')
    }
    const texts = (body: Element, box: HTMLElement, sp?: Element) => {
      const ph = sp && deep(sp, 'ph')[0]?.getAttribute('type')
      const from = (x: typeof layout) => ph && x ? deep(x.doc, 'sp').find((s) => deep(s, 'ph')[0]?.getAttribute('type') === ph) : undefined
      const base = [from(layout), from(master)].map((s) => s && deep(s, 'lvl1pPr')[0]).find(Boolean)
      const based = kid(base, 'defRPr')
      for (const p of kids(body, 'p')) {
        const line = document.createElement('p'), pr = kid(p, 'pPr')
        line.style.textAlign = { ctr: 'center', r: 'right', just: 'justify' }[pr?.getAttribute('algn') ?? base?.getAttribute('algn') ?? ''] ?? 'left'
        const gap = kid(pr, 'spcAft', 'spcPts')
        if (gap) line.style.marginBottom = pt(num(gap, 'val') / 100)
        if (kid(pr, 'buChar')) line.append(`${kid(pr, 'buChar')!.getAttribute('char')} `)
        for (const r of p.children) {
          if (r.localName === 'br') { line.append(document.createElement('br')); continue }
          if (r.localName !== 'r' && r.localName !== 'fld') continue
          const s = document.createElement('span'), a = kid(r, 'rPr')
          s.textContent = kid(r, 't')?.textContent ?? ''
          s.style.fontSize = pt(num(a, 'sz', num(based, 'sz', 1800)) / 100)
          if ((a?.getAttribute('b') ?? based?.getAttribute('b')) === '1') s.style.fontWeight = '700'
          if (a?.getAttribute('i') === '1') s.style.fontStyle = 'italic'
          const c = color(kid(a, 'solidFill')) ?? color(kid(based, 'solidFill'))
          if (c) s.style.color = c
          line.append(s)
        }
        if (!line.childNodes.length) line.append(document.createElement('br'))
        box.append(line)
      }
    }
    const draw = async (list: Element[], rel: typeof own, fit = (x: number, y: number, w: number, h: number) => [x, y, w, h]) => {
      for (const e of list) {
        if (e.localName === 'grpSp') {
          const f = kid(e, 'grpSpPr', 'xfrm'), o = kid(f, 'off'), x = kid(f, 'ext'), co = kid(f, 'chOff'), cx = kid(f, 'chExt')
          const sx = num(x, 'cx', 1) / (num(cx, 'cx') || 1), sy = num(x, 'cy', 1) / (num(cx, 'cy') || 1)
          await draw([...e.children], rel, f ? (a, b, c, d) => fit(num(o, 'x') + (a - num(co, 'x')) * sx, num(o, 'y') + (b - num(co, 'y')) * sy, c * sx, d * sy) : fit)
          continue
        }
        if (!['sp', 'pic', 'cxnSp', 'graphicFrame'].includes(e.localName)) continue
        const f = e.localName === 'graphicFrame' ? kid(e, 'xfrm') : spot(e)
        if (!f) continue
        const [x, y, w, h] = fit(num(kid(f, 'off'), 'x'), num(kid(f, 'off'), 'y'), num(kid(f, 'ext'), 'cx'), num(kid(f, 'ext'), 'cy'))
        const box = document.createElement('div'), pr = kid(e, 'spPr'), shape = kid(pr, 'prstGeom')?.getAttribute('prst') ?? ''
        Object.assign(box.style, { left: pct(x, W), top: pct(y, H), width: pct(w, W), height: pct(h, H) })
        if (f.getAttribute('rot')) box.style.rotate = `${num(f, 'rot') / 60000}deg`
        if (shape === 'ellipse') box.style.borderRadius = '50%'
        if (shape === 'roundRect') box.style.borderRadius = `${(Math.min(w, h) * (Number(/\d+/.exec(deep(pr!, 'gd')[0]?.getAttribute('fmla') ?? '')?.[0] ?? 16667) / 100000) / W) * 100}cqw`
        const fill = color(kid(pr, 'solidFill')), ln = kid(pr, 'ln'), edge = color(kid(ln, 'solidFill'))
        if (fill) box.style.background = fill
        if (edge) box.style.border = `${((num(ln, 'w', 9525) / W) * 100).toFixed(3)}cqw ${kid(ln, 'prstDash') && kid(ln, 'prstDash')!.getAttribute('val') !== 'solid' ? 'dashed' : 'solid'} ${edge}`
        const blip = deep(e, 'blip')[0], r = blip && rel.get(blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')!)
        if (r) { const img = document.createElement('img'); img.src = await image(r.to); img.alt = deep(e, 'cNvPr')[0]?.getAttribute('descr') ?? ''; box.append(img) }
        const tbl = deep(e, 'tbl')[0]
        if (tbl) {
          const t = document.createElement('table')
          for (const tr of kids(tbl, 'tr')) { const row = t.insertRow(); for (const tc of kids(tr, 'tc')) { const c = row.insertCell(); c.style.background = color(kid(tc, 'tcPr', 'solidFill')) ?? ''; const b = kid(tc, 'txBody'); if (b) texts(b, c) } }
          box.append(t)
        }
        const body = kid(e, 'txBody')
        if (body) {
          const b = kid(body, 'bodyPr'), inset = (k: string, or: number) => `${(num(b, k, or) / W) * 100}cqw`
          box.classList.add('tx', { ctr: 'mid', b: 'low' }[b?.getAttribute('anchor') ?? ''] ?? 'top')
          box.style.padding = `${inset('tIns', 45720)} ${inset('rIns', 91440)} ${inset('bIns', 45720)} ${inset('lIns', 91440)}`
          texts(body, box, e)
        }
        page.append(box)
      }
    }
    for (const x of [master, layout]) if (x) await draw([...deep(x.doc, 'spTree')[0].children].filter((e) => !deep(e, 'ph').length), x.rel)
    await draw([...deep(slide, 'spTree')[0].children], own)
    host.append(page)
  }
}
