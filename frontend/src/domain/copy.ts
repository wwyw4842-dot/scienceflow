/**
 * 所有界面共用的名字与固定文案。
 * 任何界面都不要自己再写一份成员名、规范名、红线名或状态名。
 */
import type { Role, SnippetId, Strength, Zone } from './types'

export const PROJECT = { name: '数字经济与绿色创新', sub: '制造业企业面板实证，第 2 周' }

export const ROLES: Role[] = ['pi', 'jia', 'yi']
type Member = { name: string; mark: string; duty: string }
const preset: Record<Role, Member> = {
  pi: { name: '张老师', mark: '张', duty: '导师，定方向，最后定稿' },
  jia: { name: '甲', mark: '甲', duty: '写论文正文' },
  yi: { name: '乙', mark: '乙', duty: '跑数据和检验' },
}

/** 学号来自认证服务或同步记录，不能加入本机免密试用的 ROLES。 */
const student = (key: PropertyKey): key is string => typeof key === 'string' && /^[0-9]{1,32}$/.test(key)
export const MEMBERS = new Proxy(preset, {
  has: (target, key) => student(key) || Reflect.has(target, key),
  get: (target, key) => student(key) ? { name: key, mark: key.slice(-2), duty: '课题组成员' } : Reflect.get(target, key),
})

/** 默认规则的说法 */
export const STRENGTH_LABEL: Record<Strength, string> = { default: '用', suggest: '可用可不用', off: '不用' }
/** 某一稿里实际用没用。被原话盖过的就是没用 */
export const usedLabel = (d: { strength: Strength; overridden?: boolean }) => (d.overridden || d.strength === 'off' ? '没用' : d.strength === 'default' ? '用了' : '可用可不用')

export const ZONE: Record<Zone, string> = { explore: '探索区', verify: '校验区' }

export const SNIPPETS: Record<
  SnippetId,
  { name: string; slot: string; explore: Strength; verify: Strength; overridden: number; rejudged: number }
> = {
  conservative: { name: '默认保守学术语气', slot: '结论强度', explore: 'off', verify: 'default', overridden: 0, rejudged: 0 },
  threeLine: { name: '三线表与显著性星号', slot: '表格排版', explore: 'suggest', verify: 'default', overridden: 0, rejudged: 0 },
  coefReport: { name: '系数、标准误与样本量的写法', slot: '统计结果的写法', explore: 'off', verify: 'default', overridden: 0, rejudged: 0 },
  litExpand: { name: '文献综述扩写', slot: '篇幅与引用密度', explore: 'default', verify: 'off', overridden: 0, rejudged: 0 },
  turningPoint: { name: '拐点与置信区间的报告', slot: '非线性结果的写法', explore: 'off', verify: 'suggest', overridden: 0, rejudged: 0 },
  logUnit: { name: '对数变量的解读口径', slot: '单位与弹性的说法', explore: 'suggest', verify: 'default', overridden: 0, rejudged: 0 },
}
export const SNIPPET_IDS = Object.keys(SNIPPETS) as SnippetId[]

export const REDLINES = {
  backlink: { name: '数字必须有出处', desc: '正文里的系数、p 值和样本量，都要能在统计表里找到。', scope: '结果解读、摘要', seed: 0 },
  claim: { name: '强论断必须有检验', desc: '写“显著的倒 U 型”“因果”这类结论前，要有对应的检验结果。', scope: '结果解读', seed: 0 },
  unit: { name: '解读要匹配变量形式', desc: '没取对数的变量，系数不能读成“提升百分之几”。', scope: '结果解读、基准回归', seed: 0 },
} as const

