import { test } from '@playwright/test'

const DIR = '../docs/ui-prototype-v4/screens'
// [文件名, 演示进度, 角色, 地址, 再点哪个按钮]
const SHOTS: [string, number, string, string, string?][] = [
  ['01-chat', 3, 'jia', 'bot/main'],
  ['02-mentor-choose', 4, 'pi', 'bot/main'],
  ['03-messages', 3, 'yi', 'msg/jia'],
  ['04-trace', 4, 'yi', 'trace/stat'],
  ['05-recipes-by-category', 4, 'jia', 'library'],
  ['06-recipes-by-bot', 4, 'jia', 'library/bot/write'],
  ['07-map', 4, 'jia', 'map/interpret'],
  ['08-memory', 7, 'jia', 'library/bot/write', 'memory.md'],
  ['09-permissions', 4, 'yi', 'library/bot/stat', 'permissions.md'],
  ['10-plan', 3, 'yi', 'bot/main/plan'],
  ['11-mcp', 4, 'jia', 'library/mcp'],
  ['12-team', 4, 'yi', 'bot/main/team'],
  ['13-ideas', 3, 'jia', 'bot/write/ideas'],
  ['14-sub-chat', 3, 'yi', 'bot/stat/sub-r-robust-3'],
  ['15-account-menu', 3, 'jia', 'bot/main', '账号：甲'],
  ['16-account', 3, 'pi', 'me'],
]
for (const [name, stage, role, to, file] of SHOTS)
  test(name, async ({ page }) => {
    await page.goto('/?as=jia')
    await page.locator('.demo summary').click()
    await page.getByLabel('跳到哪一步').selectOption(String(stage))
    await page.goto(`/?as=${role}#/${to}`)
    await page.reload()
    if (file) await page.getByRole('button', { name: file }).click()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${DIR}/${name}.png` })
  })
