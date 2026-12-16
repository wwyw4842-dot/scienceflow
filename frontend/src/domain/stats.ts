/**
 * 表 2、表 3 的示例统计量。
 * 只录入估计值（系数、标准误、协方差、取值范围），拐点、Fieller 区间和 Sasabuchi
 * 检验都由它们推导，避免手写数字互相矛盾。估计值是演示数据，不是真实研究结果。
 */
import type { ArtifactId, NumRef } from './types'

export const DATASET = { file: 'panel.csv', firms: 3412, obs: 28764, years: '2011–2022' }

export interface Quad { b1: number; b2: number; se1: number; se2: number; cov: number; xMin: number; xMax: number }
export const U_ESTIMATE: Quad = { b1: 0.412, b2: -0.186, se1: 0.087, se2: 0.041, cov: -0.0034, xMin: 0.08, xMax: 1.34 }

/** 标准正态上尾概率（Abramowitz–Stegun 26.2.17，误差小于 1e-7） */
export function upperTail(z: number): number {
  if (z < 0) return 1 - upperTail(-z)
  const t = 1 / (1 + 0.2316419 * z)
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * poly
}

export function uTest(q: Quad) {
  const Z = 1.959964
  const slope = (x: number) => q.b1 + 2 * q.b2 * x
  const se = (x: number) => Math.sqrt(q.se1 ** 2 + 4 * x * q.cov + 4 * x * x * q.se2 ** 2)
  // Fieller：满足 slope(x)^2 <= Z^2 * se(x)^2 的 x
  const a = 4 * q.b2 ** 2 - 4 * Z ** 2 * q.se2 ** 2
  const b = 4 * q.b1 * q.b2 - 4 * Z ** 2 * q.cov
  const c = q.b1 ** 2 - Z ** 2 * q.se1 ** 2
  const root = Math.sqrt(b * b - 4 * a * c)
  const tLow = slope(q.xMin) / se(q.xMin)
  const tHigh = slope(q.xMax) / se(q.xMax)
  // 倒 U 型要求左端斜率为正、右端为负；取两端较弱的一侧
  const t = Math.min(tLow, -tHigh)
  return {
    turning: -q.b1 / (2 * q.b2),
    ciLow: (-b - root) / (2 * a),
    ciHigh: (-b + root) / (2 * a),
    t,
    p: upperTail(t),
    inRange: -q.b1 / (2 * q.b2) > q.xMin && -q.b1 / (2 * q.b2) < q.xMax,
  }
}

export const U = uTest(U_ESTIMATE)

const f = (n: number, d: number) => n.toFixed(d).replace('-', '−')
export const stars = (b: number, se: number) => {
  const p = 2 * upperTail(Math.abs(b / se))
  return p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : ''
}

interface Field { label: string; value: string }
export const ARTIFACTS: Record<ArtifactId, { name: string; title: string; hash: string; by: string; fields: Record<string, Field> }> = {
  t2: {
    name: '表 2', title: '基准面板回归', hash: '#3b9e', by: '乙，周二 10:15',
    fields: {
      b: { label: '数字经济指数，系数', value: f(0.118, 3) },
      se: { label: '数字经济指数，标准误', value: f(0.021, 3) },
      n: { label: '观测值', value: DATASET.obs.toLocaleString('en-US') },
    },
  },
  t3: {
    name: '表 3', title: '非线性关系检验', hash: '#7c02', by: '乙，周三 16:40',
    fields: {
      b1: { label: '一次项系数', value: f(U_ESTIMATE.b1, 3) },
      se1: { label: '一次项标准误', value: f(U_ESTIMATE.se1, 3) },
      b2: { label: '二次项系数', value: f(U_ESTIMATE.b2, 3) },
      se2: { label: '二次项标准误', value: f(U_ESTIMATE.se2, 3) },
      n: { label: '观测值', value: DATASET.obs.toLocaleString('en-US') },
      turning: { label: '拐点', value: f(U.turning, 2) },
      ciLow: { label: '拐点 95% 置信区间下限', value: f(U.ciLow, 2) },
      ciHigh: { label: '拐点 95% 置信区间上限', value: f(U.ciHigh, 2) },
      t: { label: 'Sasabuchi 检验 t 值', value: f(U.t, 2) },
      p: { label: 'Sasabuchi 检验 p 值', value: f(U.p, 3) },
      xMin: { label: '样本下界', value: f(U_ESTIMATE.xMin, 2) },
      xMax: { label: '样本上界', value: f(U_ESTIMATE.xMax, 2) },
    },
  },
}

export function lookup(ref: NumRef) {
  const [art, key] = ref.split('.') as [ArtifactId, string]
  const a = ARTIFACTS[art]
  const field = a?.fields[key]
  return field ? { artifact: a, id: art, field } : null
}
export const num = (ref: NumRef) => lookup(ref)?.field.value ?? '缺失'

const row = (name: string, b: number, se: number) => ({ name, b: f(b, 3) + stars(b, se), se: `(${f(se, 3)})` })
export let TABLE2 = [row('dig_index', 0.118, 0.021), row('size', 0.219, 0.032), row('lev', -0.095, 0.044)]
export let TABLE3 = [
  row('dig_index', U_ESTIMATE.b1, U_ESTIMATE.se1),
  row('dig_index²', U_ESTIMATE.b2, U_ESTIMATE.se2),
  row('size', 0.214, 0.032),
  row('lev', -0.097, 0.044),
]

interface Table {
  hash: string
  n: number
  firms: number
  absorbed: string[]
  check: { agree: boolean; reason: string }
  fields: Record<string, number | boolean | string | null>
  rows: { name: string; b: number; se: number; stars: string; b_check: number; se_check: number }[]
}
export interface Statistics {
  t2: Table
  t3: Table & { curve: [number, number][] }
  dataset: { years: [number, number]; variables: { x: string; y: string } }
  dataHash: string
}

export let statistics: Statistics | undefined

/** One project per window. Replace every displayed estimate before rendering a revision. */
export function installStats(result: Statistics) {
  statistics = result
  DATASET.years = result.dataset.years.join('–')
  DATASET.obs = result.t2.n
  DATASET.firms = result.t2.firms
  for (const id of ['t2', 't3'] as const) {
    const table = result[id]
    const artifact = ARTIFACTS[id]
    artifact.hash = '#' + table.hash
    artifact.by = '本机计算，模拟面板'
    for (const [key, field] of Object.entries(artifact.fields)) {
      const v = table.fields[key]
      const digits = ['turning', 'ciLow', 'ciHigh', 't', 'xMin', 'xMax'].includes(key) ? 2 : 3
      if (typeof v !== 'number') field.value = '无有限值'
      else if (key === 'n') field.value = v.toLocaleString('en-US')
      else if (key === 'p' && v > 0 && v < 0.001) field.value = v.toExponential(3)
      else field.value = f(v, digits)
    }
  }
  const format = (table: Table) => table.rows.map((r) => ({
    name: r.name, b: f(r.b, 3) + r.stars, se: '(' + f(r.se, 3) + ')',
  }))
  TABLE2 = format(result.t2)
  TABLE3 = format(result.t3)
}
