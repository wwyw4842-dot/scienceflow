import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const JIA_SAMPLE = '写一段结果解读，把倒 U 型关系写鲜明'
const account = (p: Page) => p.getByRole('button', { name: /^账号：/ })
const as = async (p: Page, name: string) => { await account(p).click(); await p.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click() }
const page_ = (p: Page, name: string | RegExp) => p.getByRole('navigation', { name: '页面' }).getByRole('link', { name }).click()
const bot = (p: Page, name: string) => p.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: new RegExp(`^${name}`) }).click()
const pick = (p: Page, name: string | RegExp) => p.getByRole('main').getByRole('button', { name }).click()
async function saySample(p: Page) {
  const box = p.locator('.composer textarea')
  await box.fill(JIA_SAMPLE)
  await box.press('Enter')
}
async function stage(p: Page, n: number) {
  if (await p.getByRole('button', { name: /打开菜单/ }).isVisible()) await p.getByRole('button', { name: /打开菜单/ }).click()
  await p.locator('.demo summary').click()
  await p.getByLabel('跳到哪一步').selectOption(String(n))
  await p.locator('.demo summary').click()
}

/** 每个用例都检查：没有报错，也没有请求离开本机 */
test.beforeEach(async ({ page }) => {
  const bad: string[] = []
  page.on('pageerror', (e) => bad.push(`pageerror ${e.message}`))
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(`console ${m.text()}`))
  page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1:5188\/|data:|blob:)/.test(r.url()) && bad.push(`external ${r.url()}`))
  ;(page as Page & { bad?: string[] }).bad = bad
})
test.afterEach(async ({ page }) => expect((page as Page & { bad?: string[] }).bad).toEqual([]))

test('甲说一句，后面自己往下走：补检验、写第二稿，一次都不用点；乙和张老师想说就说，直到定稿', async ({ page }) => {
  await page.goto('/?as=jia')
  await expect(page.getByRole('heading', { name: 'Orchestrator' })).toBeVisible()
  await saySample(page)
  // 初稿直接摆在右侧稿子里，旁边提醒，不拦；随后自动补检验并写出第二稿
  await expect(page.locator('.desk-p .paper')).toContainText('呈现显著的倒 U 型关系')
  await expect(page.locator('.log')).toContainText('乙还没看过')
  await expect(page.locator('.work', { hasText: '写好了第二稿，上一稿留着' })).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('.idle')).toContainText('第二稿写好了，还没定稿')
  await expect(page.locator('.ask, .ok-card')).toHaveCount(0)
  // 初稿留着，切版本还能看到
  await page.locator('.vers summary').click()
  await page.locator('.vers button', { hasText: '初稿' }).click()
  await expect(page.locator('.desk-p .paper')).not.toContainText('Sasabuchi')
  await page.getByRole('button', { name: '回到最新' }).click()

  await pick(page, '切到乙')
  await pick(page, /另写一版/)
  await as(page, '张老师')
  await expect(page.getByRole('heading', { name: '甲和乙写法不同，用哪一版？' })).toBeInViewport()
  await pick(page, '填入示例批注')
  await pick(page, /用 A 版/)
  // 写了批注就自动改，甲不用点
  await expect(page.getByRole('heading', { name: '第三稿写好了，定稿吗？' })).toBeVisible()
  await expect(page.locator('.desk-p .paper')).toContainText('95% 置信区间为')
  await pick(page, /定稿$/)
  await expect(page.locator('.final')).toContainText('定稿了，用的是第三稿')
  await expect(page.getByRole('button', { name: '复制全文' })).toBeVisible()
})

test('检查只提醒：初稿缺检验也能定稿，没过的照实写在旁边；定稿以后检验照样补，旧定稿留着', async ({ page }) => {
  await page.goto('/?as=pi')
  await stage(page, 1)
  await expect(page.locator('.ask .lack')).toHaveText('没过「强论断必须有检验」')
  await pick(page, /定稿$/)
  await expect(page.locator('.did').last()).toContainText('定稿了，用的是初稿')
  await expect(page.getByRole('heading', { name: '第二稿写好了，定稿吗？' })).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('.ask .lack')).toHaveText('表 3 乙还没看过')
  await pick(page, /定稿$/)
  await expect(page.locator('.final')).toContainText('定稿了，用的是第二稿')
  // 定稿后再写一句，自动另存一稿
  await page.locator('.small-ask', { hasText: '再改' }).click()
  await pick(page, '填入示例批注')
  await pick(page, '照这句改')
  await expect(page.getByRole('heading', { name: '第三稿写好了，定稿吗？' })).toBeVisible()
  await expect(page.locator('.did', { hasText: '定稿了' })).toHaveText([/初稿/, /第二稿/])
  await page_(page, '过程追溯')
  await expect(page.locator('.did.wide', { hasText: '用的是初稿' })).toBeVisible()
})

test('放过程的时候照样能说话：问一句马上答，检验接着补', async ({ page }) => {
  await page.goto('/?as=jia')
  await stage(page, 1)
  await page.locator('.composer textarea').fill('现在到哪一步了？')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.locator('.said').last()).toContainText('初稿写好了')
  await expect(page.locator('.work', { hasText: '写好了第二稿' })).toBeVisible({ timeout: 10_000 })
})

test('消息里也能直接回：任务、同学、别人的 Bot、建议', async ({ page }) => {
  await page.goto('/?as=jia#/msg/pi')
  await expect(page.locator('.bub.task')).toContainText('周五前把')
  await pick(page, '做完了')
  await expect(page.locator('.bub.task')).toContainText('已做完')
  await stage(page, 3)
  await page.locator('.th', { hasText: /乙的\s*Analyst/ }).click()
  await expect(page.locator('.bub.work').last()).toContainText('乙还没看过')
  await as(page, '乙')
  await page.locator('.th', { hasText: 'Verifier' }).click()
  await expect(page.locator('.bub.suggest')).toContainText('只差 0.23')
  await page.locator('.th', { hasText: /甲的\s*Writer/ }).click()
  await page.locator('.bub').last().getByRole('button', { name: /看过了/ }).click()
  await as(page, '张老师')
  await page.locator('.th', { hasText: 'Gate' }).click()
  await page.locator('.bub').last().getByRole('button', { name: /定稿$/ }).click()
  await expect(page.locator('.bub').last()).toContainText('✓ 已定稿')
})

test('两个窗口能互相发消息，老师能派任务', async ({ page, context }) => {
  await page.goto('/?as=pi#/msg/yi')
  const yi = await context.newPage()
  await yi.goto('/?as=yi#/msg/jia')
  await expect(page.getByText('在别处说的话')).toHaveCount(0)
  await page.getByLabel('作为任务派给乙').check()
  await page.getByLabel('写消息').fill('补一张描述统计表，周四要。')
  await page.keyboard.press('Enter')
  await expect(yi.locator('.th', { hasText: '张老师' })).toContainText('补一张描述统计表')
  await yi.locator('.th', { hasText: '张老师' }).click()
  await yi.locator('.bub.task').last().getByRole('button', { name: '做完了' }).click()
  await expect(page.locator('.bub.task').last()).toContainText('对方已做完')
})

test('过程追溯：展开工具调用，看到查了什么、来自哪里', async ({ page }) => {
  await page.goto('/?as=yi')
  await stage(page, 4)
  await page_(page, '过程追溯')
  await page.getByRole('group', { name: '看哪个 Bot' }).getByRole('button', { name: /Writer/ }).click()
  await page.getByRole('button', { name: /写好了初稿/ }).click()
  await page.locator('.run', { hasText: '写好了初稿' }).locator('summary', { hasText: '查文献笔记' }).click()
  await expect(page.locator('.call[open]')).toContainText('笔记 19')
  await expect(page.locator('.call[open]')).toContainText('search_notes')
  // 组长怎么安排的、哪几步是子 Agent 同时做的、找了哪个 Bot
  const v1 = page.locator('.run', { hasText: '写好了初稿' })
  await expect(v1.locator('.plan')).toContainText('派了 3 个子 Agent')
  await expect(v1.getByRole('group', { name: '子 Agent 做的' }).locator('.call')).toHaveCount(3)
  await page.getByRole('button', { name: /写好了第二稿/ }).click()
  await expect(page.locator('.run', { hasText: '写好了第二稿' }).locator('.call', { hasText: '核对表 3' })).toContainText('Analyst')
  await page.getByLabel('只看查了什么').check()
  await expect(page.locator('.call', { hasText: '写正文' })).toHaveCount(0)
})

test('流程配方：按类别能按流程筛，按 Bot 能看 soul.md 等文件', async ({ page }) => {
  await page.goto('/?as=jia')
  await page_(page, '流程配方')
  await page.getByRole('button', { name: '倒 U 型检验', exact: true }).click()
  await expect(page.getByRole('list', { name: '倒 U 型检验的步骤' }).getByRole('listitem')).toHaveCount(6)
  await expect(page.locator('.sk', { hasText: 'Sasabuchi 检验' })).toContainText('第 3 步')
  await expect(page.locator('.sk', { hasText: '数字必须有出处' })).toHaveCount(0)
  await page.getByRole('button', { name: '按 Bot' }).click()
  await page.getByRole('group', { name: '选一个 Bot' }).getByRole('button', { name: /Analyst/ }).click()
  await expect(page.locator('.md h1')).toHaveText('Analyst')
  await expect(page.locator('.md')).toContainText('我怎么带小组')
  await page.getByRole('button', { name: 'workflow.md' }).click()
  await expect(page.locator('.md')).toContainText('做机制/非线性检验')
  await page.locator('.md').getByRole('button', { name: 'Sasabuchi 检验' }).click()
  await expect(page.getByRole('dialog', { name: 'Sasabuchi 检验' })).toContainText('倒 U 型检验，第 3 步')
  await page.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: 'memory.md' }).click()
  await expect(page.locator('.memos')).toContainText('基准回归在表 2')
})

test('记忆一条一条的：加、改、忘掉、恢复；别人的 Bot 只能看', async ({ page }) => {
  await page.goto('/?as=jia#/bot/write/files')
  await page.getByRole('button', { name: 'memory.md' }).click()
  await page.getByLabel('加一条记忆').fill('表格都放到附录')
  await page.keyboard.press('Enter')
  const one = page.locator('.memo', { hasText: '表格都放到附录' })
  await expect(one).toContainText('你加的')
  await one.getByRole('button', { name: '改' }).click()
  await page.getByLabel('改这一条').fill('大表放到附录')
  await page.getByRole('button', { name: '保存' }).click()
  const two = page.locator('.memo:not(.off)', { hasText: '大表放到附录' })
  await two.getByRole('button', { name: '忘掉' }).click()
  await expect(two).toHaveCount(0)
  await page.getByText(/不再用的 2 条/).click()
  await page.getByRole('button', { name: '恢复' }).click()
  await expect(two).toBeVisible()
  // 锚点带锁，没有按钮
  await expect(page.locator('.memo', { hasText: '主样本' }).getByRole('button')).toHaveCount(0)
  await page.goto('/?as=jia#/bot/stat/files')
  await page.getByRole('button', { name: 'memory.md' }).click()
  await expect(page.getByLabel('加一条记忆')).toHaveCount(0)
  // 聊天里说“记住”，也会加一条
  await page.goto('/?as=jia#/bot/write')
  await page.locator('.composer textarea').fill('记住：先说结论，再报数字')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.locator('.said').last()).toContainText('记住了，新增一条')
  await page.getByRole('button', { name: '档案' }).click()
  await page.getByRole('button', { name: 'memory.md' }).click()
  await expect(page.locator('.memo', { hasText: '先说结论，再报数字' })).toBeVisible()
})

test('不等谁批准：计划自己往下走，Bot 总结的直接记、能忘掉，先问一句的只有四种', async ({ page }) => {
  await page.goto('/?as=jia')
  await page.getByRole('button', { name: '计划' }).click()
  await expect(page.locator('.plan-l .now')).toContainText('等你说一句')
  await stage(page, 3)
  await expect(page.locator('.plan-l .now')).toHaveCount(0)
  await expect(page.locator('.plan-l .free')).toHaveCount(3)
  await bot(page, 'Writer')
  await page.getByRole('button', { name: '档案' }).click()
  await page.getByRole('button', { name: 'memory.md' }).click()
  const own = page.locator('.memo', { hasText: '结论要鲜明' }).filter({ hasNotText: '原话' })
  await expect(own).toContainText('Bot 自己总结的')
  await own.getByRole('button', { name: '忘掉' }).click()
  await expect(page.locator('.memo:not(.off)', { hasText: '写结果解读时' })).toHaveCount(0)
  await page.getByRole('button', { name: 'permissions.md' }).click()
  await expect(page.locator('.md')).toContainText('发到课题组外面')
  await expect(page.locator('.md')).not.toContainText('批准')
})

test('技能、Bot、MCP 互相连着：搜索、卡片、弹窗、追溯都能跳过去', async ({ page }) => {
  await page.goto('/?as=jia')
  await stage(page, 4)
  await page_(page, '流程配方')
  // 技能卡片 → 它用到的 MCP → 在用它的技能 → Bot
  await page.locator('.sk', { hasText: 'Sasabuchi 检验' }).getByRole('button', { name: '统计计算' }).click()
  const dlg = page.getByRole('dialog', { name: '统计计算 MCP' })
  await expect(dlg).toContainText('sasabuchi_test')
  await dlg.getByRole('button', { name: '拐点置信区间' }).click()
  await expect(page.getByRole('dialog', { name: '拐点置信区间' })).toContainText('统计计算')
  await page.getByRole('dialog').getByRole('button', { name: /看\s*Analyst\s*的档案/ }).click()
  // Bot 的档案包含四份文档与封装配置；共用的技能和 MCP 是跳转标签
  await expect(page.getByRole('group', { name: '文件' }).getByRole('button')).toHaveText(['soul.md', 'workflow.md', 'memory.md', 'permissions.md', '封装配置'])
  await page.locator('.rel').getByRole('button', { name: '结果表' }).click()
  await expect(page.getByRole('dialog', { name: '结果表 MCP' })).toBeVisible()
  await page.getByRole('button', { name: '关闭' }).click()
  await page.locator('.rel').getByRole('button', { name: /还有 \d+ 个/ }).click()
  await expect(page.locator('.rel').getByRole('button', { name: '稳健性结果的排列' })).toBeVisible()
  // 搜索：对上的在前，相关的另列
  await page.getByLabel('搜技能、Bot 和 MCP').fill('拐点')
  const found = page.getByRole('region', { name: '搜索结果' })
  await expect(found.getByRole('heading', { name: /相关的 MCP/ })).toBeVisible()
  await found.getByRole('button', { name: '结果表' }).last().click()
  await page.getByRole('button', { name: '看每次用了什么' }).click()
  await expect(page.getByText('只看 结果表 MCP')).toBeVisible()
  await expect(page.locator('.call', { hasText: '跑回归' })).toHaveCount(0)
  // 追溯里的工具也能回到它的 MCP
  await page.locator('.call').first().locator('summary').click()
  await page.locator('.call[open]').getByRole('button', { name: '结果表 MCP' }).click()
  await expect(page.getByRole('dialog', { name: '结果表 MCP' })).toBeVisible()
  await page.getByRole('button', { name: '关闭' }).click()
  await expect(page.getByRole('button', { name: '按 MCP' })).toHaveAttribute('aria-pressed', 'true')
})

test('小组协作：看得到谁在做、互相说了什么；算完大家都能看，标着乙还没看过', async ({ page }) => {
  await page.goto('/?as=yi')
  await stage(page, 1)
  await page.getByRole('button', { name: '小组协作' }).click()
  const stat = page.getByRole('region', { name: 'Analyst 手上的活' })
  await expect(stat.locator('li').nth(1)).toContainText('补倒 U 型检验')
  await expect(stat.locator('li').nth(1)).toContainText('正在做')
  await stage(page, 3)
  await as(page, '甲')
  await bot(page, 'Analyst')
  await expect(page.locator('.log')).toContainText('1.11')
  await expect(page.locator('.log')).toContainText('乙还没看过')
  await as(page, '乙')
  await bot(page, 'Orchestrator')
  await pick(page, /看过了/)
  await as(page, '甲')
  await bot(page, 'Analyst')
  await expect(page.locator('.log')).toContainText('乙看过了')
  await bot(page, 'Writer')
  await page.getByRole('button', { name: '小组协作' }).click()
  await expect(page.locator('.letters li', { hasText: '问一句' })).toContainText('可以引用')
})

test('按数字键只答一张卡片，按住不放不会连着定稿', async ({ page }) => {
  await page.goto('/?as=pi')
  await stage(page, 4)
  await expect(page.getByRole('button', { name: /用 A 版/ })).toBeVisible()
  await page.waitForTimeout(600)
  await page.locator('.log').click({ position: { x: 5, y: 5 } })
  await page.keyboard.down('1')
  for (let i = 0; i < 25; i++) { await page.waitForTimeout(100); await page.keyboard.down('1') }
  await page.keyboard.up('1')
  // 版本选了，但定稿还在等张老师点
  await expect(page.locator('.did').last()).toContainText('采用 A 版')
  await expect(page.locator('.ask').getByRole('button', { name: /定稿$/ })).toBeVisible()
  // 点开的小事，不跟着数字键走
  await stage(page, 7)
  await page.locator('.small-ask').first().click()
  await page.waitForTimeout(600)
  await page.keyboard.press('1')
  await expect(page.locator('.log .ask')).toHaveCount(1)
})

test('每个 Bot 能单独点开，问得到答案', async ({ page }) => {
  await page.goto('/?as=jia')
  await stage(page, 3)
  for (const n of ['Writer', 'Analyst', 'Verifier', 'Gate']) {
    await bot(page, n)
    await expect(page.getByRole('heading', { name: n, level: 1 })).toBeVisible()
  }
  await bot(page, 'Verifier')
  await expect(page.locator('.log .tip')).toContainText('只差 0.23')
  await bot(page, 'Analyst')
  await page.locator('.composer textarea').fill('拐点是多少？')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.locator('.said').last()).toContainText('拐点 1.11')
  await page.getByRole('button', { name: '档案' }).click()
  await expect(page.getByRole('button', { name: 'soul.md' })).toBeVisible()
})

test('自己打的话一字不改；没录制就说明；标签可以改', async ({ page }) => {
  await page.goto('/?as=jia')
  const box = page.locator('.composer textarea')
  await box.fill('结论写得有力一点！')
  await page.getByRole('button', { name: '把结论强度改为弱' }).click()
  await expect(page.locator('.slot')).toContainText('弱')
  await page.keyboard.press('Tab')
  await box.press('Enter')
  await expect(page.locator('.mine')).toContainText('结论写得有力一点！')
  await expect(page.locator('.log').getByText('这句话没有录制过，没有写出正文')).toBeVisible()
  await expect(page.locator('.desk-p .paper')).toHaveCount(0)
})

test('换一份数据：缺字段会说明，字段齐全也不冒充算过', async ({ page }) => {
  await page.goto('/?as=yi')
  await stage(page, 3)
  await pick(page, /换一份数据/)
  const file = page.locator('.data input[type=file]')
  const csv = (head: string) => ({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(`${head}\n1,2015,3,0.5,22,0.4,0.05,9\n`) })
  await file.setInputFiles(csv('firm_id,year,patents,dig_index,size,lev,roa,age'))
  await expect(page.getByRole('alert')).toContainText('green_pat（绿色专利申请数）')
  await file.setInputFiles(csv('firm_id,year,green_pat,dig_index,size,lev,roa,age'))
  await expect(page.getByText('认出 8 个字段，1 行')).toBeVisible()
  await expect(page.getByText('算不了这份文件')).toBeVisible()
})

test('改锚点：跟总管提议，老师批准；改了以后大家照样往下走，旧结果标出来，能改回来', async ({ page }) => {
  // 地图上的锚点只能看，按钮带你去 Orchestrator 那里
  await page.goto('/?as=yi#/map')
  await page.locator('.pin', { hasText: '核心测度' }).click()
  await page.getByRole('button', { name: '去 Orchestrator 那里提议' }).click()
  const dlg = page.getByRole('dialog', { name: '提议改锚点' })
  await expect(dlg.getByLabel('改哪一个')).toHaveValue('measure')
  await dlg.getByRole('button', { name: '取消' }).click()
  await expect(dlg).toHaveCount(0)
  // 直接跟 Orchestrator 说也行，说的话就是理由
  await page.locator('.composer textarea').fill('主样本换成 2015–2022 年吧，前几年口径不一致')
  await page.keyboard.press('Enter')
  await expect(dlg.getByLabel('改为')).toHaveValue('2015–2022 制造业')
  await expect(dlg.getByLabel(/理由/)).toHaveValue('主样本换成 2015–2022 年吧，前几年口径不一致')
  await dlg.getByRole('button', { name: '发给张老师' }).click()
  await expect(page.locator('.mine').last()).toContainText('前几年口径不一致')
  await expect(page.locator('.composer textarea')).toHaveValue('')
  await as(page, '张老师')
  await page_(page, /消息/)
  await page.locator('.th', { hasText: '乙' }).first().click()
  await pick(page, /批准修改/)
  await expect(page.locator('.paused')).toContainText('2015–2022')
  // 甲照样写，检验照样补，张老师照样定稿
  await as(page, '甲')
  await bot(page, 'Orchestrator')
  await saySample(page)
  await expect(page.locator('.work', { hasText: '写好了第二稿' })).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.log .out').last()).toContainText('按旧锚点算的')
  await as(page, '张老师')
  await expect(page.locator('.ask .lack')).toContainText('按旧锚点算的')
  await pick(page, /定稿$/)
  await expect(page.locator('.final')).toContainText('按旧锚点算的')
  await page.getByRole('button', { name: '改回原来的锚点' }).click()
  await expect(page.locator('.paused')).toHaveCount(0)
  await expect(page.locator('.final')).not.toContainText('按旧锚点算的')
})

test('张老师自己改锚点：先看到哪几步要重算，确认后才生效', async ({ page }) => {
  await page.goto('/?as=pi')
  await stage(page, 3)
  await page.locator('.composer textarea').fill('主样本改成 2015–2022 年')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: '改锚点' })
  await expect(dlg.locator('.hit')).toContainText('这 4 步要重算')
  await expect(dlg.locator('.hit li')).toHaveText([/基准面板回归/, /稳健性检验/, /结果解读与成文/, /倒 U 型检验/])
  await dlg.getByRole('button', { name: '取消' }).click()
  await expect(page.locator('.paused')).toHaveCount(0)
  // 取消以后，刚才写的话还在，可以接着发
  await page.locator('.composer textarea').press('Enter')
  await dlg.getByRole('button', { name: '确认修改' }).click()
  await expect(page.locator('.paused')).toContainText('2015–2022')
})

test('张老师派的任务，同学让 Bot 开工后，地图上自动多一步，点开是老师的原话', async ({ page }) => {
  await page.goto('/?as=pi#/msg/yi')
  await page.getByLabel('作为任务派给乙').check()
  await page.getByLabel('写消息').fill('补一张描述统计表，周四要。')
  await page.keyboard.press('Enter')
  await as(page, '乙')
  await page.locator('.th', { hasText: '张老师' }).click()
  await pick(page, '让 Bot 开工')
  await page.getByRole('link', { name: '在地图上看这一步' }).last().click()
  await expect(page.locator('.insp h2')).toHaveText('补一张描述统计表')
  await expect(page.locator('.insp .quote')).toContainText('“补一张描述统计表，周四要。”')
  await expect(page.locator('a.node', { hasText: '补一张描述统计表' })).toContainText('排队中')
})

test('想法默认只有自己看得到：别人翻遍每一页都没有；点了“告诉大家”才都知道', async ({ page, context }) => {
  const SECRET = '会不会是政府补贴在起作用'
  await page.goto('/?as=jia')
  await page.locator('.composer textarea').fill(`我有个不成熟的想法：${SECRET}`)
  await page.keyboard.press('Enter')
  await expect(page.locator('.said').last()).toContainText('只有你看得到')
  // 只说“我的想法是”，听不准，先问清楚是私人想法还是写作要求，不直接发给大家
  await page.locator('.composer textarea').fill(`我的想法是，先看${SECRET.slice(4)}`)
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '是想法，只给自己看' }).click()
  await expect(page.locator('.toast')).toContainText('记成想法了')
  await page.goto('/?as=jia#/library/bot/write')
  await page.getByRole('button', { name: 'memory.md' }).click()
  await page.getByLabel('加一条记忆').fill('张老师不喜欢长句')
  await page.keyboard.press('Enter')
  await expect(page.locator('.memo', { hasText: '不喜欢长句' })).toBeVisible()
  const other = await context.newPage()
  for (const r of ['pi', 'yi'])
    for (const to of ['bot/main', 'bot/write', 'bot/write/ideas', 'bot/write/files', 'bot/main/team', `bot/${r === 'pi' ? 'gate' : 'stat'}/ideas`, 'msg/jia', 'trace', 'trace/write', 'library/bot/write', 'map']) {
      await other.goto(`/?as=${r}#/${to}`)
      await other.reload()
      await other.locator('.stage > *:visible').first().waitFor()
      const mem = other.getByRole('button', { name: 'memory.md' })
      if (await mem.count()) await mem.click()
      const all = await other.locator('body').innerText()
      expect(all, `${r} ${to}`).not.toContain(SECRET)
      expect(all, `${r} ${to}`).not.toContain('不喜欢长句')
    }
  await page.goto('/?as=jia#/bot/write/ideas')
  const mine = page.locator('.idea-c.secret', { hasNotText: '我的想法是' })
  await mine.getByRole('button', { name: '告诉大家' }).click()
  await expect(mine).toContainText('发出去就收不回来')
  await mine.getByRole('button', { name: '确定告诉大家' }).click()
  await expect(mine).toHaveCount(0)
  // 另一个窗口不用刷新，张老师的消息里就有；说试试看，地图上变成正式的一步
  await other.goto('/?as=pi#/msg/jia')
  await other.reload()
  const b = other.locator('.bub.idea', { hasText: SECRET })
  await expect(b).toBeVisible()
  await b.getByRole('button', { name: '我来补充' }).click()
  await other.getByLabel('补充什么').fill('可以先看补贴公示数据')
  await other.keyboard.press('Enter')
  await b.getByRole('button', { name: '试试看' }).click()
  await page_(other, '研究地图')
  await other.locator('a.node', { hasText: SECRET.slice(0, 6) }).click()
  await expect(other.locator('.insp')).toContainText('甲的原话')
  await expect(other.locator('.insp')).toContainText('可以先看补贴公示数据')
  await expect(page.locator('.idea-c', { hasText: SECRET })).toContainText('张老师说试试看')
})

test('张老师的开关：新想法给谁看。之前写的不翻出来，同学写之前就看得到现在谁能看', async ({ page, context }) => {
  await page.goto('/?as=jia#/bot/write/ideas')
  await page.getByLabel('说一个想法').fill('旧的，只给自己看')
  await page.keyboard.press('Enter')
  await expect(page.locator('.idea-c.secret')).toContainText('只有你看得到')
  const pi = await context.newPage()
  await pi.goto('/?as=pi#/bot/gate/ideas')
  await pi.getByRole('group', { name: '新写的想法给谁看' }).getByRole('button', { name: '本人和张老师' }).click()
  // 甲这边不用刷新，提示就变了，也收到通知
  await expect(page.locator('.lock-n')).toContainText('你和张老师看得到')
  await page.getByLabel('说一个想法').fill('新的，张老师能看')
  await page.keyboard.press('Enter')
  await expect(pi.locator('.idea-c', { hasText: '新的，张老师能看' })).toContainText('只有甲和你看得到')
  await expect(pi.locator('body')).not.toContainText('旧的，只给自己看')
  await page_(page, /消息/)
  await page.locator('.th', { hasText: '张老师' }).click()
  await expect(page.locator('.bub').last()).toContainText('之前写的不变')
  // 在聊天里说想法，发出去之前也写明谁看得到
  await bot(page, 'Orchestrator')
  await expect(page.getByRole('heading', { name: 'Orchestrator', level: 1 })).toBeVisible()
  await page.locator('.composer textarea').fill('我有个想法：再看看补贴')
  await expect(page.locator('.composer')).toContainText('张老师也看得到')
})

test('子任务展开与引导：点开看组长怎么交代、子 Agent 怎么交活，主人能随时停下并插话', async ({ page }) => {
  await page.goto('/?as=yi#/bot/stat')
  const live = page.locator('.work.live').first()
  await live.locator('.live-tog').click()
  const hands = live.getByRole('list', { name: '谁在干什么' })
  await expect(hands.locator('.hand')).toHaveCount(5)
  // 已交活的子 Agent：能看组长交代与验收
  const doneRow = hands.locator('.hand', { hasText: '换变量' })
  await doneRow.locator('.hand-h').click()
  await expect(doneRow.locator('.hand-x')).toContainText('这样算做好')
  await expect(doneRow.locator('.hand-x')).toContainText('符合要求，收下')
  // 正在做的子 Agent：主人能停下、插话并接着做
  const runRow = hands.locator('.hand', { hasText: '换样本' })
  await runRow.locator('.hand-h').click()
  await runRow.getByRole('button', { name: '停下' }).click()
  await expect(runRow.locator('.hand-x')).toContainText('停下了，等你说')
  await runRow.getByLabel('跟换样本说一句').fill('样本改成 2015–2022 年')
  await page.keyboard.press('Enter')
  await expect(runRow.locator('.hand-x')).toContainText('收到，照做。提醒一句：和主样本')
  await runRow.getByLabel('跟换样本说一句').fill('只去掉头尾两年！')
  await page.keyboard.press('Enter')
  await expect(runRow.locator('.hand-x')).toContainText('只去掉头尾两年！')
  // 别人也看得到插话记录
  await as(page, '甲')
  const jiaLive = page.locator('.work.live').first()
  await jiaLive.locator('.live-tog').click()
  const jiaRunRow = jiaLive.locator('.hand', { hasText: '换样本' })
  await jiaRunRow.locator('.hand-h').click()
  await expect(jiaRunRow.locator('.hand-x')).toContainText('只去掉头尾两年！')
  // 侧栏对话列表可展开/收起
  const side = page.getByRole('navigation', { name: 'Bot' })
  await side.getByRole('button', { name: '展开Writer的对话' }).click()
  await expect(side.getByRole('list', { name: /跟Writer\s*的对话/ })).toBeVisible()
  await side.getByRole('button', { name: '收起Writer的对话' }).click()
  await expect(side.getByRole('list', { name: /跟Writer\s*的对话/ })).toHaveCount(0)
})

test('自己的 Bot 是私人聊天：在那里说的写作要求不会发给大家；拿去总管那里才算', async ({ page }) => {
  await page.goto('/?as=jia#/bot/write')
  const box = page.locator('.composer textarea')
  await box.fill('倒 U 型关系我其实没什么把握，先别让张老师知道')
  await expect(page.locator('.composer')).toContainText('只有你看得到')
  await page.keyboard.press('Enter')
  await as(page, '张老师')
  await bot(page, 'Orchestrator')
  expect(await page.locator('body').innerText()).not.toContain('没什么把握')
  await page_(page, '过程追溯')
  expect(await page.locator('body').innerText()).not.toContain('没什么把握')
  await as(page, '甲')
  await bot(page, 'Writer')
  await box.fill('结论写得鲜明一点')
  await page.getByRole('button', { name: '拿去 Orchestrator 那里说' }).click()
  await expect(page.getByRole('heading', { name: 'Orchestrator', level: 1 })).toBeVisible()
  await expect(box).toHaveValue('结论写得鲜明一点')
  await expect(page.locator('.composer')).toContainText('大家都看得到')
  // 没写完的记忆草稿，换人以后不会留在别人的框里
  await page.goto('/?as=jia#/library/bot/main')
  await page.getByRole('button', { name: 'memory.md' }).click()
  await page.getByLabel('加一条记忆').fill('张老师总是拖着不看')
  await as(page, '张老师')
  await page.getByRole('button', { name: 'memory.md' }).click()
  await expect(page.getByLabel('加一条记忆')).toHaveValue('')
})

test.describe('打开动态效果', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } })
  test('调度过程看得到：边做边显示，能停下引导，能跳过，能重放', async ({ page }) => {
    await page.goto('/?as=jia')
    await saySample(page)
    const live = page.locator('.live-j')
    await expect(live).toBeVisible()
    // 初稿一出来，Analyst 自己接着补，没人点
    await expect(page.locator('.work', { hasText: '写好了初稿' })).toBeVisible({ timeout: 15_000 })
    const row = (n: string) => page.getByRole('navigation', { name: 'Bot' }).locator('.bot-l', { has: page.getByRole('link', { name: new RegExp(`^${n}`) }) })
    await expect(row('Analyst')).toContainText('正在做：补倒 U 型检验', { timeout: 10_000 })
    await expect(row('Orchestrator')).toContainText('正在安排')
    // 在别的页面也知道它在干活
    await page_(page, '研究地图')
    await expect(page.locator('.live-bar')).toContainText(/(Analyst|Writer) 正在做/)
    await page.locator('.live-bar').getByRole('button').click()
    await page.getByRole('button', { name: '直接看结果' }).click()
    await expect(page.locator('.work', { hasText: '写好了第二稿' })).toBeVisible({ timeout: 5000 })
    // 过程追溯里可重放
    await page_(page, '过程追溯')
    const v1Run = page.locator('.run', { hasText: '写好了初稿' })
    await v1Run.getByRole('button', { name: /写好了初稿/ }).click()
    await v1Run.getByRole('button', { name: '重放调度过程' }).click()
    await expect(page.locator('.re .work.live')).toBeVisible()
    await expect(page.locator('.re .work.live')).toHaveCount(0, { timeout: 15_000 })
  })
})

test('研究地图只看不改：拖不动、没有编辑按钮，进度变了自己更新', async ({ page, context }) => {
  await page.goto('/?as=jia#/map')
  const lit = page.locator('.react-flow__node', { hasText: '基准面板回归' })
  await lit.click()
  await expect(page.locator('.insp .run')).toContainText('跑完了基准回归')
  for (const name of [/新增/, /改名/, /删除/]) await expect(page.getByRole('main').getByRole('button', { name })).toHaveCount(0)
  const gap = async () => { const a = (await lit.boundingBox())!, b = (await page.locator('.react-flow__node', { hasText: '稳健性检验' }).boundingBox())!; return [Math.round(b.x - a.x), Math.round(b.y - a.y)] }
  const before = await gap()
  const box = (await lit.boundingBox())!
  await page.mouse.move(box.x + 60, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 160, box.y + 10, { steps: 8 })
  await page.mouse.up()
  expect(await gap()).toEqual(before)
  await page.keyboard.press('Delete')
  await expect(lit).toBeVisible()
  // 甲在另一个窗口说了一句，检验自己补上，这边的地图不用刷新就多出一步
  await expect(page.locator('.react-flow__node-step')).toHaveCount(5)
  const yi = await context.newPage()
  await yi.goto('/?as=yi')
  await stage(yi, 2)
  await expect(page.locator('.react-flow__node-step')).toHaveCount(6)
  await expect(page.locator('.react-flow__node', { hasText: '倒 U 型检验' })).toContainText('已完成')
  // 键盘也能点开
  await page.locator('a.node', { hasText: '倒 U 型检验' }).press('Enter')
  await expect(page.locator('.insp h2')).toHaveText('倒 U 型检验')
})

test('另一窗口还没收到同步时，也不会覆盖已做的决定', async ({ page, context }) => {
  await page.goto('/?as=pi')
  await stage(page, 4)
  const late = await context.newPage()
  await late.addInitScript(() => addEventListener('storage', (e) => e.stopImmediatePropagation(), true))
  await late.goto('/?as=pi#/msg/yi')
  await pick(page, /用 B 版/)
  // 等这个窗口写完。两个窗口在同一毫秒里抢写，浏览器存储不保证先后，要靠后端
  await expect(page.locator('.did')).toContainText(['采用 B 版'])
  await late.getByLabel('写消息').fill('两版我都看过了')
  await late.keyboard.press('Enter')
  await expect(late.locator('.bub').last()).toContainText('两版我都看过了')
  await late.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: /^Orchestrator/ }).click()
  await expect(late.locator('.did')).toContainText(['采用 B 版'])
})

for (const [w, h] of [[1360, 860], [1024, 768], [820, 1100], [390, 844]])
  test(`宽 ${w}：每个页面都不横向溢出，老师能选版本`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await page.goto('/?as=jia')
    await stage(page, 4)
    for (const [r, to] of [['pi', 'bot/main'], ['jia', 'bot/write'], ['jia', 'bot/stat/files'], ['pi', 'msg/gate'], ['pi', 'bot/main/plan'], ['yi', 'msg'], ['yi', 'trace'], ['jia', 'library'], ['jia', 'library/bot/gate'], ['jia', 'library/mcp'], ['pi', 'bot/main/team'], ['jia', 'bot/write/ideas'], ['pi', 'msg/jia'], ['yi', 'bot/stat'], ['jia', 'map'], ['pi', 'me'], ['yi', 'me']]) {
      await page.goto(`/?as=${r}#/${to}`)
      await page.reload()
      await page.locator('.stage > *:visible').first().waitFor()
      const over = await page.evaluate(() => {
        const bad = [...document.querySelectorAll('main button, main h1, main h2, main p')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > innerWidth + 1 && !e.closest('.react-flow, .bb-l') })
        return { page: document.documentElement.scrollWidth - innerWidth, bad: bad.map((e) => e.textContent!.slice(0, 20)) }
      })
      expect(over, `${r} ${to}`).toEqual({ page: 0, bad: [] })
    }
    await page.goto('/?as=pi#/bot/main')
    await pick(page, /用 A 版/)
    await expect(page.locator('.did').last()).toContainText('采用 A 版')
  })

test('手机上：地图改成步骤列表，菜单按钮看得到未读', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?as=jia#/map')
  await expect(page.getByRole('button', { name: /打开菜单，\d+ 条未读/ })).toBeVisible()
  await page.locator('.step-list').getByRole('link', { name: /基准面板回归/ }).click()
  await expect(page.locator('.insp h2, .insp h1').first()).toContainText('基准面板回归')
})

test('弹出的窗口按 Esc 能关，焦点回到原来的按钮', async ({ page }) => {
  await page.goto('/?as=yi#/bot/stat')
  await stage(page, 3)
  const open = page.getByRole('button', { name: '看完整的表' }).last()
  await open.click()
  await expect(page.getByRole('dialog', { name: '完整的表' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '完整的表' })).toHaveCount(0)
  await expect(open).toBeFocused()
  await bot(page, 'Orchestrator')
  await page.locator('.desk-p .num').first().click()
  await expect(page.locator('.pop')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.pop')).toHaveCount(0)
})

test('右上角账号：下拉框里切换身份，键盘也能用；开着的时候数字键不会误批准', async ({ page }) => {
  await page.goto('/?as=pi')
  await stage(page, 4)
  const btn = account(page)
  await expect(btn).toHaveAccessibleName('账号：张老师')
  await expect(page.getByRole('menu')).toHaveCount(0)
  // 点外面、按 Esc 都能关；Esc 以后焦点回到按钮
  await btn.click()
  await expect(page.getByRole('menuitemradio', { name: /^张老师/ })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('heading', { level: 1 }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await btn.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: /账号和成员/ })).toBeFocused()
  // 这时按 1，不能把后面那张卡片点了
  await page.waitForTimeout(500)
  await page.keyboard.press('1')
  await expect(page.getByRole('button', { name: /用 A 版/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(btn).toBeFocused()
  // 键盘选到乙
  await page.keyboard.press('ArrowDown')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(btn).toHaveAccessibleName('账号：乙')
  await expect(page).toHaveURL(/as=yi/)
  await expect(page).toHaveTitle('乙 · ScienceFlow')
})

test('退出以后先选你是谁；后退也回不到上一个人', async ({ page }) => {
  await page.goto('/?as=jia#/bot/write/ideas')
  await page.goto('/?as=jia#/msg/pi')
  await account(page).click()
  await page.getByRole('menuitem', { name: '退出' }).click()
  await expect(page.getByRole('heading', { name: '加入课题组' })).toBeFocused()
  await expect(page.locator('.app')).toHaveCount(0)
  await page.goBack()
  await expect(page.getByRole('heading', { name: '加入课题组' })).toBeVisible()
  expect(new URL(page.url()).search + new URL(page.url()).hash).toBe('')
  await page.reload()
  await page.getByRole('button', { name: '先在这台电脑上试用' }).click()
  await expect(page.getByRole('heading', { name: '你是谁？' })).toBeVisible()
  await page.getByRole('button', { name: /^乙/ }).click()
  await expect(account(page)).toHaveAccessibleName('账号：乙')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Orchestrator')
  // 换人以后按后退，页面可以退，人不能变回去
  await page.getByRole('navigation', { name: '页面' }).getByRole('link', { name: '研究地图' }).click()
  await as(page, '张老师')
  await page.goBack()
  await expect(page).toHaveURL(/as=pi/)
  await expect(account(page)).toHaveAccessibleName('账号：张老师')
  // 地址写错，也是先选
  await page.goto('/?as=nobody#/map')
  await expect(page.getByRole('heading', { name: '加入课题组' })).toBeVisible()
  await page.getByRole('button', { name: '先在这台电脑上试用' }).click()
  await page.getByRole('button', { name: /^张老师/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('研究地图')
})

test('账号和成员：保存姓名后旧登录快照不覆盖新姓名', async ({ page }) => {
  const person = { id: '000123', name: '000123', can: [] }
  const profile = { name: '', display: '成员 ABCDE' }
  await page.route('**/api/team?*', route => route.fulfill({ json: { on: true, group: 'alpha', person, online: true } }))
  await page.route('**/api/team/profile?*', route => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON()).toEqual({ name: '林清禾' })
      profile.display = profile.name = '林清禾'
    }
    return route.fulfill({ json: profile })
  })
  await page.route('**/api/team/members?*', route => route.fulfill({ json: {
    members: [{ name: '成员 ABCDE', role: 'member', me: true }],
  } }))
  await page.goto('/#/me')
  await expect(account(page)).toHaveAccessibleName('账号：成员 ABCDE')
  await page.getByText('填写姓名').click()
  await page.getByLabel('姓名（同组可见）').fill(' 林清禾 ')
  await page.locator('section[aria-labelledby="me-h"]').getByRole('button', { name: '保存', exact: true }).click()
  await expect(account(page)).toHaveAccessibleName('账号：林清禾')
  await page.reload()
  await expect(account(page)).toHaveAccessibleName('账号：林清禾')
  await expect(page.locator('section[aria-labelledby="me-h"]')).toContainText('学号 000123')
  await expect(page.locator('section[aria-labelledby="all-h"]')).toContainText('林清禾你')
  await page.getByText('编辑姓名').click()
  await page.getByLabel('姓名（同组可见）').fill('临时姓名')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(account(page)).toHaveAccessibleName('账号：林清禾')
})

test('账号和成员：按组加载，失败可重试，空组和退出不显示旧名单', async ({ page }) => {
  let group = 'alpha'
  let state = 'error'
  const person = { id: '00123456', name: '00123456', can: [] }
  const members = [
    { name: '导师A', role: 'mentor', owner: 'pi' },
    { name: '同学A', role: 'member', owner: 'jia' },
    { name: '同学B', role: 'member', owner: 'yi' },
    { name: '成员 ABCDE', role: 'member', me: true },
    { name: '成员 EDCBA', role: 'member' },
  ]
  await page.route('**/api/team?*', route => route.fulfill({ json: { on: !!group, group, person, online: true } }))
  await page.route('**/api/team/logout?*', route => {
    group = ''
    return route.fulfill({ json: { on: false } })
  })
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/team/members?*', async route => {
    const query = new URL(route.request().url()).searchParams
    expect(query.get('group')).toBe(group)
    expect(query.get('as')).toBe(person.id)
    if (state === 'late') await wait
    await route.fulfill({ json: state === 'error' ? { error: '无权限' } : { members: state === 'empty' ? [] : members } })
  })
  const panel = page.locator('section[aria-labelledby="all-h"]')
  await page.goto('/#/me')
  await expect(panel).toContainText('无法加载')
  await expect(panel).not.toContainText('张老师')
  state = 'ok'
  await panel.getByText('重试').click()
  await expect(panel.locator('.acct-row')).toHaveCount(5)
  await expect(panel).toContainText('成员 ABCDE你')
  await expect(panel).not.toContainText(person.id)
  await expect(panel).toContainText('Writer')
  group = 'beta'
  state = 'empty'
  await page.reload()
  await expect(panel).toContainText('暂无启用')
  state = 'late'
  await page.reload()
  await expect(panel).toContainText('正在加载')
  await page.locator('section[aria-labelledby="team-h"]').getByText('退出').click()
  await expect(page.locator('.signin')).toBeVisible()
  release()
  await expect(page.locator('body')).not.toContainText('成员 ABCDE')
})

test('账号和成员：能复制自己的链接；只有张老师能复制别人的', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/?as=jia')
  await account(page).click()
  await page.getByRole('menuitem', { name: /账号和成员/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('账号和成员')
  await expect(page.getByLabel('我的链接', { exact: true }).last()).toHaveValue(/\/\?as=jia$/)
  await page.getByRole('button', { name: '复制', exact: true }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/\?as=jia$/)
  await expect(page.getByRole('button', { name: /的链接$/ })).toHaveCount(0)
  await as(page, '张老师')
  await page.getByRole('button', { name: '复制乙的链接' }).click()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  const yi = await context.newPage()
  await yi.goto(link)
  await expect(account(yi)).toHaveAccessibleName('账号：乙')
})

test('标题下面不放解释小字；谁看得到仍写在输入框旁边', async ({ page }) => {
  for (const [r, to] of [['jia', 'bot/main'], ['jia', 'bot/stat'], ['pi', 'msg/gate'], ['yi', 'trace'], ['jia', 'library'], ['jia', 'library/mcp'], ['yi', 'map'], ['pi', 'me']]) {
    await page.goto(`/?as=${r}#/${to}`)
    await page.reload()
    await page.locator('.stage > *:visible').first().waitFor()
    const name = (await page.getByRole('heading', { level: 1 }).textContent())!
    // 顶栏里除了标题，只有菜单、头像、新对话和账号
    expect(await page.locator('.topbar > *:not(.menu):not(.av):not(.steps):not(.acct):not(.new-t)').allTextContents(), to).toEqual([name])
  }
  await page.goto('/?as=jia#/bot/write/ideas')
  await page.reload()
  await expect(page.locator('.ideas > .lock-n')).toHaveText('只有你看得到')
})

test('填 key：存了只剩最后四位，浏览器里一点不留', async ({ page }) => {
  const KEY = 'sk-test-only-not-a-real-key-WXYZ'
  let saved = ''
  await page.route('**/api/key?as=pi', async (r) => {
    const m = r.request().method()
    if (m === 'PUT') {
      const { key } = r.request().postDataJSON()
      if (key.includes('bad')) return r.fulfill({ status: 200, json: { error: 'OpenAI 说这个 key 不对，或者已经停用' } })
      saved = key
    }
    if (m === 'DELETE') saved = ''
    await r.fulfill({ json: saved ? { set: true, tail: saved.slice(-4), at: '2026-12-15T08:00:00Z', env: false, checked: true } : { set: false, env: false } })
  })
  await page.goto('/?as=pi#/me')
  await expect(page.getByText('还没填')).toBeVisible()
  const box = page.locator('section[aria-labelledby="key-h"] input[type="password"]')
  await expect(box).toHaveAttribute('type', 'password')
  await box.fill('sk-bad-key-aaaaaaaaaaaa')
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('alert')).toContainText('不对')
  await box.fill(KEY)
  await page.keyboard.press('Enter')
  await expect(page.locator('section[aria-labelledby="key-h"] .key-now')).toContainText('最后四位 WXYZ')
  expect(saved).toBe(KEY)
  await expect(box).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.documentElement.outerHTML + location.href)).not.toContain('not-a-real-key')
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '删掉' }).click()
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '不删' }).click()
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '换一个' }).click()
  await expect(box).toBeFocused()
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '取消' }).click()
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '删掉' }).click()
  await page.locator('section[aria-labelledby="key-h"]').getByRole('button', { name: '确定删掉' }).click()
  await expect(page.getByText('还没填')).toBeVisible()
  expect(saved).toBe('')
})

test('后端没开时，填 key 的地方照实说；别处和离线时一样', async ({ page }) => {
  await page.goto('/?as=pi#/me')
  await expect(page.getByText('后端没开，现在填不了')).toBeVisible()
  await expect(page.locator('section[aria-labelledby="key-h"] input[type="password"]')).toHaveCount(0)
  await expect(page.locator('.brand')).toContainText('演示版')
  await page_(page, '流程配方')
  await expect(page.getByRole('button', { name: '自己做的' })).toHaveCount(0)
})

/** 假的本机后端，照 backend/agents/page.py 的接口：按人过滤，一条一条推事件 */
async function backend(ctx: BrowserContext, agent = 'codex') {
  const log: Record<string, unknown>[] = []
  const asked: { path: string; as: string; body: Record<string, never> }[] = []
  const open: { who: string; out: ServerResponse }[] = []
  const lib = { skills: [{ name: '拐点写成小表', when: '要把拐点和区间放进表里时用', by: 'jia', bot: 'write', at: '2026-12-16T08:00:00Z', run: 'r1', version: '2', only: 'jia', on: true }], mcps: [], plugins: [], asks: [{ id: 'a1', what: 'mcp', line: '接上 zotero：查文献。会在这台电脑上跑 npx zotero-mcp', by: 'jia', at: '2026-12-16T08:00:00Z', may: true }] }
  const push = (kind: string, data = {}, sub: number | null = null, run = 'r1', to = '') => {
    const e = { seq: log.length + 1, run, kind, at: new Date().toISOString(), sub, data, to }
    log.push(e)
    for (const x of open) if (!to || to === x.who) x.out.write(`id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`)
  }
  const server = createServer(async (q, out) => {
    const url = new URL(q.url!, 'http://x')
    const who = url.searchParams.get('as')!
    const path = url.pathname.slice(5)
    let text = ''
    for await (const c of q) text += c
    if (path === 'events') {
      out.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const e of log) if (Number(e.seq) > Number(url.searchParams.get('after')) && (!e.to || e.to === who)) out.write(`data: ${JSON.stringify(e)}\n\n`)
      out.write(': 连上了\n\n')
      return void open.push({ who, out })
    }
    const body = text ? JSON.parse(text) : {}
    if (text) asked.push({ path, as: who, body })
    if (path === 'library/allow') lib.asks = []
    if (path === 'library/switch') lib.skills[0].on = body.on
    const got = {
      hello: { agent },
      say: { run: 'r1', ahead: 0 },
      chat: { run: 'r3', ahead: 0 },
      steer: { warn: '' },
      bots: { bots: [], presets: {} },
      'research/tables': { tables: {} },
    }[path] ?? { ...lib, skills: lib.skills.filter((s) => !s.only || s.only === who), asks: who === 'jia' ? lib.asks : [] }
    out.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(got))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  await ctx.route('**/api/**', (r) => r.continue({ url: r.request().url().replace(':5188', `:${(server.address() as AddressInfo).port}`) }))
  return { push, asked, drop: () => { for (const x of open.splice(0)) x.out.end() }, close: () => { for (const x of open) x.out.end(); server.close() } }
}

test('后端开着但没登录：照样能走完演示，写完第二稿以后还能叫停子 Agent、插话，标着是录好的；接上以后不装作还在跑', async ({ page, context }) => {
  const be = await backend(context, 'login')
  await page.goto('/?as=jia#/bot/main')
  await saySample(page)
  await expect(page.locator('.log')).toContainText('把第二稿送给了张老师', { timeout: 30000 })
  await as(page, '乙')
  await bot(page, 'Analyst')
  const live = page.locator('.work.live').first()
  await expect(live).toContainText('录好的')
  await live.locator('.live-tog').click()
  const row = live.locator('.hand', { hasText: '换样本' })
  await row.locator('.hand-h').click()
  await row.getByRole('button', { name: '停下' }).click()
  await expect(row.locator('.hand-x')).toContainText('停下了，等你说')
  await row.getByLabel('跟换样本说一句').fill('只去掉头尾两年！')
  await page.keyboard.press('Enter')
  await expect(row.locator('.hand-x')).toContainText('收到，接着做')
  be.close()
  await context.unroute('**/api/**')
  const on = await backend(context)
  await page.reload()
  await expect(page.locator('.log')).toContainText('示例记录：稳健性检验')
  await expect(page.locator('.work.live')).toHaveCount(0)
  on.close()
})

test('接上 Codex：自己打的字真的派活，边做边显示，能打断、插话；断了照实说', async ({ page, context }) => {
  const b = await backend(context)
  await page.goto('/?as=jia')
  await expect(page.locator('.brand')).toContainText('已接 Codex')
  // 真实后端在线时，Analyst 里不应再残留离线演示的假转圈稳健性卡片
  await page.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: /^Analyst/ }).click()
  await expect(page.locator('.work.live')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: /^Orchestrator/ }).click()
  b.push('start', { bot: 'main', by: 'pi', who: 'pi', line: '理一理进度' }, null, 'r0')
  b.push('end', { ok: true, line: '早先的进度理好了' }, null, 'r0')
  await expect(page.locator('.work', { hasText: '早先的进度理好了' })).toBeVisible()
  const box = page.locator('.composer textarea')
  await box.fill('补一段机制分析，再查查有没有漏掉的文献')
  await expect(page.locator('.composer')).toContainText('大家都看得到')
  await page.keyboard.press('Enter')
  await expect(page.locator('.mine')).toContainText('补一段机制分析')
  await expect(box).toHaveValue('')
  expect(b.asked[0]).toMatchObject({ path: 'say', as: 'jia', body: { bot: 'main', text: '补一段机制分析，再查查有没有漏掉的文献' } })

  b.push('start', { bot: 'main', by: 'jia', who: 'jia', line: '补一段机制分析' })
  const live = page.locator('.work.live')
  await expect(live).toBeVisible()
  // 思考流和逐条工具行直接平铺可见，工具行可单独展开和收起
  b.push('thought', { text: '**先梳理思路**\n检查记忆与文献笔记' })
  await expect(live.locator('.cx-thought')).toContainText('先梳理思路')
  b.push('use', { id: 9, tool: 'read_memory', mcp: 'memory', args: {} })
  b.push('step', { id: 9, tool: 'read_memory', mcp: 'memory', ok: true, ms: 3, line: '读到 4 条锚点', source: '课题记忆' })
  const toolBtn = live.locator('.cx-step-h', { hasText: '读记忆' })
  await expect(toolBtn).toBeVisible()
  await toolBtn.click()
  await expect(live.locator('.cx-detail')).toContainText('读到 4 条锚点')
  await toolBtn.click()
  b.push('plan', { why: '两件事互不影响，一起派。', jobs: [] })
  b.push('spawn', { name: '查文献', do: '找融资约束的文献', done: '写明出处', times: 1 }, 1)
  b.push('spawn', { name: '写机制', do: '写两句', done: '不编数字', times: 1 }, 2)
  b.push('use', { id: 1, tool: 'search_notes', mcp: 'notes', args: { words: '融资约束' } }, 1)
  b.push('step', { id: 1, tool: 'search_notes', mcp: 'notes', args: {}, ok: true, line: '找到 2 篇', source: '文献笔记' }, 1)
  // 点开实时简写查看子任务并插话/停下
  await live.locator('.live-tog').click()
  await expect(live.locator('.hands .hand')).toHaveCount(3)
  const sub1 = live.locator('.hand', { hasText: '查文献' })
  await sub1.locator('.hand-h').click()
  await expect(sub1.locator('.hand-x')).toContainText('查笔记：融资约束，找到 2 篇')
  const sub2 = live.locator('.hand', { hasText: '写机制' })
  await sub2.locator('.hand-h').click()
  await sub2.getByRole('button', { name: '停下' }).click()
  await expect.poll(() => b.asked.at(-1)).toMatchObject({ path: 'steer', body: { run: 'r1', n: 2, how: 'stop' } })
  b.push('stop', { who: 'jia' }, 2)
  await expect(sub2).toHaveClass(/stop/)
  await live.getByLabel('插一句').fill('只写融资约束这一条')
  await page.keyboard.press('Enter')
  await expect.poll(() => b.asked.at(-1)).toMatchObject({ body: { run: 'r1', n: 0, how: 'say', words: '只写融资约束这一条' } })
  b.push('say', { who: 'jia', words: '只写融资约束这一条', warn: '和核心假说不是一回事' })
  await expect(live.locator('.lv-n')).toContainText('和核心假说不是一回事')
  await box.fill('现在写到哪了')
  await expect(page.getByRole('button', { name: '发送' }).last()).toBeEnabled()
  await box.fill('')
  // 交回正文
  b.push('handin', { text: '两篇都支持' }, 1)
  b.push('failed', { why: '收尾时还没交，停了' }, 2)
  b.push('end', { ok: true, line: '写好了一段，机制那件没交', segs: ['融资约束缓解以后，企业更愿意做绿色创新。'], missing: ['写机制'], waiting: '', warn: '' })
  await expect(live).toHaveCount(0)
  // 按先后排：别人早先派的在上面
  await expect(page.locator('.log')).toContainText(/早先的进度理好了.*补一段机制分析，再查.*写好了一段，机制那件没交/s)
  // 别的页面也有这一趟；Orchestrator 那一行写的是刚做完的结果
  await expect(page.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: /^Orchestrator/ })).toContainText('写好了一段，机制那件没交')
  await page_(page, '过程追溯')
  await expect(page.locator('.run', { hasText: '写好了一段，机制那件没交' })).toBeVisible()
  // 断了照实说，通了自己接上
  b.push('start', { bot: 'main', by: 'jia', who: 'jia', line: '再查一遍' }, null, 'r2')
  b.drop()
  await expect(page.locator('.brand')).toContainText('断开了')
  await expect(page.locator('.run', { hasText: '断开了，没等到结果：再查一遍' })).toBeVisible()
  await expect(page.locator('.brand')).toContainText('已接 Codex', { timeout: 8000 })
  b.close()
})

test('接上 Codex：想法、“记住”留在本机；跟自己 Bot 的话走私下那条路，派出去的活别人看不到', async ({ page, context }) => {
  const b = await backend(context)
  await page.goto('/?as=jia')
  await expect(page.locator('.brand')).toContainText('已接 Codex')
  // 真实后端在线时，Analyst 里不应再残留离线演示的假转圈稳健性卡片
  await page.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: /^Analyst/ }).click()
  await expect(page.locator('.work.live')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Bot' }).getByRole('link', { name: /^Orchestrator/ }).click()
  const box = page.locator('.composer textarea')
  for (const t of ['我有个想法：会不会是政府补贴在起作用', '记住：周会改到周五']) { await box.fill(t); await page.keyboard.press('Enter'); await expect(box).toHaveValue('') }
  // 像想法又听不准的，先问，不直接派出去
  await box.fill('按我的想法写，先讲补贴')
  await page.keyboard.press('Enter')
  await expect(page.locator('.unsure')).toContainText('先记成你自己的想法')
  // 示例那句永远放录制
  await saySample(page)
  await expect(page.locator('.desk-p .paper').first()).toContainText('呈现显著的倒 U 型关系')
  await box.fill(JIA_SAMPLE)
  await page.keyboard.press('Enter')
  await expect(page.locator('.work', { hasText: '记下了原话' })).toHaveCount(2)
  expect(b.asked).toEqual([])
  await bot(page, 'Writer')
  await expect(page.locator('.composer')).toContainText('只有你看得到')
  await box.fill('帮我把补贴的文献找一找')
  await page.keyboard.press('Enter')
  await expect.poll(() => b.asked.map((x) => x.path)).toEqual(['chat'])
  b.push('start', { bot: 'write', by: 'jia', who: 'jia', line: '找补贴的文献', chat: 'write' }, null, 'r3', 'jia')
  await expect(page.locator('.work.live')).toBeVisible()
  // 做完的结果留在派它的那句话下面，后来说的排在后面
  b.push('end', { ok: true, line: '找到 3 篇补贴的文献' }, null, 'r3', 'jia')
  await expect(page.locator('.work', { hasText: '找到 3 篇补贴的文献' })).toBeVisible()
  await box.fill('再帮我看看别的')
  await page.keyboard.press('Enter')
  await expect(page.locator('.mine')).toHaveCount(2)
  await expect(page.locator('.log')).toContainText(/帮我把补贴的文献找一找.*找到 3 篇补贴的文献.*再帮我看看别的/s)
  // Orchestrator 那里是大家共同的故事线，不出现
  await bot(page, 'Orchestrator')
  await expect(page.locator('.log')).not.toContainText('补贴的文献')
  // 换成别人：后端不推，界面也清空
  await as(page, '张老师')
  for (const n of ['Orchestrator', 'Writer']) { await bot(page, n); await expect(page.locator('.log')).not.toContainText('补贴') }
  await page_(page, '过程追溯')
  await expect(page.locator('.page')).not.toContainText('补贴')
  b.close()
})

test('自己做的：技能、MCP、插件列在一起，能开关；要跑别人的程序先点一下', async ({ page, context }) => {
  const b = await backend(context)
  await page.goto('/?as=jia#/library')
  await page.getByRole('button', { name: '自己做的' }).click()
  const card = page.locator('.sk', { hasText: '拐点写成小表' })
  await expect(card).toContainText('Writer 替你做的')
  await expect(card).toContainText('第 2 版')
  await expect(card).toContainText('只有你看得到')
  await card.getByRole('switch').click()
  await expect(card.getByRole('switch')).not.toBeChecked()
  expect(b.asked.at(-1)).toMatchObject({ path: 'library/switch', body: { what: 'skill', name: '拐点写成小表', only: 'jia', on: false } })
  await page.locator('.ok-card', { hasText: 'npx zotero-mcp' }).getByRole('button', { name: '可以' }).click()
  await expect(page.locator('.ok-card')).toHaveCount(0)
  await expect.poll(() => b.asked.at(-1)).toMatchObject({ path: 'library/allow', body: { id: 'a1', yes: true } })
  // 别人自己的技能，看不到
  await as(page, '乙')
  await page_(page, '流程配方')
  await page.getByRole('button', { name: '自己做的' }).click()
  await expect(page.locator('.page')).not.toContainText('拐点写成小表')
  b.close()
})
