/** 离线版的问答：只按关键词回答已经发生的事，答不上来就直说。 */
import { BOTS, spaced } from './bots'
import { MEMBERS, REDLINES, SNIPPETS, STRENGTH_LABEL } from './copy'
import { DRAFT_NAME, runs } from './runs'
import { changedAnchor, comparePair, currentDraft, nextStep } from './state'
import { num } from './stats'
import type { AppState, BotId } from './types'

const CAN: Record<BotId, string> = {
  main: '现在到哪一步、检验结果、红线、用了哪些规范、两版差别',
  write: '用了哪些规范、为什么这样写',
  stat: '拐点、置信区间、p 值',
  check: '哪条红线没过、怎么补',
  gate: '两版差在哪里、这周有什么变化',
}

export function answer(bot: BotId, text: string, s: AppState): string {
  const hit = (re: RegExp, ...who: BotId[]) => re.test(text) && (bot === 'main' || who.includes(bot))
  const d = currentDraft(s)
  if (hit(/到哪|哪一步|进度|下一步|轮到|该谁/, 'write', 'stat', 'check', 'gate')) {
    if (changedAnchor(s)) return '锚点改过了，后面的步骤先停下，等张老师决定。'
    const n = nextStep(s)
    return n ? `现在轮到${MEMBERS[n.role].name}：${n.text}。` : '这一段已经定稿了。'
  }
  if (hit(/差在|差别|区别|两版|A ?版|B ?版/i, 'gate', 'write')) return comparePair(s) ? `只差一处：「${SNIPPETS.conservative.name}」A 版没用，B 版用了。原话、数据和表 3 都一样。` : '现在只有一版。'
  if (hit(/变化|这周|本周/, 'gate')) return `这周的进展：${runs(s).filter((r) => r.status !== 'warn').slice(-3).map((r) => `${spaced(BOTS[r.bot].name)}${r.line}`).join('；')}。`
  if (hit(/拐点|区间|p ?值|显著|检验|结果|系数/i, 'stat')) return s.utest === 'done' ? `检验支持倒 U 型。拐点 ${num('t3.turning')}，95% 区间 ${num('t3.ciLow')} 至 ${num('t3.ciHigh')}，p = ${num('t3.p')}。这些是示例数据。` : `倒 U 型检验还没跑。基准回归的系数是 ${num('t2.b')}，在表 2。`
  if (hit(/红线|没过|怎么补|问题|通过/, 'check')) {
    if (!d) return '还没有正文可以查。'
    const bad = d.checks.filter((c) => !c.ok)
    return bad.length ? `${DRAFT_NAME[d.id]}没过「${bad.map((c) => REDLINES[c.id].name).join('、')}」。补一份倒 U 型检验就能过。` : `${DRAFT_NAME[d.id]}的三条红线都过了。`
  }
  if (hit(/规范|语气|为什么|怎么写/, 'write')) return d ? `${DRAFT_NAME[d.id]}的规范：${d.decisions.map((x) => `${SNIPPETS[x.snippet].name}（${STRENGTH_LABEL[x.strength]}）`).join('、')}。` : '还没开始写。'
  return `这句我答不上来。离线版只会回答：${CAN[bot]}。`
}
