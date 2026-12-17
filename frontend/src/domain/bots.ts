/**
 * Bot、技能和流程配方。
 * 每个技能都归进至少一条配方的某一步；配方的每一步都写明由哪个 Bot 做。
 */
import { MEMBERS, REDLINES, SNIPPETS } from './copy'
import type { BotId, CoreBot, ModuleId, OwnBot, Party, PresetOverride, Role, SnippetId } from './types'

export interface Bot {
  name: string
  mark: string
  owner: Role | null
  job: string
  mine?: string
  color?: string
  soul?: string
  modules: ModuleId[]
  canWriteDraft: boolean
  canSaveTable: boolean
  customized?: boolean
}
export const BOT_IDS: CoreBot[] = ['main', 'write', 'stat', 'check', 'gate']
export const ALL_MODULES: { id: ModuleId; name: string; desc: string }[] = [
  { id: 'memory', name: '课题记忆', desc: '读写课题记忆、锚点核对、批注与双方证据收集' },
  { id: 'norms', name: '规范库', desc: '检索与筛选适用的学术写作与报告规范' },
  { id: 'notes', name: '文献笔记', desc: '检索课题文献笔记与已有研究结论' },
  { id: 'stats', name: '统计与实验计算', desc: '字段探测、模型/回归计算、假设检验与独立复算' },
  { id: 'tables', name: '结果表与溯源', desc: '读取结果表引用、数字回链溯源与统计表归档' },
  { id: 'checks', name: '质检与红线', desc: '强论断检验核查、单位口径核查与原话遵从检查' },
  { id: 'messages', name: '协作与裁决卡', desc: '起草跨成员交接单、发送通知与发起拍板裁决卡' },
]
export const DEFAULT_MODULES: Record<CoreBot, ModuleId[]> = {
  main: ['memory', 'messages'],
  write: ['memory', 'norms', 'notes', 'tables'],
  stat: ['memory', 'norms', 'stats', 'tables', 'messages'],
  check: ['memory', 'tables', 'checks'],
  gate: ['memory', 'messages'],
}
export const BOTS: Record<CoreBot, Bot> = {
  main: { name: 'Orchestrator', mark: 'O', owner: null, job: '全局课题统筹、记忆锚点核对与跨模块调度', modules: DEFAULT_MODULES.main, canWriteDraft: true, canSaveTable: false },
  write: { name: 'Writer', mark: 'W', owner: 'jia', job: '文献引证、写作规范挑选与论文多版本撰稿', mine: '按你的意图选规范、引数据、写正文', modules: DEFAULT_MODULES.write, canWriteDraft: true, canSaveTable: false },
  stat: { name: 'Analyst', mark: 'A', owner: 'yi', job: '数据探测、统计/机器学习建模、独立复算与图表产物', modules: DEFAULT_MODULES.stat, canWriteDraft: false, canSaveTable: true },
  check: { name: 'Verifier', mark: 'V', owner: null, job: '同行质检、数字出处回链、论断核查与旁注提醒', modules: DEFAULT_MODULES.check, canWriteDraft: false, canSaveTable: false },
  gate: { name: 'Gate', mark: 'G', owner: 'pi', job: '多版分歧证据比对、锚点仲裁与导师定稿准入', mine: '把分歧证据与待裁决事项摆齐交给你', modules: DEFAULT_MODULES.gate, canWriteDraft: false, canSaveTable: false },
}
/** 名字以英文结尾时，和后面的汉字之间留一个空格 */
export const spaced = (name: string) => (/[A-Za-z]$/.test(name) ? `${name} ` : name)
export const isCore = (b: string): b is CoreBot => b in BOTS
/** 不是人，就是 Bot */
export const isBot = (p: Party): p is BotId => !(p in MEMBERS)

/* ---------- 统一的封装实例（预置覆盖 + 自建） ---------- */

/** 做新 Bot 时能直接用的预设封装模板（自带推荐能力模块与写权限） */
export const TEMPLATES: { name: string; job: string; color: string; modules: ModuleId[]; canWriteDraft: boolean; canSaveTable: boolean; tries: string[] }[] = [
  { name: 'Literature', job: '帮我梳理已有研究，提炼空白并写成综述', color: '#0f7c8a', modules: ['memory', 'norms', 'notes', 'tables'], canWriteDraft: true, canSaveTable: false, tries: ['数字经济和绿色创新有哪些研究', '列一个综述提纲', '写综述的第一段'] },
  { name: 'IntroWriter', job: '帮我构思并撰写论文引言', color: '#c0394f', modules: ['memory', 'norms', 'notes', 'tables'], canWriteDraft: true, canSaveTable: false, tries: ['写一段数字经济和绿色创新的引言', '先给三个切入点', '看看引言哪里太平'] },
  { name: 'Experiment', job: '帮我分析实验数据、交叉复算并出表和图', color: '#2f6db3', modules: ['memory', 'norms', 'stats', 'tables'], canWriteDraft: false, canSaveTable: true, tries: ['分析混凝土强度数据，看哪个因素最要紧', '先看看数据干不干净', '画一张预测和实测的对比图'] },
  { name: 'Polisher', job: '帮我润色学术语言，压缩冗余且原意不变', color: '#7a5bd0', modules: ['memory', 'norms', 'tables'], canWriteDraft: true, canSaveTable: false, tries: ['把第一段改顺一点', '找出太长的句子', '看看稿子哪里太平'] },
  { name: 'Reviewer', job: '以审稿人视角挑逻辑漏洞与缺出处论断', color: '#5b6b2f', modules: ['memory', 'notes', 'tables', 'checks'], canWriteDraft: false, canSaveTable: false, tries: ['挑出最站不住的三处', '第一段说服力够吗', '审稿人会怎么问'] },
]
export const COLORS = [...TEMPLATES.map((t) => t.color), '#b3541e', '#2f6db3']
export const triesOf = (b: Bot) => TEMPLATES.find((t) => t.name === b.name)?.tries ?? ['先列个提纲', '写一段给我看看', '看看稿子哪里太平']
let own = new Map<string, Bot>()
let presets = new Map<CoreBot, PresetOverride>()
/** 名单与预置覆盖由 store 给：开了后端听后端的，没开就是存在浏览器里的 */
export const setOwnBots = (list: OwnBot[], presetMap?: Record<string, PresetOverride>) => {
  own = new Map(list.map((b) => [b.id, {
    name: b.name,
    mark: (b.mark?.trim() || [...b.name][0] || 'B').toUpperCase(),
    owner: b.who,
    job: b.job,
    soul: b.soul,
    modules: b.modules ?? DEFAULT_MODULES.write,
    canWriteDraft: b.canWriteDraft ?? true,
    canSaveTable: b.canSaveTable ?? false,
    color: /^#[0-9a-f]{6}$/i.test(b.color ?? '') ? b.color : (TEMPLATES.find((t) => t.name === b.name)?.color ?? COLORS[[...b.id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]),
  }]))
  if (presetMap !== undefined) {
    presets = new Map(Object.entries(presetMap).filter(([k]) => isCore(k)).map(([k, v]) => [k as CoreBot, v]))
  }
}
/** 任何一个 Bot（预置或自建）的当前封装定义 */
export const botOf = (b: BotId): Bot => {
  if (isCore(b)) {
    const ov = presets.get(b)
    if (!ov) return BOTS[b]
    return {
      ...BOTS[b],
      ...(ov.name ? { name: ov.name } : {}),
      ...(ov.mark ? { mark: ov.mark.toUpperCase() } : ov.name ? { mark: [...ov.name][0]?.toUpperCase() ?? BOTS[b].mark } : {}),
      ...(ov.job ? { job: ov.job } : {}),
      ...(ov.soul !== undefined ? { soul: ov.soul } : {}),
      ...(ov.modules ? { modules: ov.modules } : {}),
      ...(ov.canWriteDraft !== undefined ? { canWriteDraft: ov.canWriteDraft } : {}),
      ...(ov.canSaveTable !== undefined ? { canSaveTable: ov.canSaveTable } : {}),
      customized: true,
    }
  }
  return own.get(b) ?? { name: 'Bot', mark: 'B', owner: null, job: '', modules: DEFAULT_MODULES.write, canWriteDraft: true, canSaveTable: false }
}
/** 对主人说话用“你” */
export const jobOf = (b: BotId, me: Role) => {
  const cur = botOf(b)
  if (isCore(b) && !cur.customized) return (cur.owner === me && cur.mine) || cur.job
  return cur.owner === me ? cur.job.replace(/^帮我/, '帮你') : cur.job
}
/** 名字能不能用。能用返回空（支持修改预置席位自身名字 except=id） */
export const nameWhyNot = (name: string, list: OwnBot[], except?: string) => {
  const n = name.trim()
  if (!n) return '起个名字'
  if ([...n].length > 20) return '名字最多 20 个字'
  const low = n.toLowerCase()
  const clashOwn = list.some((b) => !b.off && b.id !== except && b.name.toLowerCase() === low)
  const clashCore = BOT_IDS.some((b) => b !== except && botOf(b).name.toLowerCase() === low)
  return clashOwn || clashCore ? '已经有叫这个名字的了' : ''
}
/** “帮我建一个专门写引言的 Bot”。返回要它干什么；没说干什么返回空字；不是这个意思返回 null */
export const toMake = (t: string): string | null => t.trim().match(/^(?:请|麻烦)?(?:帮我|给我)?(?:新?建|做|加|来)一?个(?:专门|专管)?(.*?)的?\s*bot[。！!]?$/i)?.[1].trim() ?? null

/** 每个 Bot 能做什么、不做什么。做之前要问一句的只有 STOPS 那四种 */
export const OWN_RIGHTS = {
  free: ['写稿、改稿，旧的一稿都留着', '查规范、查文献、取表里的数字', '派几个子 Agent 分头做', '缺技能自己做，缺工具自己接'],
  never: ['自己编数字、编文献', '把你说的话告诉别人'],
}
export const RIGHTS: Record<CoreBot, { free: string[]; never: string[] }> = {
  main: {
    free: ['记下原话，核对锚点', '直接给别的 Bot 派活，同时派几件也行', '你说了“让乙补一下”，就把你的原话发过去', '缺技能自己做，缺工具自己接'],
    never: ['改锚点，那只有张老师能改', '删掉或改动原话', '把一个人私下说的话告诉别人'],
  },
  write: {
    free: ['查规范、查文献、取表里的数字', '有新结果、有批注、有人不同意，就写新的一稿', '把看出来的习惯记下来，甲点“忘掉”就不用了'],
    never: ['自己编数字', '覆盖旧的一稿', '把甲私下说的话告诉别人'],
  },
  stat: {
    free: ['跑新的检验，结果另存一份，跑完告诉乙', '把结果再算一遍核对，两次不一样也照实写', '把经验记下来，乙点“忘掉”就不用了'],
    never: ['上传数据', '自己换变量或样本', '把乙私下说的话告诉别人'],
  },
  check: {
    free: ['检查每一稿，没过的写在那句旁边', '告诉 Orchestrator 派人去补'],
    never: ['改正文或改结果表', '拦住不让写、不让定稿'],
  },
  gate: {
    free: ['整理这周的变化', '把两版并排摆好', '把写好的稿子和没过的几条送给张老师', '把批注记下来，张老师点“忘掉”就不用了'],
    never: ['替张老师选，替张老师定稿', '说哪一版更好', '把张老师私下说的话告诉别人'],
  },
}
/** 只有这四种事，做之前停下来问一句。只停那一件，别的接着做 */
export const STOPS = ['把没公开的想法、私下的话给别人看', '发到课题组外面', '花钱、登录、用密钥', '在这台电脑上跑 Bot 自己找来的程序']

export type Category = 'check' | 'norm' | 'method' | 'team'
export const CATEGORIES: { id: Category; name: string }[] = [
  { id: 'check', name: '检查' },
  { id: 'norm', name: '写作规范' },
  { id: 'method', name: '统计方法' },
  { id: 'team', name: '协作' },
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
  { id: 'recompute', name: '另一套算法复算', desc: '换一套程序再算一遍，两次不一样也照实写。', cat: 'method', tools: ['recompute', 'compare_results'] },
  { id: 'table', name: '出三线表与曲线图', desc: '把结果存成新的表和图，旧的不动，再告诉用得上的人。', cat: 'method', tools: ['save_table', 'send_message'] },
  { id: 'slots', name: '识别原话标签', desc: '从一句话里认出要求，比如“结论强度：强”。', cat: 'team', tools: ['detect_slots'] },
  { id: 'remember', name: '记住原话和批注', desc: '一条记一件事，原话一字不改。Bot 自己总结的也直接记，不合适就点“忘掉”。', cat: 'team', tools: ['remember', 'read_memory', 'read_note'] },
  { id: 'anchorGuard', name: '核对锚点', desc: '原话和锚点对不上时，锚点不动，活照做，标出哪里不同，再告诉张老师。', cat: 'team', tools: ['read_memory', 'check_anchors'] },
  { id: 'dispatch', name: '派活给 Bot', desc: '看这件事该谁做，交给对应的 Bot。', cat: 'team', tools: ['dispatch'] },
  { id: 'crew', name: '派子 Agent 分头做', desc: '几件事互不影响时，一件派一个，同时做，组长核对后合起来。', cat: 'team', tools: ['merge_results'] },
  { id: 'askBot', name: '找别的 Bot 帮忙', desc: 'Bot 之间直接问、直接派活，不用先问对方的主人。主人看得到，随时能叫停。', cat: 'team', tools: ['ask_bot'] },
  { id: 'handoff', name: '起草交接单', desc: '附上原话和完成标准，直接发给要帮忙的人。', cat: 'team', tools: ['draft_handoff', 'send_message'] },
  { id: 'approve', name: '请人批准', desc: '只有改锚点和要停下来问的那四种事，才出一张批准卡片，写明要做什么、会影响什么、能不能撤回。', cat: 'team', tools: ['ask_person'] },
  { id: 'branch', name: '另写一版', desc: '有人不同意时另写一版，原来那版不动。', cat: 'team', tools: ['read_review', 'write_paragraph'] },
  { id: 'compare', name: '并排对比两版', desc: '指出两版到底差在哪里，其余是否相同。', cat: 'team', tools: ['compare_inputs', 'collect_evidence'] },
  { id: 'digest', name: '整理本周变化', desc: '只挑张老师需要知道的事。', cat: 'team', tools: ['collect_digest'] },
]
export const skill = (id: string) => SKILLS.find((x) => x.id === id)!

export interface FlowStep { name: string; bot: CoreBot | null; human?: string; skills: string[] }
export const FLOWS: { id: string; name: string; uses: string[]; steps: FlowStep[] }[] = [
  {
    id: 'interpret', name: '结果解读写作', uses: ['interpret'],
    steps: [
      { name: '读懂原话', bot: 'main', skills: ['slots', 'remember', 'anchorGuard', 'crew', 'dispatch'] },
      { name: '挑规范，写正文', bot: 'write', skills: ['conservative', 'coefReport', 'threeLine', 'turningPoint', 'logUnit', 'litExpand', 'crew', 'askBot'] },
      { name: '查红线和原话', bot: 'check', skills: ['backlink', 'claim', 'unit', 'adherence', 'crew', 'askBot'] },
      { name: '缺什么就派人补', bot: 'main', skills: ['handoff', 'approve'] },
      { name: '意见不同就另写一版', bot: 'write', human: '谁都能说', skills: ['branch'] },
      { name: '把两版摆在一起', bot: 'gate', skills: ['compare', 'crew'] },
      { name: '送老师定稿', bot: 'gate', human: '张老师定稿', skills: ['digest', 'askBot', 'approve', 'remember'] },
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
      { name: '加二次项回归', bot: 'stat', skills: ['twfe'] },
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
