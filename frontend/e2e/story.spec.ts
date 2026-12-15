import { expect, test, type Page } from '@playwright/test'

const role = (p: Page, name: string) => p.getByRole('group', { name: '切换角色' }).getByRole('button', { name }).click()
const nav = (p: Page, name: string) => p.getByRole('navigation').getByRole('link', { name }).click()

/** 每个用例都检查：没有报错，也没有请求离开本机 */
test.beforeEach(async ({ page }) => {
  const bad: string[] = []
  page.on('pageerror', (e) => bad.push(`pageerror ${e.message}`))
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(`console ${m.text()}`))
  page.on('request', (r) => !/^(http:\/\/127\.0\.0\.1:5188\/|data:|blob:)/.test(r.url()) && bad.push(`external ${r.url()}`))
  ;(page as Page & { bad?: string[] }).bad = bad
})
test.afterEach(async ({ page }) => expect((page as Page & { bad?: string[] }).bad).toEqual([]))

test('主故事线：只靠点击，从原话走到定稿', async ({ page }) => {
  const main = page.getByRole('main')
  await page.goto('/?as=jia')
  await main.getByRole('button', { name: '填入演示原话' }).click()
  await expect(main.getByRole('button', { name: /去掉标签 结论强度/ })).toBeVisible()
  await main.getByRole('button', { name: '按这句话写初稿' }).click()
  await expect(main.getByText('结论还缺一份检验')).toBeVisible()
  await expect(main.getByText('2/3 通过')).toBeVisible()
  await main.getByRole('button', { name: '请乙补跑 U 型检验' }).click()
  await main.getByRole('button', { name: '发送给乙' }).click()

  await role(page, '乙')
  await nav(page, '待我处理')
  await main.getByRole('button', { name: '接手，去运行' }).click()
  await main.getByRole('button', { name: '用示例数据' }).click()
  await main.getByRole('button', { name: '运行', exact: true }).click()
  await expect(page.getByRole('heading', { name: /表 3/ })).toBeVisible()
  await expect(main.getByText('检验已完成，待回传')).toBeVisible()
  await main.getByRole('button', { name: '回传给甲', exact: true }).click()
  await expect(main.getByText('已回传，等甲重跑后闭环')).toBeVisible()

  await role(page, '甲')
  await nav(page, '研究地图')
  await main.getByRole('button', { name: '重跑结果解读', exact: true }).click()
  await expect(main.getByText('3/3 通过', { exact: true })).toBeVisible()

  await role(page, '乙')
  await nav(page, '过程追溯')
  await main.getByRole('button', { name: '改判规范' }).click()
  await main.getByRole('button', { name: '填入演示理由' }).click()
  await main.getByRole('button', { name: '改判，并发给张老师' }).click()
  await expect(main.getByText('两版只差一处')).toBeVisible()

  await role(page, '张老师')
  await nav(page, '导师裁决')
  await main.getByRole('button', { name: '填入演示批注' }).click()
  await main.getByRole('button', { name: '采用 A 版并保存批注' }).click()

  await role(page, '甲')
  await nav(page, '待我处理')
  await main.getByRole('button', { name: /张老师采用 A 版/ }).click()
  await main.getByRole('button', { name: '按批注重写，送张老师定稿' }).click()
  await expect(page.locator('.insp .paper')).toContainText('95% 置信区间为')

  await role(page, '张老师')
  await nav(page, '导师裁决')
  await main.getByRole('button', { name: '定稿', exact: true }).click()
  await expect(page.getByText('故事线已走完')).toBeVisible()
})

test('角色写进地址，越权按钮点不了', async ({ page }) => {
  await page.goto('/?as=pi#/map/interpret')
  await expect(page.getByText('张老师（你）')).toBeVisible()
  await expect(page.getByRole('button', { name: '填入演示原话' })).toHaveCount(0)
  await page.getByLabel(/演示进度/).selectOption('3')
  await role(page, '甲')
  await expect(page).toHaveURL(/as=jia/)
  await page.goto('/?as=jia#/node/utest')
  await expect(page.getByText('这一步由乙添加和运行。')).toBeVisible()
})

test('锚点只能提议；导师批准后下游标为可能过期', async ({ page }) => {
  await page.goto('/?as=yi')
  await page.locator('.pin', { hasText: '主样本' }).click()
  await page.getByRole('button', { name: '发给张老师' }).click()
  await expect(page.locator('.anchors')).toContainText('2011–2022 制造业')
  await role(page, '张老师')
  await nav(page, '导师裁决')
  await expect(page.locator('.mini .quote')).toHaveCount(2)
  await page.getByRole('button', { name: '批准，并提醒下游' }).click()
  await expect(page.locator('.anchors')).toContainText('2015–2022 制造业')
  await nav(page, '研究地图')
  await expect(page.locator('.react-flow__node', { hasText: '基准面板回归' })).toContainText('可能过期')
  await expect(page.getByText('后续步骤先暂停')).toBeVisible()
  await page.getByRole('button', { name: '改回原锚点' }).click()
  await expect(page.getByText('后续步骤先暂停')).toHaveCount(0)
})

test('没录制的原话如实说明，不编正文', async ({ page }) => {
  await page.goto('/?as=jia')
  await page.getByLabel('说说这一段想怎么写').fill('写得更有文采一点')
  await page.getByRole('button', { name: '按这句话写初稿' }).click()
  await expect(page.getByText('这句话没有录制过')).toBeVisible()
  await expect(page.locator('.insp .paper')).toHaveCount(0)
})

test('地图可以拖动、新增、连线、删除', async ({ page }) => {
  await page.goto('/?as=jia')
  await page.getByRole('button', { name: '新增步骤' }).click()
  await page.getByLabel('步骤名称').fill('异质性分析')
  await page.getByRole('button', { name: '新增', exact: true }).click()
  const added = page.locator('.react-flow__node', { hasText: '异质性分析' })
  await expect(added).toBeVisible()
  const before = (await added.boundingBox())!
  await page.mouse.move(before.x + 60, before.y + 50)
  await page.mouse.down()
  await page.mouse.move(before.x + 30, before.y + 20, { steps: 8 })
  await page.mouse.up()
  expect((await added.boundingBox())!.y).toBeLessThan(before.y - 10)

  const edges = page.locator('.react-flow__edge')
  const n = await edges.count()
  const from = page.locator('.react-flow__node', { hasText: '稳健性检验' }).locator('.react-flow__handle-right')
  const to = added.locator('.react-flow__handle-left')
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + 4, a.y + 4)
  await page.mouse.down()
  await page.mouse.move(b.x + 4, b.y + 4, { steps: 12 })
  await page.mouse.up()
  await expect(edges).toHaveCount(n + 1)

  await added.click()
  await page.getByRole('button', { name: '删除步骤' }).click()
  await expect(added).toHaveCount(0)
})

test('点开正文数字能看到来源；刷新和另开窗口状态一致', async ({ page, context }) => {
  await page.goto('/?as=yi#/trace/interpret')
  await page.getByLabel(/演示进度/).selectOption('6')
  await page.locator('.ver.A .num').first().click()
  await expect(page.getByRole('dialog', { name: '数字来源' })).toContainText('表 3')
  await page.reload()
  await expect(page.getByText('两版只差一处')).toBeVisible()
  const other = await context.newPage()
  await other.goto('/?as=pi#/inbox')
  await other.getByRole('button', { name: '采用 A 版', exact: true }).click()
  await expect(page.locator('.ver.A')).toContainText('已采用')
})

test('另一窗口还没收到同步时，也不会覆盖已做的裁决', async ({ page, context }) => {
  await page.goto('/?as=pi#/inbox')
  await page.getByLabel(/演示进度/).selectOption('6')
  const late = await context.newPage()
  // 让这个窗口收不到同步事件，停在旧画面
  await late.addInitScript(() => addEventListener('storage', (e) => e.stopImmediatePropagation(), true))
  await late.goto('/?as=pi#/inbox')
  await page.getByText('B 版，结论稳妥').click()
  await page.getByRole('button', { name: '采用 B 版', exact: true }).click()
  await expect(late.getByRole('button', { name: '采用 A 版', exact: true })).toBeVisible()
  await late.getByRole('button', { name: '维持原锚点' }).click()
  await expect(late.locator('.decided')).toContainText('采用 B 版')
  await expect(page.locator('.decided')).toContainText('维持原锚点')
  await expect(page.locator('.decided')).toContainText('采用 B 版')
})

test('拖入 CSV：缺字段会说明，字段齐全会识别，但不冒充算过', async ({ page }) => {
  await page.goto('/?as=yi#/node/utest')
  await page.getByLabel(/演示进度/).selectOption('3')
  await page.getByRole('button', { name: /添加「非线性/ }).click()
  const file = page.locator('input[type=file]')
  const csv = (head: string) => ({ name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(`${head}\n1,2015,3,0.5,22,0.4,0.05,9\n`) })
  await file.setInputFiles(csv('firm_id,year,patents,dig_index,size,lev,roa,age'))
  await expect(page.getByRole('alert')).toContainText('缺少字段：green_pat')
  await file.setInputFiles(csv('firm_id,year,green_pat,dig_index,size,lev,roa,age'))
  await expect(page.getByText('1 行，8 个字段')).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: '运行', exact: true }).click()
  await expect(page.getByText('这份数据没有录制结果')).toBeVisible()
  await expect(page.getByRole('heading', { name: /表 3/ })).toHaveCount(0)
})

test('代录导师的话，导师确认后才出现在那一步', async ({ page }) => {
  await page.goto('/?as=jia')
  await page.getByRole('button', { name: '代录一句话' }).click()
  await page.getByLabel('原话', { exact: true }).fill('机制先别写进结论。')
  await page.getByRole('button', { name: '请张老师确认' }).click()
  await expect(page.locator('.insp')).not.toContainText('机制先别写进结论')
  await role(page, '张老师')
  await nav(page, '导师裁决')
  await page.getByRole('button', { name: '是我说的' }).click()
  await nav(page, '研究地图')
  await expect(page.locator('.insp')).toContainText('机制先别写进结论。')
})

test('识别错的强弱标签可以点着改', async ({ page }) => {
  await page.goto('/?as=jia')
  await page.getByRole('button', { name: '填入演示原话' }).click()
  await page.getByRole('button', { name: '把结论强度改为弱' }).click()
  await page.getByRole('button', { name: '按这句话写初稿' }).click()
  await expect(page.locator('.said .slots').last()).toContainText('结论强度：弱')
  await expect(page.getByText('这句话没有录制过')).toBeVisible()
})

for (const [w, h] of [[1440, 900], [1024, 768], [820, 1100], [390, 844]])
  test(`宽 ${w}：每个界面都不横向溢出，主要按钮够得着`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await page.goto('/')
    if (w <= 1180) await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByLabel(/演示进度/).selectOption('6')
    for (const [as, to] of [['jia', 'map/interpret'], ['yi', 'node/utest'], ['yi', 'trace/interpret'], ['yi', 'trace/utest'], ['jia', 'inbox'], ['pi', 'inbox'], ['yi', 'library']]) {
      await page.goto(`/?as=${as}#/${to}`)
      await page.reload()
      const over = await page.evaluate(() => {
        const edge = innerWidth + 1
        const bad = [...document.querySelectorAll('main button, main h1, main h2, main h3, main p')].filter((e) => {
          const r = e.getBoundingClientRect()
          return r.width > 0 && r.right > edge && !e.closest('.react-flow, .result, .seg')
        })
        return { page: document.documentElement.scrollWidth - innerWidth, bad: bad.map((e) => e.textContent!.slice(0, 20)) }
      })
      expect(over, `${as} ${to}`).toEqual({ page: 0, bad: [] })
    }
    await page.goto('/?as=pi#/inbox')
    await page.getByRole('button', { name: '采用 A 版', exact: true }).click()
    await expect(page.getByText('结果解读用哪一版？')).toBeVisible()
  })
