# ScienceFlow 架构与交接

给接手后端的队员。先看这份，知道整体怎么搭、要接哪些东西；每个功能的细节和验收标准在[后端功能需求](ScienceFlow_后端功能需求_给队员.md)。

## 1. 现在有什么，缺什么

| 部分 | 现状 |
| --- | --- |
| 前端 | 做完了，能从头点到尾。对话和数字都是录好的示例 |
| 后端 | 没合进来。[PR #11](https://github.com/wwyw4842-dot/scienceflow/pull/11) 有一版能跑的，但接的是旧前端，要改，见第 6 节 |
| MCP | 界面上有 7 个，都只是名字，没有接真的 |
| 技能 | 界面上有 30 个，只有名字和说明。PR #11 里写好了 8 条写作规范 |
| 模型 | 没接。正文是录好的 |

**最终效果**：三个人各开一个窗口，甲说一句要求，Bot 自己分工、查资料、算数、写稿、检查，缺什么就请人批准，最后张老师定稿。每个数字都查得到是怎么算出来的。断网也能用录好的内容走完。

## 2. 整体怎么搭

```mermaid
flowchart LR
  P[三个人] --> UI[前端页面]
  UI -->|动作| ACT[store.tsx 的 act / play]
  ACT --> ST[(课题状态 AppState)]
  ST -->|推导| V[聊天、消息、过程追溯、研究地图、记忆、计划]
  V --> UI
  ACT -.要接.-> API[后端接口]
  API -.-> DB[(数据库)]
  API -.-> BOT[五个 Bot 的调度]
  BOT -.-> SK[技能：怎么做]
  BOT -.-> MCP[7 个 MCP：用什么工具和数据]
  BOT -.-> LLM[模型，断网时用录制]
```

实线已经有，虚线要队员做。

记住一条：**课题状态只有一份，别的都从它推导。** 聊天、消息、追溯、地图、记忆不各存各的，所以不会互相矛盾。后端返回同样结构的 `AppState`，界面基本不用改。

技能和 MCP 的区别：技能是“怎么做”，比如报告系数时要同时写标准误；MCP 是做的时候“用什么”，比如去哪张表取这个数。

## 3. 研究地图是什么

**它是一块显示屏，告诉三个人“整个课题走到哪了”。** 不是画图工具，也不是任务板。

以前能手动加步骤、拖动、连线，结果是同学花精力摆地图，摆出来的还不一定是真的进度。现在谁都不用维护它，它跟着真实进度自己变。

**图上有什么**

| 部分 | 意思 |
| --- | --- |
| 探索区（上） | 文献和还没定的想法。不查红线，也不用证据 |
| 锚点（中间一条） | 张老师确认的四件事：研究问题、核心假说、核心测度、主样本。全组照这个做 |
| 校验区（下） | 正式的步骤。数字和论断都要有证据 |
| 每一步 | 谁负责、哪个 Bot 干活、现在什么状态。点开看 Bot 做过什么 |
| 连线 | 哪一步用到了哪一步 |

**步骤什么时候自己冒出来**

| 发生了什么 | 地图怎么变 |
| --- | --- |
| 初稿说了倒 U 型，但没有检验 | 出现一个虚线框“还没有这一步” |
| 乙批准运行检验 | 虚线框变成正式的“倒 U 型检验” |
| 同学点了“让 Bot 开工” | 校验区多一步。老师刚派、还没人动手的不上图 |
| 有人把想法告诉大家 | 探索区多一张想法卡，写明谁提的 |
| 张老师对想法点“试试看” | 那张卡移到校验区，变成正式的一步，名字留着 |
| 张老师不改锚点，但同意另开支线 | 校验区多一条支线 |
| 锚点改了 | 用到它的步骤标成“可能过期”，等负责人核对 |

**在地图上不能做什么**：不能加、改名、删、拖、连线，也不能派任务。要改锚点去总管那里说；老师给方向发消息。这样才有原话、有批准、有记录。

**代码在哪**：步骤和连线存在 `AppState` 的 `nodes`、`edges`；状态由 `frontend/src/domain/state.ts` 的 `nodeStatus` 算；画面在 `frontend/src/screens/MapScreen.tsx`，右侧详情在 `StepPanel.tsx`。不能改回去的几条和原因写在 [MAP_INTENT.md](../frontend/src/screens/MAP_INTENT.md)，改地图之前先读。

**后端要做的**：只在上面那些事发生时增改 `nodes` 和 `edges`，不要提供“加步骤”“移动步骤”这类接口。

## 4. 别的部分在哪

| 想找什么 | 去哪里 |
| --- | --- |
| 全部数据的结构 | `frontend/src/domain/types.ts` 的 `AppState` |
| 谁在什么时候能做什么 | `frontend/src/domain/state.ts` 的 `Action` 和 `reduce` |
| 五个 Bot、30 个技能、三条流程配方 | `frontend/src/domain/bots.ts` |
| 7 个 MCP 和工具 | `frontend/src/domain/mcp.ts` |
| Bot 的性格和干活规则 | `frontend/src/bots/*/soul.md`、`workflow.md` |
| 头像什么时候换表情 | `frontend/src/domain/mood.ts` |
| 账号：谁是谁、链接、什么事要先问谁 | `frontend/src/domain/account.ts` |

其余的见 [frontend/README.md](../frontend/README.md) 的“代码在哪”。

## 5. 要实现的外部接口

一共四样：前后端接口、7 个 MCP、30 个技能、模型。

### 5.1 前后端接口

PR #11 已经有雏形，沿用路径，补上“认人”和“按人过滤”。

| 接口 | 做什么 | 要补什么 |
| --- | --- | --- |
| `GET /api/state` | 取课题状态 | 按人过滤：别人的私人内容不能返回 |
| `POST /api/action` | 做一个动作，带请求编号和版本号 | 新增和去掉的动作见第 6 节 |
| `GET /api/events` | 实时推送 | 现在推整份状态；要按人过滤，并加上调度过程的事件（需求第 22 条），断线能补齐 |
| `GET /api/history` | 查以前的版本 | 按人过滤 |
| `POST /api/inspect` | 识别上传的 CSV | 可以直接用 |
| `GET /api/me` | 我是谁 | **新做**，需求第 23 条 |
| `POST /api/link` | 给自己换一条链接；张老师能给甲、乙换 | **新做**，同上 |
| `POST /api/logout` | 退出 | **新做**，同上 |
| `GET` `PUT` `DELETE /api/key` | 全组的 API key：看状态、填、删 | 已经写好，等接上“认人”，需求第 24 条 |

- **认人**：现在靠地址里的 `?as=`，改一下就能冒充别人。改成每人一个带随机口令的链接，后端凭口令认人（需求第 21、23 条）。
- **报错**：版本旧了返回 409，动作不合时机返回 422，都带一句能直接显示给人看的原因。
- **前端怎么接**：只改 `frontend/src/store.tsx` 的 `act` 和 `play`。

### 5.2 七个 MCP

每个工具的名字不要改，前端、技能、过程追溯都用它。**名字不变，里面换成现成的 MCP 还是自己写的函数都行。**

| MCP | 工具 | 给它什么 → 还回什么 | 建议 |
| --- | --- | --- | --- |
| 课题记忆 | `read_memory` | 哪个 Bot、谁在看 → 在用的记忆和锚点，只给这个人能看的 | 自己写，存课题数据库 |
| | `remember` | 内容、来源、是谁说的 → 记下的那条，或“等批准” | |
| | `check_anchors` | 一句话 → 和哪个锚点对不上，或“都对得上” | |
| | `read_review` | 哪一稿 → 复核意见原话 | |
| | `read_note` | 哪一稿 → 张老师的批注原话 | |
| | `collect_evidence` | 两个版本 → 各自的原话、规范和数字来源 | |
| 规范库 | `search_skills` | 写哪一类内容、原话标签 → 挑中的规范、没用的规范和原因 | 自己写，读技能文件 |
| 文献笔记 | `search_notes` | 关键词 → 文献条目：作者、年份、标题、要点、出处 | **找现成的** |
| 统计计算 | `probe_fields` | CSV → 字段、行数、缺什么 | 用 PR #11 的 `backend/stats` |
| | `run_regression` | 数据、变量、固定效应、聚类 → 系数、标准误、样本量 | |
| | `sasabuchi_test` | 二次项回归的结果 → 支持或不支持倒 U 型、p 值 | |
| | `fieller_interval` | 同上 → 拐点和 95% 区间 | |
| | `recompute` | 同样的设定 → 另一套算法的结果 | |
| | `compare_results` | 两份结果 → 一致或不一致、差在哪 | |
| 结果表 | `read_table` | 哪张表、哪个数 → 数值和计算编号 | 自己写，存课题数据库 |
| | `trace_numbers` | 一段正文 → 每个数字来自哪张表，或“查不到” | |
| | `save_table` | 统计结果 → 表的编号 | |
| 正文检查 | `check_claims` | 正文、已有的检验 → 哪句强论断没有检验 | 自己写，用代码判断，不交给模型 |
| | `check_units` | 正文、变量说明 → 哪里把没取对数的读成了百分比 | |
| | `check_words` | 正文、原话 → 哪里偏离了原话 | |
| | `check_ready` | 正文 → 三条红线各自过没过 | |
| 消息 | `draft_handoff` | 缺什么、谁能补 → 交接单草稿 | 站内的自己写；要发到外面再找现成的 |
| | `send_message` | 发给谁、内容、批准记录 → 已发出。没有批准记录就拒绝 | |
| | `ask_person` | 问谁、要做什么、影响、能不能撤回 → 一张批准卡片 | |

每次调用都要记进过程追溯：哪个 Bot、哪个工具、查了什么、得到什么、来自哪里、用了多久。

### 5.3 三十个技能

技能要做成文件，Bot 干活时真的去读它。格式沿用 PR #11 的 `backend/skills/*.yaml`，文件里的 `id` 和下面一致，就能和前端对上。

| 分类 | 技能 `id` | 现状 |
| --- | --- | --- |
| 检查 | `backlink` `claim` `unit` `adherence` | 规则在 PR #11 的代码里，要整理成技能说明 |
| 写作规范 | `conservative` `coefReport` `threeLine` `turningPoint` `logUnit` `litExpand` `fixedEffects` | PR #11 有文件 |
| 写作规范 | `variableTable` `robustOrder` | **要找或写** |
| 统计方法 | `probe` `twfe` `sasabuchi` `fieller` `recompute` `table` | 代码在 PR #11，**缺技能说明** |
| 协作 | `slots` `remember` `anchorGuard` `dispatch` `crew` `askBot` `handoff` `approve` `branch` `compare` `digest` | **要写**。规则在各 Bot 的 `soul.md` 里，照着整理 |

PR #11 里的 `clusterSE`（标准误口径）前端没有单独列，并进 `fixedEffects`，或者在 `bots.ts` 里加一个。

### 5.4 模型

凡是用到 Agent 的地方都走 Codex，框架已经搭好并跑通，怎么用见 [Agent 桥接方案](ScienceFlow_Agent桥接方案.md)。

现在正文来自录制，在 `frontend/src/replay/fakeAi.ts`。接模型时：

- **给它**：原话、挑中的规范、锚点、可用的数字和文献。别人的私人内容不能给。
- **它还回**：正文。数字不能自己写，只能写“用表 2 的系数”这样的引用，由代码填进去。
- 写完必须过正文检查，模型不能自己说“通过”。
- 超时、断网、没有密钥时，自动改用录制，并在界面上写明。
- 密钥只放本机环境变量，不进仓库。

## 6. PR #11 怎么接上来

**后端只留 Python 一套，就是 PR #11。** 统计要用 Python 的库算，Codex 的官方 SDK 也是 Python 的。12 月 16 日推到 `main` 的 PHP（Laravel）版已经移出，[代码还能在历史里看到](https://github.com/wwyw4842-dot/scienceflow/tree/d9c0e64)，要参考表结构可以去那里看。

PR #11 是照旧前端写的，前端这次整个重做了，直接合并会有一堆冲突。建议从最新的 `main` 另开分支，只搬后端。

**直接搬**：`backend/` 和它的测试 `tests/test_project.py`、`test_stats.py`、`test_workflow.py`。

**不要搬**：它对 `frontend/src/screens/`、`frontend/src/ui/`、`frontend/src/domain/state.ts` 的改动。有些页面已经删了。

**重新接**：`frontend/src/store.tsx`，照 PR #11 的 `frontend/api.ts` 在新的 `act` 和 `play` 上接一遍。

**动作要对齐**

| | 动作 |
| --- | --- |
| 要加 | `grant` `revoke` `memoAdd` `memoEdit` `memoDrop` `memoRestore` `memoAnswer` `ideaAdd` `ideaShare` `ideaDrop` `ideaKeep` `ideaReply` `ideaTry` `ideaView` `subStop` `subSay` `subGo` `message` `assign` `startTask` `finishTask` `chat` `see` |
| 要去掉 | `relay` `addNode` `renameNode` `removeNode` `moveNode` `addEdge` `removeEdge` |

**数字要整套换**：后端真算出来的数和前端示例不一样，正文、表、图、录制要一起换，不能混用。

## 7. 去找 MCP 和技能，怎么挑

要找现成的主要是两类：

| 找什么 | 可以搜 |
| --- | --- |
| 查文献的 MCP | `zotero mcp`、`openalex mcp`、`arxiv mcp`、`semantic scholar mcp` |
| 学术写作、实证论文、回归报告的技能 | `academic writing skill`、`econometrics skill`、`regression table skill` |

上面只是搜索方向，我没有逐个试过。装之前照这几条看：

1. **来源可靠**：看得到源码，有人维护，许可证允许用。
2. **先读一遍再装**：技能和 MCP 的文字会直接影响 Bot，里面可能夹带不该有的指令，比如让它去读密钥、连陌生网站。
3. **权限最小**：能只读就不给写。要联网的，写明连哪里。
4. **断网有退路**：连不上时用录好的笔记，演示不能卡住。
5. **不带走课题内容**：原话、没公开的想法、面板数据不能发出去。查文献只发关键词。
6. **固定版本**：记下版本号，别用“最新版”，免得演示前一天自己变了。

装好一个，就在这里登记一行：

| 名称 | 是 MCP 还是技能 | 接到哪个工具或技能 `id` | 来源和版本 | 许可证 | 能读什么、能写什么 | 谁试过、结果 |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## 8. 先后顺序

1. 把 PR #11 的后端搬到新分支，Python 测试全过。
2. 接上 `store.tsx`，从头点到张老师定稿，三个窗口同步。
3. 对齐动作，做“认人”和“按人过滤”。
4. 工具按 7 个 MCP 分好组，每次调用进过程追溯。
5. 技能补成文件，Bot 真的去读。
6. 调度过程实时推送，副聊天能打断和引导。
7. 找文献 MCP，接 `search_notes`。
8. 照 [Agent 桥接方案](ScienceFlow_Agent桥接方案.md)接 Codex，先接写作 Bot。

第 1 到 5 步做完就能演示；时间不够，从第 8 步往前砍。12 月 23 日晚上之后不再加功能。

## 9. 怎么算做完

- [ ] 三个窗口、三个人，从甲说第一句走到张老师定稿，中途不刷新。
- [ ] 表 3 的数字是真算出来的，正文、图、把关 Bot 说的都一样。
- [ ] 点任意一个数字，查得到来自哪张表、哪次计算。
- [ ] 过程追溯里每次调用都写明工具和 MCP，用到的技能都有对应的文件。
- [ ] 甲记的私人想法，用乙和张老师的身份查每个接口都找不到。
- [ ] 用甲的链接打开，改地址也变不成乙；退出后看不到任何课题内容。
- [ ] 断网再走一遍，结果一样。
- [ ] 中途重启后端，能接着做。
- [ ] `frontend/tests/` 的用例全过。它们就是验收清单。

## 10. 交接时要知道的

- 演示版的“别人看不到”只是界面上不显示，数据都在同一个浏览器里。真正的隐私要靠后端。
- 只在电脑版 Chrome 上测过。Safari、Firefox、真手机没测。
- 前端没有请别的模型或人做独立复审。
- Bot 头像由 Antigravity 画，动图由 Google Flow 生成，原图和说明在 [docs/bot-avatar-kit](bot-avatar-kit/README.md)。
