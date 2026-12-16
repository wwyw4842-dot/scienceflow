/**
 * 六个界面共用的名字与固定文案。
 * 任何界面都不要自己再写一份成员名、规范名、红线名或状态名。
 */
import type { CardType, Role, SnippetId, Strength, Zone } from './types'

export const PROJECT = { name: '数字经济与绿色创新', sub: '制造业企业面板实证，第 2 周' }

export const ROLES: Role[] = ['pi', 'jia', 'yi']
export const MEMBERS: Record<Role, { name: string; mark: string; duty: string }> = {
  pi: { name: '张老师', mark: '张', duty: '导师，定锚与终审' },
  jia: { name: '甲', mark: '甲', duty: '理论写作，主责故事线' },
  yi: { name: '乙', mark: '乙', duty: '数据实证，主责证据线' },
}

export const STRENGTH_LABEL: Record<Strength, string> = { default: '挂载', suggest: '建议', off: '不挂' }
export const STRENGTHS: Strength[] = ['default', 'suggest', 'off']

export const ZONE: Record<Zone, { name: string; note: string }> = {
  explore: { name: '探索区', note: '想法先受保护，不做红线拦截' },
  verify: { name: '校验区', note: '锚点之后，数字和论断都要有证据' },
}

export const CARD_LABEL: Record<CardType, string> = {
  review: '待你复核',
  signoff: '待你拍板',
  conflict: '冲突裁决',
  handoff: '协作交接',
  stale: '产物过期',
}

export const SNIPPETS: Record<
  SnippetId,
  { name: string; slot: string; explore: Strength; verify: Strength; overridden: number; rejudged: number }
> = {
  conservative: { name: '默认保守学术语气', slot: '结论强度', explore: 'off', verify: 'default', overridden: 1, rejudged: 0 },
  threeLine: { name: '三线表与显著性星号', slot: '表格排版', explore: 'suggest', verify: 'default', overridden: 0, rejudged: 0 },
  coefReport: { name: '系数、标准误与样本量的写法', slot: '统计结果的写法', explore: 'off', verify: 'default', overridden: 0, rejudged: 0 },
  litExpand: { name: '文献综述扩写', slot: '篇幅与引用密度', explore: 'default', verify: 'off', overridden: 1, rejudged: 0 },
  turningPoint: { name: '拐点与置信区间的报告', slot: '非线性结果的写法', explore: 'off', verify: 'suggest', overridden: 0, rejudged: 0 },
  fixedEffects: { name: '双向固定效应说明', slot: '模型设定说明', explore: 'suggest', verify: 'default', overridden: 0, rejudged: 0 },
  clusterSE: { name: '企业聚类标准误说明', slot: '标准误口径', explore: 'off', verify: 'default', overridden: 0, rejudged: 0 },
  logUnit: { name: '对数变量的解读口径', slot: '单位与弹性的说法', explore: 'suggest', verify: 'default', overridden: 0, rejudged: 0 },
}
export const SNIPPET_IDS = Object.keys(SNIPPETS) as SnippetId[]

export const REDLINES = {
  backlink: { name: '数字必须有出处', desc: '正文里的系数、p 值和样本量，必须引用一次真实计算的结果。', scope: '结果解读、摘要', seed: 0 },
  claim: { name: '强论断必须有检验', desc: '写“显著的倒 U 型”“因果”这类结论前，要有对应的检验结果。', scope: '结果解读', seed: 0 },
  unit: { name: '解读要匹配变量形式', desc: '没取对数的变量，系数不能读成“提升百分之几”。', scope: '结果解读、基准回归', seed: 1 },
} as const

export const CELLS = { code: '代码红线', words: '原话遵从', human: '人工复核' }

export const FLOWS: { name: string; uses: string[]; steps: { text: string; by: 'code' | 'ai' | 'human' }[] }[] = [
  {
    name: '结果解读写作',
    uses: ['interpret'],
    steps: [
      { text: '挑选规范', by: 'ai' },
      { text: '写初稿', by: 'ai' },
      { text: '三条红线', by: 'code' },
      { text: '原话遵从检查', by: 'code' },
      { text: '起草交接卡', by: 'ai' },
      { text: '发起人确认发送', by: 'human' },
    ],
  },
  {
    name: '面板基准回归',
    uses: ['baseline', 'robust'],
    steps: [
      { text: '识别字段', by: 'code' },
      { text: '双向固定效应回归', by: 'code' },
      { text: '另一套算法复算', by: 'code' },
      { text: '出三线表', by: 'code' },
    ],
  },
  {
    name: 'U 型检验与拐点置信区间',
    uses: ['utest'],
    steps: [
      { text: '生成二次项', by: 'code' },
      { text: 'Sasabuchi 检验', by: 'code' },
      { text: '拐点置信区间', by: 'code' },
      { text: '出表与图', by: 'code' },
    ],
  },
]
