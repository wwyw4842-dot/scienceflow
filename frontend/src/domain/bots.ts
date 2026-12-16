/**
 * Bot、技能和流程配方。
 * 每个技能都归进至少一条配方的某一步；配方的每一步都写明由哪个 Bot 做。
 */
import { MEMBERS, REDLINES, SNIPPETS } from './copy'
import type { BotId, CoreBot, OwnBot, Party, Role, SnippetId } from './types'

export interface Bot { name: string; mark: string; owner: Role | null; job: string; mine?: string; color?: string }
export const BOT_IDS: CoreBot[] = ['main', 'write', 'stat', 'check', 'gate']
export const BOTS: Record<CoreBot, Bot> = {
  main: { name: '总管', mark: '总', owner: null, job: '听你说怎么写，派活，告诉你结果' },
  write: { name: '写作 Bot', mark: '写', owner: 'jia', job: '照甲的原话写正文', mine: '照你的原话写正文' },
  stat: { name: '统计 Bot', mark: '统', owner: 'yi', job: '跑回归和检验，再算一遍核对' },
  check: { name: '检查 Bot', mark: '查', owner: null, job: '查三条红线，看有没有偏离原话' },
  gate: { name: '把关 Bot', mark: '关', owner: 'pi', job: '把要决定的事摆齐，送给张老师', mine: '把要你决定的事摆齐，送到你这里' },
}
/** 名字以英文结尾时，和后面的汉字之间留一个空格 */
export const spaced = (name: string) => (/[A-Za-z]$/.test(name) ? `${name} ` : name)
export const isCore = (b: string): b is CoreBot => b in BOTS
/** 不是人，就是 Bot */
export const isBot = (p: Party): p is BotId => !(p in MEMBERS)

/* ---------- 自己建的 ---------- */

/** 做新 Bot 时能直接用的。tries：建好以后，聊天页上可点的开头 */
export const TEMPLATES: { name: string; job: string; color: string; tries: string[] }[] = [
  { name: '引言写手', job: '帮我写论文引言', color: '#c0394f', tries: ['写一段数字经济和绿色创新的引言', '先给三个切入点', '看看引言哪里太平'] },
  { name: '数据分析', job: '帮我分析数据，出表和图', color: '#2f6db3', tries: ['分析混凝土强度数据，看哪个因素最要紧', '先看看数据干不干净', '画一张预测和实测的对比图'] },
  { name: '文献综述', job: '帮我梳理已有研究，写成综述', color: '#0f7c8a', tries: ['数字经济和绿色创新有哪些研究', '列一个综述提纲', '写综述的第一段'] },
  { name: '润色改写', job: '帮我把句子改顺，意思不变', color: '#7a5bd0', tries: ['把第一段改顺一点', '找出太长的句子', '看看稿子哪里太平'] },
  { name: '审稿人', job: '帮我挑毛病，指出哪里站不住', color: '#5b6b2f', tries: ['挑出最站不住的三处', '第一段说服力够吗', '审稿人会怎么问'] },
]
export const COLORS = [...TEMPLATES.map((t) => t.color), '#b3541e', '#2f6db3']
export const triesOf = (b: Bot) => TEMPLATES.find((t) => t.name === b.name)?.tries ?? ['先列个提纲', '写一段给我看看', '看看稿子哪里太平']
let own = new Map<string, Bot>()
/** 名单由 store 给：开了后端听后端的，没开就是存在浏览器里的 */
export const setOwnBots = (list: OwnBot[]) => {
  own = new Map(list.map((b) => [b.id, { name: b.name, mark: [...b.name][0]?.toUpperCase() ?? 'B', owner: b.who, job: b.job, color: /^#[0-9a-f]{6}$/i.test(b.color ?? '') ? b.color : (TEMPLATES.find((t) => t.name === b.name)?.color ?? COLORS[[...b.id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]) }]))
}
/** 任何一个 Bot 的名字、主人、做什么。删掉了的、还没拿到名单的，给个空壳 */
export const botOf = (b: BotId): Bot => (isCore(b) ? BOTS[b] : own.get(b)) ?? { name: 'Bot', mark: 'B', owner: null, job: '' }
/** 对主人说话用“你” */
export const jobOf = (b: BotId, me: Role) => (botOf(b).owner === me && botOf(b).mine) || (isCore(b) ? BOTS[b].job : botOf(b).job.replace(/^帮我/, '帮你'))
/** 名字能不能用。能用返回空 */
export const nameWhyNot = (name: string, list: OwnBot[], except?: string) => {
  const n = name.trim()
  return !n ? '起个名字' : [...n].length > 20 ? '名字最多 20 个字' : list.some((b) => !b.off && b.id !== except && b.name === n) || BOT_IDS.some((b) => BOTS[b].name === n) ? '已经有叫这个名字的了' : ''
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
    free: ['检查每一稿，没过的写在那句旁边', '告诉总管派人去补'],
    never: ['改正文', '拦住不让写、不让定稿'],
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
