import { test } from '@playwright/test'

const DIR = '../docs/ui-prototype-v3/screens'
// [文件名, 演示进度, 角色, 地址]
const SHOTS: [string, number, string, string][] = [
  ['01-research-map', 1, 'jia', 'map/interpret'],
  ['02-node-u-test', 4, 'yi', 'node/utest'],
  ['03-trace-compare', 6, 'yi', 'trace/interpret'],
  ['04-inbox-member', 2, 'jia', 'inbox'],
  ['05-mentor-decision', 6, 'pi', 'inbox'],
  ['06-skill-library', 6, 'yi', 'library'],
]
for (const [name, stage, role, to] of SHOTS)
  test(name, async ({ page }) => {
    await page.goto('/')
    await page.getByLabel(/演示进度/).selectOption(String(stage))
    await page.goto(`/?as=${role}#/${to}`)
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${DIR}/${name}.png` })
  })
