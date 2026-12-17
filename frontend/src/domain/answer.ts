/** 离线版的问答：只按关键词回答已经发生的事，答不上来就直说。 */
import { REDLINES, SNIPPETS, usedLabel } from './copy'
import { botOf, BOT_IDS, spaced } from './bots'
import { crewOf, digest, planOf, runs } from './runs'
import { OLD, changedAnchor, comparePair, currentDraft, draftName, interpretStatus, lacksOf } from './state'
import { num } from './stats'
import type { AppState, BotId, Role } from './types'
import { homeOf, ideaNoted, ideaWhyNot, toIdea } from './ideas'
import { offAnchor, toRemember, whyNot } from './memory'
import { SLOT, queueOf } from './team'

const CAN: Record<BotId, string> = {
  main: '现在到哪一步、检验结果、红线、用了哪些规范、两版差别',
  write: '用了哪些规范、为什么这样写',
  stat: '拐点、置信区间、p 值',
  check: '哪条红线没过、怎么补',
  gate: '两版差在哪里、这周有什么变化',
}

/** 在问 Bot 自己怎么分工。“产业分工”“分几个子样本”这类写作要求不算 */
const TEAM = /子 ?agent|^怎么分工|(你|你们|大家|bot).{0,3}(怎么|如何).{0,3}(分工|安排|带小组)/i
const BUSY = /(你|你们|现在|大家).{0,4}(在忙|手上|排队)|排着(什么|哪)/

/** 这句话像不像在提问。没打问号也算 */
export const isQuestion = (t: string) => /[?？]\s*$/.test(t) || /(吗|呢|么|没有|了没)[。！!]?\s*$|^(什么|怎么|为什么|哪|谁|几|多少)|到哪|多少|怎么用|是什么|哪一?步|哪条|差在/.test(t.trim()) || TEAM.test(t) || BUSY.test(t) || /^(你好|您好|hi|hello|在吗)/i.test(t.trim())
export const UNKNOWN = '这是录好的演示，这句话我还不会处理。'

export function answer(bot: BotId, text: string, s: AppState, role: Role): string {
  const keep = toRemember(text)
  if (keep !== null) return whyNot(s, role, bot, keep, role) ?? `记住了，新增一条：“${keep}”。${botOf(bot).owner ? '只有你看得到。' : '记在我这里的，大家都看得到。'}想改或忘掉，在我的档案 memory.md 里。${offAnchor(s, keep)}离线版只记下来，不会改变录好的正文。`
  const idea = toIdea(text)
  if (idea !== null) {
    if (bot !== 'main' && bot !== homeOf(role)) return `想法先跟你自己的${spaced(botOf(homeOf(role)).name)}说，我这里没有记。`
    return ideaWhyNot(s, role, idea) ?? ideaNoted(role, s.ideaView)
  }
  if (BUSY.test(text)) {
    const say = (b: BotId) => { const q = queueOf(s, b); return q.length ? q.map((x) => `${x.what}（${SLOT[x.state]}，${x.note}）`).join('；') : '手上没有活' }
    return bot === 'main' ? `${BOT_IDS.filter((b) => b !== 'main').map((b) => `${botOf(b).name}：${say(b)}`).join('。')}。` : `${say(bot)}。`
  }
  const hit = (re: RegExp, ...who: BotId[]) => re.test(text) && (bot === 'main' || who.includes(bot))
  const d = currentDraft(s)
  if (/锚点/.test(text)) return `锚点是张老师定下的四件事：${s.anchors.map((a) => `${a.label}（${a.value}）`).join('、')}。${role === 'pi' ? '你想改，在 Orchestrator 这里点“改锚点”，确认之前会先列出哪几步要重算。' : '想改的话，在 Orchestrator 这里点“提议改锚点”，由张老师批准。'}`
  if (/红线.*(什么|意思|是啥)|什么.*红线/.test(text)) return '红线是三条检查：数字有出处、强结论有检验、读法和变量形式对得上。没过的写在那句旁边，只提醒，不挡着写，也不挡定稿。'
  if (TEAM.test(text)) {
    const list = runs(s)
    // 总管说全组的情况，别的 Bot 说自己最近一趟
    if (bot === 'main') return `五个 Bot 都是小组长，派不派子 Agent 自己判断。我排好谁先谁后，在“计划”里。到现在：${BOT_IDS.map((b) => { const n = list.filter((r) => r.bot === b).reduce((k, r) => k + crewOf(r), 0); return `${spaced(botOf(b).name)}${n ? `派过 ${n} 个` : '没派过'}` }).join('，')}。`
    const r = list.findLast((x) => x.bot === bot)
    return r ? `最近一趟活是${r.task}。${planOf(r)}` : '我还没有干过活。活来了，我自己判断是自己做，还是派子 Agent。'
  }
  if (hit(/到哪|哪一步|进度|下一步|轮到|该谁/, 'write', 'stat', 'check', 'gate')) {
    const at = interpretStatus(s)
    const old = changedAnchor(s)
    return `${at.label}，${at.desc}。${d ? `还没过的：${lacksOf(s, d).join('、') || '没有'}。` : ''}${old ? `${old.label}改过，旧结果标着“${OLD}”。` : ''}`
  }
  if (hit(/差在|差别|区别|两版|A ?版|B ?版/i, 'gate', 'write')) return comparePair(s) ? `数据和表都一样，写作要求只差一条：「${SNIPPETS.conservative.name}」A 版没用，B 版用了。` : '现在只有一版。'
  if (hit(/变化|这周|本周/, 'gate')) return `这周的变化：${digest(s).map((x) => `${x.at}，${x.text}`).join('；')}。`
  if (hit(/拐点|区间|p ?值|显著|检验|结果|系数/i, 'stat')) return s.tested ? `检验支持倒 U 型。拐点 ${num('t3.turning')}，95% 区间 ${num('t3.ciLow')} 至 ${num('t3.ciHigh')}，p = ${num('t3.p')}。${s.looked ? '' : '乙还没看过。'}这些是示例数据。` : `倒 U 型检验还没跑。基准回归的系数是 ${num('t2.b')}，在表 2。`
  if (hit(/红线|没过|怎么补|问题|通过/, 'check')) {
    if (!d) return '还没有正文可以查。'
    const bad = d.checks.filter((c) => !c.ok)
    return bad.length ? `${draftName(d.id)}没过「${bad.map((c) => REDLINES[c.id].name).join('、')}」。Analyst 在补，补完会写新的一稿。` : `${draftName(d.id)}的三条红线都过了。`
  }
  if (hit(/规范|语气|为什么|怎么写/, 'write')) return d ? `${draftName(d.id)}的规范：${d.decisions.map((x) => `${SNIPPETS[x.snippet].name}（${usedLabel(x)}）`).join('、')}。` : '还没开始写。'
  if (/^(你好|您好|hi|hello|在吗)/i.test(text.trim())) return `你好。可以问我：${CAN[bot]}、怎么分工。`
  return `${UNKNOWN}现在可以问我：${CAN[bot]}、怎么分工。${bot === 'main' ? '' : '要派活，跟 Orchestrator 说。'}`
}
