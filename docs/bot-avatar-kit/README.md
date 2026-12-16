# Bot 头像套件：云朵小幽灵

一个角色，7 种状态。静态图由 Antigravity（agy）在 2026 年 12 月 15 日画，1024×1024；动图用这些图在 Google Flow（Omni 1.2 Flash）生成，每条 4 秒，首尾相接，可以一直循环。

| 名字 | 状态 | 界面上什么时候用 |
| --- | --- | --- |
| `default` | 待机 | 平时 |
| `coding` | 干活 | Bot 正在做一趟活 |
| `loading` | 思考 | 总管正在安排 |
| `confused` | 疑惑 | 总管在等你回答 |
| `alert` | 告警 | 检查没过，或锚点改了先停下 |
| `happy` | 开心 | 这一段定稿了 |
| `sleeping` | 睡觉 | 这个 Bot 还没有活 |

- 每种状态两个文件：`.jpg` 是原图，`.mp4` 是动图。
- 界面用的是裁小的版本，在 `frontend/src/assets/avatars/`。换图后运行 `./build.sh` 重新生成，名字不变就不用改代码。
- 系统开了“减少动态效果”时，界面自动改用静态图。
- 什么时候用哪张，规则在 `frontend/src/domain/mood.ts`。
