import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SKILLS } from '../src/domain/bots'
import { MCPS } from '../src/domain/mcp'

const doc = readFileSync(join(import.meta.dirname, '../../docs/ScienceFlow_架构与交接.md'), 'utf8')
const part = (from: string, to: string) => doc.slice(doc.indexOf(from), doc.indexOf(to))
const codes = (t: string) => [...t.matchAll(/`([a-zA-Z_]+)`/g)].map((x) => x[1])

it('交接文档里的工具和代码一致，不多不少', () => {
  const listed = part('### 5.2', '### 5.3').split('\n').flatMap((l) => l.match(/^\|[^|]*\| `([a-z_]+)` \|/)?.[1] ?? [])
  expect(listed.sort()).toEqual(MCPS.flatMap((m) => m.tools.map((t) => t.code)).sort())
})
it('交接文档里的技能和代码一致，不多不少', () => {
  const listed = part('### 5.3', '### 5.4').split('\n').filter((l) => /^\| (检查|写作规范|统计方法|协作) \|/.test(l)).flatMap((l) => codes(l.split('|')[2]))
  expect(listed.sort()).toEqual(SKILLS.map((k) => k.id).sort())
})
