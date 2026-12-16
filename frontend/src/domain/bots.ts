/**
 * Bot、技能和流程配方。
 * 每个技能都归进至少一条配方的某一步；配方的每一步都写明由哪个 Bot 做。
 */
import { REDLINES, SNIPPETS } from './copy'
import type { BotId, GrantId, Role, SnippetId } from './types'

export const BOT_IDS: BotId[] = ['main', 'write', 'stat', 'check', 'gate']
export const BOTS: Record<BotId, { name: string; mark: string; owner: Role | null; job: string; mine?: string }> = {
  main: { name: '总管', mark: '总', owner: null, job: '听你说想法，派活，告诉你结果' },
  write: { name: '写作 Bot', mark: '写', owner: 'jia', job: '照甲的原话写正文', mine: '照你的原话写正文' },
  stat: { name: '统计 Bot', mark: '统', owner: 'yi', job: '跑回归和检验，再算一遍核对' },
  check: { name: '检查 Bot', mark: '查', owner: null, job: '查三条红线，看有没有偏离原话' },
  gate: { name: '把关 Bot', mark: '关', owner: 'pi', job: '把要决定的事摆齐，送给张老师', mine: '把要你决定的事摆齐，送到你这里' },
}
/** 名字以英文结尾时，和后面的汉字之间留一个空格 */
export const spaced = (name: string) => (/[A-Za-z]$/.test(name) ? `${name} ` : name)
/** 对主人说话用“你” */
export const jobOf = (b: BotId, me: Role) => (BOTS[b].owner === me && BOTS[b].mine) || BOTS[b].job
export const isBot = (p: string): p is BotId => p in BOTS

/** 每个 Bot 能做什么。做之前要问的，会出一张批准卡片 */
export const RIGHTS: Record<BotId, { free: string[]; ask: { what: string; who: string }[]; never: string[] }> = {
  main: {
    free: ['记下原话，核对锚点', '给别的 Bot 派活，排好先后', '起草交接单，但不发出去'],
    ask: [{ what: '把交接单发给同学', who: '请人帮忙的那个人' }, { what: '改锚点', who: '张老师' }],
    never: ['替人拍板', '删掉或改动原话', '把一个人私下问的话告诉别人'],
  },
  write: {
    free: ['查规范、查文献、取表里的数字', '写新的一稿', '复核的人不同意时，另写一版'],
    ask: [{ what: '把甲的习惯记下来，以后都照着做', who: '甲' }],
    never: ['自己编数字', '覆盖旧的一稿', '把甲私下说的话和想法告诉别人'],
  },
  stat: {
    free: ['回答已经算好的结果', '把结果再算一遍核对'],
    ask: [{ what: '跑一项新的检验', who: '乙' }, { what: '把结果发给别人', who: '乙' }, { what: '把经验记下来，以后都照着做', who: '乙' }],
    never: ['上传数据', '自己换变量或样本', '把乙私下说的话和想法告诉别人'],
  },
  check: {
    free: ['检查每一稿', '给出建议'],
    ask: [],
    never: ['改正文', '放过没过的红线'],
  },
  gate: {
    free: ['整理这周的变化', '把两版并排摆好', '把要决定的事送给张老师'],
    ask: [{ what: '定稿', who: '张老师' }, { what: '把批注记成以后都照做的要求', who: '张老师' }],
    never: ['替张老师选', '说哪一版更好', '把张老师私下说的话和想法告诉别人'],
  },
}
/** 可以给的长期许可。只有 by 这个人能给、能收回，张老师也能收回 */
export const GRANTS: Record<GrantId, { bot: BotId; by: Role; text: string }> = {
  'stat-return': { bot: 'stat', by: 'yi', text: '检验跑完，直接回传给请它做的人' },
}

export type Category = 'check' | 'norm' | 'method' | 'team'
export const CATEGORIES: { id: Category; name: string; note: string }[] = [
  { id: 'check', name: '检查', note: '前三条是红线，有一条没过就不能定稿。原话遵从只是提醒。' },
  { id: 'norm', name: '写作规范', note: '可用可不用。和成员的原话冲突时，自动让位。' },
  { id: 'method', name: '统计方法', note: '固定的算法，同样的数据得到同样的结果。' },
  { id: 'team', name: '协作', note: '记原话、派活、分工、交接，让三个人和五个 Bot 接得上。' },
]

/** tools：做的时候用到的工具。工具归哪个 MCP 见 mcp.ts */
export interface Skill { id: string; name: string; desc: string; cat: Category; tools: string[]; snippet?: SnippetId; redline?: keyof typeof REDLINES }
const norm = (id: SnippetId, desc: string, ...more: string[]): Skill => ({ id, name: SNIPPETS[id].name, desc, cat: 'norm', snippet: id, tools: ['search_skills', ...more] })
const red = (id: keyof typeof REDLINES, tool: string): Skill => ({ id, name: REDLINES[id].name, desc: REDLINES[id].desc, cat: 'check', redline: id, tools: [tool, 'check_ready'] })

export const SKILLS: Skill[] = [
  red('backlink', 'trace_numbers'), red('claim', 'check_claims'), red('unit', 'check_units'),
  { id: 'adherence', name: '原话遵从检查', desc: '原话要求鲜明，正文就不该出现“可能”“或许”这类词。', cat: 'check', tools: ['check_words', 'read_memory'] },
  norm('conservative', '语气保持谨慎，不把相关说成定论。'),
  norm('coefReport', '报告系数时，同时写标准误和样本量。', 'read_table'),
  norm('threeLine', '表格用三线表，星号对应 1%、5%、10% 水平。', 'save_table'),
  norm('turningPoint', '报告拐点的位置和它的 95% 区间。', 'read_table'),
  norm('logUnit', '只有取过对数的变量，才能读成百分比变化。'),
  norm('litExpand', '和已有研究逐篇对照，展开讨论异同。', 'search_notes'),
  { id: 'fixedEffects', name: '固定效应与聚类的交代', desc: '写明控制了哪些固定效应，标准误按什么聚类。', cat: 'norm', tools: ['search_skills', 'run_regression'] },
  { id: 'variableTable', name: '变量定义表', desc: '列出每个变量的定义、单位和来源。', cat: 'norm', tools: ['search_skills', 'probe_fields'] },
  { id: 'robustOrder', name: '稳健性结果的排列', desc: '先换变量，再换样本，最后换方法，每组只改一处。', cat: 'norm', tools: ['search_skills', 'run_regression'] },
  { id: 'probe', name: '识别字段', desc: '看数据有哪些列、多少行、缺什么。', cat: 'method', tools: ['probe_fields'] },
  { id: 'twfe', name: '双向固定效应回归', desc: '同时控制企业和年份的差异。', cat: 'method', tools: ['read_memory', 'run_regression'] },
  { id: 'sasabuchi', name: 'Sasabuchi 检验', desc: '看曲线两端的斜率方向是否相反，判断有没有倒 U 型。', cat: 'method', tools: ['sasabuchi_test'] },
  { id: 'fieller', name: '拐点置信区间', desc: '用 Fieller 法算出拐点可能落在哪一段。', cat: 'method', tools: ['fieller_interval'] },
  { id: 'recompute', name: '另一套算法复算', desc: '换一套程序再算一遍，两次一致才算数。', cat: 'method', tools: ['recompute', 'compare_results'] },
  { id: 'table', name: '出三线表与曲线图', desc: '把结果存成表和图，给正文引用。', cat: 'method', tools: ['save_table'] },
  { id: 'slots', name: '识别原话标签', desc: '从一句话里认出要求，比如“结论强度：强”。', cat: 'team', tools: ['detect_slots'] },
  { id: 'remember', name: '记住原话和批注', desc: '一条记一件事，原话一字不改。Bot 自己总结的，要人批准才记。', cat: 'team', tools: ['remember', 'read_memory', 'read_note'] },
  { id: 'anchorGuard', name: '核对锚点', desc: '原话和锚点对不上时，去问张老师，不直接改。', cat: 'team', tools: ['read_memory', 'check_anchors'] },
  { id: 'dispatch', name: '派活给 Bot', desc: '看这件事该谁做，交给对应的 Bot。', cat: 'team', tools: ['dispatch'] },
  { id: 'crew', name: '派子 Agent 分头做', desc: '几件事互不影响时，一件派一个，同时做，组长核对后合起来。', cat: 'team', tools: ['merge_results'] },
  { id: 'askBot', name: '找别的 Bot 帮忙', desc: 'Bot 之间互相问已经有的结果。要对方开新的活，先请它的主人批准。', cat: 'team', tools: ['ask_bot'] },
  { id: 'handoff', name: '起草交接单', desc: '附上原话和完成标准，等人点发送。', cat: 'team', tools: ['draft_handoff', 'send_message'] },
  { id: 'approve', name: '请人批准', desc: '做之前出一张批准卡片，写明要做什么、会影响什么、能不能撤回。', cat: 'team', tools: ['ask_person'] },
  { id: 'branch', name: '另写一版', desc: '有人不同意时另写一版，原来那版不动。', cat: 'team', tools: ['read_review', 'write_paragraph'] },
  { id: 'compare', name: '并排对比两版', desc: '指出两版到底差在哪里，其余是否相同。', cat: 'team', tools: ['compare_inputs', 'collect_evidence'] },
  { id: 'digest', name: '整理本周变化', desc: '只挑张老师需要知道的事。', cat: 'team', tools: ['collect_digest'] },
]
export const skill = (id: string) => SKILLS.find((x) => x.id === id)!

export interface FlowStep { name: string; bot: BotId | null; human?: string; skills: string[] }
export const FLOWS: { id: string; name: string; uses: string[]; steps: FlowStep[] }[] = [
  {
    id: 'interpret', name: '结果解读写作', uses: ['interpret'],
    steps: [
      { name: '读懂原话', bot: 'main', skills: ['slots', 'remember', 'anchorGuard', 'crew', 'dispatch'] },
      { name: '挑规范，写正文', bot: 'write', skills: ['conservative', 'coefReport', 'threeLine', 'turningPoint', 'logUnit', 'litExpand', 'crew', 'askBot'] },
      { name: '查红线和原话', bot: 'check', skills: ['backlink', 'claim', 'unit', 'adherence', 'crew', 'askBot'] },
      { name: '缺证据就交接', bot: 'main', human: '发起人批准', skills: ['handoff', 'approve'] },
      { name: '意见不同就另写一版', bot: 'write', human: '同学复核', skills: ['branch'] },
      { name: '把两版摆在一起', bot: 'gate', skills: ['compare', 'crew'] },
      { name: '送老师定稿', bot: 'gate', human: '张老师批准', skills: ['digest', 'askBot', 'approve', 'remember'] },
    ],
  },
  {
    id: 'baseline', name: '面板基准回归', uses: ['baseline', 'robust'],
    steps: [
      { name: '认数据', bot: 'stat', skills: ['probe', 'variableTable'] },
      { name: '跑回归', bot: 'stat', skills: ['twfe', 'fixedEffects'] },
      { name: '再算一遍', bot: 'stat', skills: ['recompute', 'crew'] },
      { name: '出表', bot: 'stat', skills: ['table', 'threeLine', 'askBot'] },
      { name: '稳健性检验', bot: 'stat', skills: ['robustOrder', 'crew'] },
    ],
  },
  {
    id: 'utest', name: '倒 U 型检验', uses: ['utest'],
    steps: [
      { name: '认数据', bot: 'stat', skills: ['probe'] },
      { name: '加二次项回归', bot: 'stat', human: '乙批准', skills: ['approve', 'twfe'] },
      { name: '检验形状', bot: 'stat', skills: ['sasabuchi', 'crew'] },
      { name: '算拐点区间', bot: 'stat', skills: ['fieller', 'turningPoint', 'crew'] },
      { name: '再算一遍', bot: 'stat', skills: ['recompute', 'crew'] },
      { name: '出表和图', bot: 'stat', skills: ['table', 'askBot'] },
    ],
  },
]
/** 这个技能用在哪条配方的第几步 */
export const usedIn = (id: string) =>
  FLOWS.flatMap((f) => f.steps.flatMap((x, i) => (x.skills.includes(id) ? [{ flow: f, n: i + 1, step: x }] : [])))
/** 写成一句话：同一条配方的几步并在一起 */
export const placeOf = (id: string) =>
  FLOWS.flatMap((f) => {
    const n = usedIn(id).filter((u) => u.flow === f).map((u) => u.n)
    return n.length ? [`${f.name}第 ${n.join('、')} 步`] : []
  }).join('，')
export const skillsOf = (bot: BotId) => SKILLS.filter((k) => usedIn(k.id).some((u) => u.step.bot === bot))
