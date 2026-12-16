# ScienceFlow v3 界面参考稿

依据 `docs/ScienceFlow_UI功能设计说明_v3定稿_供UI设计师.md` 和 `docs/ScienceFlow_V1工程规格与1226倒排计划_v3定稿.md` 绘制，给 UI 设计师和团队讨论用。UI 文档里“布局和视觉由设计师决定”的约定仍然有效，这里只是一种参考做法。

画面里的课题、人名、系数和时间都是演示用的示例数据，不是真实运行结果。

| 截图 | 对应功能域 | 视角 |
| --- | --- | --- |
| `screens/01-research-map.png` | 功能域 1、2：研究地图，原话与 Bot 挑选规范，红线提示 | 甲 |
| `screens/02-node-u-test.png` | 功能域 2：上传数据后直接运行，三线表与拐点图 | 乙 |
| `screens/03-trace-compare.png` | 功能域 3：过程追溯树，A/B 两版对比 | 乙 |
| `screens/04-inbox-member.png` | 功能域 4：待我处理，交接卡草稿 | 甲 |
| `screens/05-mentor-decision.png` | 功能域 4：导师的本周变化和冲突裁决 | 张老师 |
| `screens/06-skill-library.png` | 功能域 5：三层技能与流程库（只读） | 乙 |

视觉方向：浅色、系统字体（SF / 苹方）、毛玻璃侧栏、大留白、蓝色只用于强调。工具界面用无衬线字体，三线表和论文段落用衬线字体，让“研究产物”和“操作界面”一眼分开。

## 以原型为准

这 6 张静态稿只作历史参考，不再更新。前端后来整体改成了以 Bot 为中心的聊天界面，不再是这六个页面，一律以 [`frontend/`](../../../frontend/README.md) 为准。内容上的已知差异：

- 成员原话：03、05 截短或改动了原话，原型一律逐字显示整句。
- 表 3：静态稿的拐点区间 0.94–1.29 和 t = 3.27 与系数、标准误不相容，原型改为由同一组估计值推导，得到 0.97–1.29、t = 2.30、p = 0.011。
- 「默认保守学术语气」让位后的状态：静态稿写“不挂”，原型按工程规格写“建议”。
- 代录别人说的话：静态稿里有，前端已经去掉，不再做。
- 交接完成的时点：静态稿在乙算完时就显示完成，原型要等甲重跑、红线通过后才闭环。
- 运行标识：静态稿写“实时运行”，前端在“演示控制”里写明是离线版、示例数据。

## 重新生成截图

每个 `.html` 都是固定 1440×900 的静态页面，共用 `sf.css`。在 macOS 上用 Chrome 无头模式截图：

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
  --window-size=1440,900 --force-device-scale-factor=2 \
  --screenshot=screens/01-research-map.png "file://$PWD/01-research-map.html"
```
