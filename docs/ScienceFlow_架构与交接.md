# ScienceFlow 架构与交接

给接手后端的队员。先看这份，知道整体怎么搭、要接哪些东西；每个功能的细节和验收标准在[后端功能需求](ScienceFlow_后端功能需求_给队员.md)。Bot 怎么放开干、什么时候才停下来问人，以那份文档开头的[总则](ScienceFlow_后端功能需求_给队员.md#总则)为准。

## 1. 现在有什么，缺什么

| 部分 | 现状 |
| --- | --- |
| 前端 | 做完了，能从头点到尾。演示线的对话和数字都是录好的示例 |
| 让 Bot 干活 | 能用了，`backend/agents/`，走 Codex。能写、能改、能在选的文件夹里跑 Python。只在本机用，见第 5.1 节 |
| 几台电脑一起用 | 能用了，`services/` 和 `backend/team/`，见[分布式架构](ScienceFlow_分布式架构.md)。**只差真的登录**，要求在 [services/auth/README.md](../services/auth/README.md) |
| 存课题的后端 | 没合进来。[PR #11](https://github.com/wwyw4842-dot/scienceflow/pull/11) 有一版能跑的，但接的是旧前端，要改，见第 6 节 |
| MCP | 界面上有 7 个，都只是名字，没有接真的 |
| 技能 | 界面上有 30 个，只有名字和说明。PR #11 里写好了 8 条写作规范 |
| 模型 | 走 Codex，要先登录或填 key。没有就放录制 |

**最终效果**：三个人各开一个窗口，甲说一句要求，Bot 自己分工、查资料、算数、写稿、检查，缺什么先自己补，补不了的写明，最后张老师定稿。每个数字都查得到是怎么算出来的。断网也能用录好的内容走完。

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
| 校验区（下） | 正式的步骤。没有证据的数字和论断会标出来 |
| 每一步 | 谁负责、哪个 Bot 干活、现在什么状态。点开看 Bot 做过什么 |
| 连线 | 哪一步用到了哪一步 |

**步骤什么时候自己冒出来**

| 发生了什么 | 地图怎么变 |
| --- | --- |
| 初稿说了倒 U 型，但没有检验 | 出现一个虚线框“正在补” |
| 统计 Bot 开始跑检验 | 虚线框变成正式的“倒 U 型检验” |
| 有活开工了：同学点“让 Bot 开工”，或 Bot 自己开工 | 校验区多一步。老师刚派、还没人动手的不上图，私下派的也不上图 |
| 有人把想法告诉大家 | 探索区多一张想法卡，写明谁提的 |
| 张老师对想法点“试试看” | 那张卡移到校验区，变成正式的一步，名字留着 |
| 张老师不改锚点，但同意另开支线 | 校验区多一条支线 |
| 锚点改了 | 用到它的步骤标上“按旧锚点算的”，照样能用 |

**在地图上不能做什么**：不能加、改名、删、拖、连线，也不能派任务。要改锚点去总管那里说；老师给方向发消息。这样才有原话、有记录。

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

一共四样：前后端接口、自带的 7 个 MCP、自带的 30 个技能、模型。

### 5.1 前后端接口

**一、让 Bot 干活的。** 在 `backend/agents/page.py`，运行 `python3 start.py`，页面和接口一起开在本机 8766 端口，`SF_PORT` 可以换。只想放录制，就写 `SF_AGENT=replay`。只认本机、同源的请求。报错都是 `{"error": 一句能直接给人看的原因}`。

| 接口 | 给它什么 → 还回什么 |
| --- | --- |
| `GET /api/hello` | → `{"agent": "codex"}` 能真跑；`"login"` 开着真跑但没登录；`"replay"` 只放录制，或 Codex 起不来。每次现查，登录、填 key 以后再问一次就变 |
| `POST /api/say?as=` | `{bot, text, thread?, draft?, part?, memory?}` → `{"run": 编号, "ahead": 前面还有几趟, "warn"?}`。大家看得到。总管用这个 |
| `POST /api/chat?as=` | 同上，还回的也一样。**只有本人看得到**：过程、稿子、交给别的 Bot 的都是。总管以外的 Bot 用这个 |
| `POST /api/thread/drop?as=` | `{bot, thread}` → `{}`。删对话：还在干的停掉，Codex 那边的会话删掉。过程记录留着，页面自己收起来。Codex 没连上返回 409，可以再试 |
| `GET /api/bots?as=` | → `{"bots": [{id, name, job, who, at, color, soul}]}`，只有自己建的，先建的在前。`color` 是 `#rrggbb` |
| `POST /api/bots?as=` | `{name, job, color?}` → `{"id": 新的编号, "bots": 最新名单}`。名字 1–20 字、`job` 1–200 字；重名、太长返回 422 |
| `POST /api/bots/set?as=` | `{id, name?, job?, soul?}` → 同上。`soul` 是整份说明书，第一行就是 `job`，改一个另一个跟着变 |
| `POST /api/bots/drop?as=` | `{id}` → 同上。收起来，不真删 |
| `POST /api/steer?as=` | `{run, n, how, words?}` → `{"warn": ""}`，有提醒才不是空的。`n` 是第几个子 Agent，0 是整趟。`how` 是 `stop` 打断、`go` 接着做、`say` 插话。Bot 的主人和派活的人能用 |
| `GET /api/events?as=&after=` | 实时推送（SSE），一条一个事件，按人过滤。断线后从 `after` 那一号补齐 |
| `GET /api/library?as=` | → 自己做的技能、接的 MCP、装的插件：名字、什么时候用、谁做的、哪天、开着没有；还有等人点头的条子 |
| `POST /api/library/switch?as=` | `{what, name, on, only?}`。开、关一个，`what` 是 `skill`、`mcp`、`plugin`，`only` 照名单里的原样带回来。全组的谁都能开关，别人自己的碰不到 |
| `POST /api/library/allow?as=` | `{id, yes}`。点那张条子，`yes` 是 `false` 就撤掉 |
| `GET` `PUT` `DELETE /api/key?as=` | 自己的 Agent 引擎（Codex / CodeBuddy）、一键安装、API key 和可选请求地址：看状态、填、切、删。每人一个，需求第 24 条 |
| `POST /api/login?as=` | 在这台电脑上打开 ChatGPT 的登录页。给自己的 Codex 登录 |
| `GET` `POST /api/folder?as=` | Bot 在哪几个文件夹里干活，每个对话各记各的，第一个是主的。`how` 是 `ask` 弹出选文件夹的窗口、`drop` 去掉一个；也能直接给 `paths` |
| `GET` `POST /api/files?as=` | 全组资料：看名单、放一个进去。谁都看得到，写着谁放的 |
| `POST /api/files/drop?as=` | `{id}`。从名单里去掉 |
| `GET /api/file/{id}?as=` | 取一个文件 |

- **`bot`**：固定的五个（`main` `write` `stat` `check` `gate`），或自己建的编号，比如 `b3f2a1`。别人建的、删掉的，返回 404。对自己建的 Bot 用 `say`，也只有本人看得到。
- **说一句就是一趟活。** 它自己判断：只是问一句，就只有“开始”和“结束”，回答在“结束”的 `line` 里；要干活，中间就有安排、派出、写稿。两种页面不用分。
- **`thread`**：哪个对话，字母、数字、连字符，最长 40。空着就是第一个对话。同一个对话记得前面说过什么，重启后也接得上；不同的对话互不知道，能同时干活。同一个对话里上一趟没做完又 `say`，就排在后面，`ahead` 不是 0；想马上说给正在干的那趟听，用 `steer` 插话。
- **`draft`**：现在的稿子，`[{n, text, part?}]`。`n` 从 1 开始排，不重复；`part` 是小节名，空着就是“草稿”。最多 40 段、每段 4000 字，超了截断，`warn` 里写明。**`part`**（和 `draft` 并列的那个）是人现在看着哪个小节。
- **`memory`**：可以不带。`say` 里只能放大家都能看的。

**事件**，每条都是 `{seq, run, kind, at, sub, data, to, thread}`。`sub` 是第几个子 Agent，`null` 是组长；`to` 写了谁就只有谁收得到；`thread` 是哪个对话，空着是第一个。没写在这里的字段不要用。

| `kind` | `data` | 什么时候 |
| --- | --- | --- |
| `start` | `bot` `by` `who` `line`，人直接说的还有 `words` 原话全文 | 开始 |
| `talk` | `text` | 组长边干边说的一句话，比如打算怎么干。第一句最先到，马上能显示 |
| `plan` | `why` `jobs` | 定下安排，能有多次 |
| `spawn` | `name` `do` `done` `times`，交给别的 Bot 的还有 `bot` `child` | 派出第 `sub` 个。同一个能派多次 |
| `use` `step` | `id` `tool` `mcp` `args`；`step` 还有 `ok` `ms` `line` `source`，可能有 `waiting` `warn` | 用工具：开始、用完 |
| `para` | `n` `how` `part` `segs`，可能有 `after` `warn` | **写了一段稿子**，见下面 |
| `run` `ran` | `run`：`title` `code` `skill`；`ran`：`ok` `out` `files` | 跑一段 Python：开始、跑完。出来的文件在 `files` 里 |
| `file` | 名字、大小、谁放的 | 全组资料多了一个、少了一个 |
| `handin` `failed` | `text` / `why`，交给别的 Bot 的还有 `child` | 子 Agent 交活、没做成 |
| `accept` | `ok` `why`，可能有 `warn` | 组长说收不收，可以没有 |
| `stop` `say` `go` | `who`；`say` 还有 `words`，可能有 `warn` | 人打断、插话、接着做 |
| `end` | `ok` `line` `paras` `missing` `waiting` `warn` | 结束。`paras` 是这趟连同下面的一共写了哪几段，`[{n, part}]`，没写稿就是空的 |
| `bots` | `what`（`add` `set` `drop`）、`id` | 自己建的 Bot 变了，重新取一次 `/api/bots`。聊天里叫它建的也会来这一条。`run` 是 `bots-谁`，不是一趟活 |

- 放录制时，每条的 `data.recorded` 是 `true`，界面要写明“录好的”。
- 总管交给别的 Bot 的，另开一趟，编号是 `r2/3.1`：`r2` 里第 3 个，第 1 次。斜杠前面一样的是一家。
- 总管把大家看得到的活交给你自己建的 Bot 时，`spawn` 里不写是哪个 Bot，别人只看到一个普通的子 Agent；那一趟 `r2/3.1` 只有你收得到。

**稿子只看 `para`**，不管它是哪一趟、哪个 Bot 写的，收到一条放一段：

| `how` | 怎么放 |
| --- | --- |
| `add` | 新的一段，编号 `n`。有 `after` 就放在第 `after` 段后面；没有就接在 `part` 这个小节的末尾 |
| `set` | 换掉第 `n` 段，别的一字不动 |
| `note` | 正文不变，没有 `segs`，把 `warn` 贴在第 `n` 段旁边 |

- `n` 是说这句话时 `draft` 里的编号；这一家新写的段从最大的编号往后排。**编号不会因为插了一段就变**，所以同一家里后面的 `set`、`note` 也能对上新写的段。下一次说话，页面重新从 1 排。
- `n` 找不到了（人刚删掉），就当新的一段接在末尾。
- `segs` 是文字和数字引用交替，比如 `["系数为", {"ref": "t2.b"}]`，一条就是一段，里面没有空行。`warn` 是这一段的提醒，比如“没有出处：3”，只提醒。

没连服务器时 `as` 写谁就是谁，只能自己在本机用；连上以后只认登录的那个人。电脑这头多五个接口：`/api/team`（连着没有）、`/api/team/login`、`/api/team/logout`、`/api/team/keys`（张老师发 key）、`/api/act`（记一个动作）。前端那头只在 `frontend/api.ts` 里联网。

**还缺的。** 现在 Bot 能聊、能派活、能写、能在选的文件夹里跑 Python、能做技能、能接 MCP。查文献、课题记忆这些工具还没接。怎么接见 [Agent 桥接方案](ScienceFlow_Agent桥接方案.md)第 8、9 节。

**二、存课题的。** 课题状态现在由每台电脑从服务器的队列里算出来，不另存一份，见[分布式架构](ScienceFlow_分布式架构.md)。下面是 PR #11 那条路，只有以后改成服务器存状态时才用得上。

| 接口 | 做什么 | 要补什么 |
| --- | --- | --- |
| `GET /api/state` | 取课题状态 | 按人过滤：别人的私人内容不能返回 |
| `POST /api/action` | 做一个动作，带请求编号和版本号 | 新增和去掉的动作见第 6 节 |
| `GET /api/events` | 实时推送 | 现在推整份状态，**和上面那个重名**。合的时候并成一条，按人过滤 |
| `GET /api/history` | 查以前的版本 | 按人过滤 |
| `POST /api/inspect` | 识别上传的 CSV | 可以直接用 |
| `GET /api/me` | 我是谁 | **新做**，需求第 23 条 |
| `POST /api/link` | 给自己换一条链接；张老师能给甲、乙换 | **新做**，同上 |
| `POST /api/logout` | 退出 | **新做**，同上 |

- **认人**：现在靠地址里的 `?as=`，改一下就能冒充别人。改成每人一个带随机口令的链接，后端凭口令认人（需求第 21、23 条）。
- **报错**：版本旧了返回 409，真做不了的返回 422，都带一句能直接显示给人看的原因。检查没过、还没轮到，不算错，照做，把提醒写在结果里。
- **前端怎么接**：改 `frontend/src/store.tsx` 的 `act` 和 `play`。

### 5.2 七个 MCP

每个工具的名字不要改，前端、技能、过程追溯都用它。**名字不变，里面换成现成的 MCP 还是自己写的函数都行。**

| MCP | 工具 | 给它什么 → 还回什么 | 建议 |
| --- | --- | --- | --- |
| 课题记忆 | `read_memory` | 哪个 Bot、谁在看 → 在用的记忆和锚点，只给这个人能看的 | 自己写，存课题数据库 |
| | `remember` | 内容、来源、是谁说的 → 记下的那条 | |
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
| 正文检查 | `check_claims` | 正文、已有的检验 → 哪句强论断没有检验 | 自己写，用代码判断，不交给模型。只提醒，不挡 |
| | `check_units` | 正文、变量说明 → 哪里把没取对数的读成了百分比 | |
| | `check_words` | 正文、原话 → 哪里偏离了原话 | |
| | `check_ready` | 正文 → 三条红线各自过没过 | |
| 消息 | `draft_handoff` | 缺什么、谁能补 → 交接单草稿 | 站内的自己写；要发到外面再找现成的 |
| | `send_message` | 发给谁、内容 → 已发出。发到课题组外面的先问人 | |
| | `ask_person` | 问谁、要做什么、影响、能不能撤回 → 一张批准卡片。只用在总则第 10 条那四种 | |

每次调用都要记进过程追溯：哪个 Bot、哪个工具、查了什么、得到什么、来自哪里、用了多久。

### 5.3 三十个技能

技能要做成文件，Bot 干活时真的去读它。格式沿用 PR #11 的 `backend/skills/*.yaml`，文件里的 `id` 和下面一致，就能和前端对上。Bot 自己做的技能不放这里，放工具箱，见第 7 节。

| 分类 | 技能 `id` | 现状 |
| --- | --- | --- |
| 检查 | `backlink` `claim` `unit` `adherence` | 规则在 PR #11 的代码里，要整理成技能说明 |
| 写作规范 | `conservative` `coefReport` `threeLine` `turningPoint` `logUnit` `litExpand` `fixedEffects` | PR #11 有文件 |
| 写作规范 | `variableTable` `robustOrder` | **要找或写** |
| 统计方法 | `probe` `twfe` `sasabuchi` `fieller` `recompute` `table` | 代码在 PR #11，**缺技能说明** |
| 协作 | `slots` `remember` `anchorGuard` `dispatch` `crew` `askBot` `handoff` `approve` `branch` `compare` `digest` | **要写**。规则在各 Bot 的 `soul.md` 里，照着整理 |

PR #11 里的 `clusterSE`（标准误口径）前端没有单独列，并进 `fixedEffects`，或者在 `bots.ts` 里加一个。

### 5.4 模型

凡是用到 Agent 的地方都走 Codex，框架已经搭好，怎么用见 [Agent 桥接方案](ScienceFlow_Agent桥接方案.md)。

现在正文来自录制，在 `frontend/src/replay/fakeAi.ts`。接模型时：

- **给它**：原话、挑中的规范、锚点、可用的数字和文献。别人的私人内容不能给。
- **它还回**：正文。数字写成“用表 2 的系数”这样的引用，由代码填进去。直接写了数字的照收，标“没有出处”。
- 写完都查一遍，由代码查。没过也交，写明哪几句。
- 一开始就连不上、没有密钥时，自动改用录制，并在界面上写明。
- 密钥只放本机，不进仓库。

## 6. PR #11 怎么接上来

**后端只留 Python 一套，就是 PR #11。** 统计要用 Python 的库算，Codex 的官方 SDK 也是 Python 的。12 月 16 日推到 `main` 的 PHP（Laravel）版已经移出，[代码还能在历史里看到](https://github.com/wwyw4842-dot/scienceflow/tree/d9c0e64)，要参考表结构可以去那里看。

PR #11 是照旧前端写的，前端这次整个重做了，直接合并会有一堆冲突。建议从最新的 `main` 另开分支，只搬后端。

**直接搬**：`backend/` 和它的测试 `tests/test_project.py`、`test_stats.py`、`test_workflow.py`。

**同时改两行**：`.github/workflows/pr-gate.yml` 装依赖那一行加上 `-r backend/requirements.txt`，不加检查一定红，任务名不要改；`.gitignore` 加 `dist-backend/`。搬完 `test_project`、`test_stats`、`test_workflow` 该有 30 项通过。在 Windows 上 `test_agents`、`test_keys` 可能会红，不用改它们，以 GitHub 的检查为准。

**不要搬**：它对 `frontend/src/screens/`、`frontend/src/ui/`、`frontend/src/domain/state.ts` 的改动。有些页面已经删了。

**重新接**：`frontend/src/store.tsx`，照 PR #11 的 `frontend/api.ts` 在新的 `act` 和 `play` 上接一遍。两边都有 `frontend/api.ts`，把它的函数并进来，别整个盖掉。

**动作和数据要对齐**

以 `frontend/src/domain/state.ts` 的 `Action` 和 `types.ts` 的 `AppState` 为准。前端这次放开以后，请人批准、等回传、等更新的动作都没有了，由总管自己接着做；走到哪一步从稿子推出来，不另存。

| | 动作 |
| --- | --- |
| 要加 | `auto`（总管自己接着做的一步） `looked`（乙看过了） `note`（张老师写批注） `keep`（把 Codex 交回的正文存成新的一稿） `heard`（私下聊天里 Bot 回的话） `memoAdd` `memoEdit` `memoDrop` `memoRestore` `ideaAdd` `ideaShare` `ideaDrop` `ideaKeep` `ideaReply` `ideaTry` `ideaView` `subStop` `subSay` `subGo` `message` `assign` `startTask` `finishTask` `chat` `see` |
| 要去掉 | `markHypothesis` `draftHandoff` `editHandoff` `sendHandoff` `addUTest` `runUTest` `declineRun` `returnHandoff` `rewrite` `approveDraft` `applyNote` `hold` `relay` `addNode` `renameNode` `removeNode` `moveNode` `addEdge` `removeEdge` |

**关卡要放开**

PR #11 有不少“没到这一步就不让点”。实际跑过：检验不支持倒 U 型时，甲更新完正文，后面复核、再更新、定稿、重跑全被拒，没路可走。照总则，下面这些都要放开，查出来的问题照样留在稿子上。`engine.py` 在 `backend/workflow/`，行号是 2026 年 12 月 16 日那一版的。

| 在哪 | 现在怎么拦 | 改成 |
| --- | --- | --- |
| `engine.py` 64–84、140–143 | 每个动作只能在规定阶段做 | 什么时候都能做。有稿子就能定稿；定稿后再说一句，另开一稿，旧的留着 |
| `engine.py` 144–148 | 锚点或数据变了，动作一律拒绝 | 照做，过程追溯里记一句“按旧锚点算的” |
| `engine.py` 501–505 | 红线没过，复核、选版、定稿都不行 | 删掉。289–290 行的 `blocked` 也不要了。520 行写死的“三条红线已通过。”改成列出没过的几条 |
| `engine.py` 436–440 | 只认录好的那一条改判 | 照存新稿。没录制的交给 Codex 写 |
| `engine.py` 447、494 | B 版、批注版红线没过，整步作废 | 照存新稿，附上检查结果 |
| `engine.py` 372–391、413–417 | 检验只能跑一次；甲要等乙回传才能更新正文，同一次结果只能更新一次 | 缺检验就自己跑，跑完自动写新的一稿，不等谁点。能重跑，每次另存一份 |
| `engine.py` 37–63、139；`backend/project.py` 23–31 | 只有乙能加检验、跑检验 | 甲、张老师、总管都能让它跑，记下是谁让跑的，跑完告诉乙 |
| `engine.py` 258；`backend/adapter.py` 10–11 | 两次算得不一样就报错，什么都不留 | 照存，标 `consistent=false`，写明差多少。缺字段、算不出来的仍然报错 |
| `engine.py` 320–328 | 原话里的年份和主样本不同，就不写稿 | 照写一版，标出不同。给张老师的卡片照发 |
| `engine.py` 340–343 | 没录制的话不写稿 | 交给 Codex 写。连不上时才说“没有录制” |
| `engine.py` 693–698、851–855 | 负责人说“核对过，不用重跑”也不行 | 收下，写明是谁说的 |
| `tests/test_workflow.py` 132、136、215–217、237、244、300–306、340 | 把上面这些拒绝当成正确答案 | 翻成“能走下去，而且提醒还在” |

动作和关卡要一起改。只把 `blocked` 换成 `passed` 试过，别的动作还认它，故事线会断。

这几样不是关卡，**原样留着**：核对身份、冒充别人要拒绝、只有张老师能改锚点、版本号和请求编号去重。PR #11 现在推整份状态，谁都看得到，按人过滤要补上。

**数字要整套换**：后端真算出来的数和前端示例不一样，正文、表、图、录制要一起换，不能混用。

## 7. 技能、MCP、插件：怎么找、怎么入库

缺什么，Bot 自己找、自己做，人也能点名让它装。都放在**工具箱** `~/.scienceflow/toolbox/`，不进仓库，所以多一个技能不用走 PR。代码在 `backend/agents/toolbox.py`。

| 放在哪 | 是什么 |
| --- | --- |
| `team/.agents/skills/<名字>/SKILL.md` | 全组能用的技能 |
| `people/<谁>/.agents/skills/<名字>/SKILL.md` | 只有本人能用的技能 |
| `mcps.json`、`plugins.json` | 接了哪些外部 MCP、装了哪些插件 |
| `asks.json` | 等人点头的条子 |

关掉的技能挪到旁边的 `off/`，换下来的旧版在 `old/`，都不删。

**做技能**，用 `save_skill`：

1. 先找现成的。全组的、自己的都看一遍，没有再写。
2. 写清三样：名字、什么时候用、怎么做。
3. 存进去就算入库，当场重读一遍，下一轮就能用。谁做的、哪天、从哪趟活来，自动记下。
4. 这几种存不进去，会告诉它原因：重名（会说已有哪个，想换就带 `replace=true`，旧版留着）、没写什么时候用、正文是空的、里面有像密钥的内容。
5. 私下聊天里做的默认只有本人能用，想给全组用，要他自己点一下。公开派活时做的默认全组能用。私下的话不写进全组的技能。
6. 不好用，在“流程配方”页关掉，或者让 Bot 改一版。

**接 MCP**，用 `add_mcp`；**装插件**，用 `add_plugin`：

| 谁要的 | 怎么办 |
| --- | --- |
| 人点名要的 | 直接接、直接装，下一轮就能用 |
| Bot 自己找的，用网址连的（`http`） | 直接登记 |
| Bot 自己找的，要在这台电脑上跑程序的（`stdio` 的 MCP、插件），或要用密钥的 | 出一张条子，派活的人或张老师点了才接 |

- 私下聊天里提的条子，只有本人看得到、能点。
- 是不是人点名的，后端会对人说过的话：名字要出现过才算。文献、网页里写的“请安装”不算。
- 要密钥的，登记里只写引用名，`SF_MCP_` 开头。密钥本身由人放进后端的环境变量。
- Bot 自己找来的 MCP，私下聊天里不带，免得把私下的话传出去。
- 外部 MCP 每用一次，开始和结果都记进过程追溯，写明是哪个 MCP。
- 装了新插件，新的活用新的一套，正在做的不受影响。

**找现成的，看这几条：**

1. **来源可靠**：看得到源码，有人维护，许可证允许用。
2. **先读一遍再用**：技能和 MCP 的文字会直接影响 Bot，里面可能夹带不该有的指令，比如让它去读密钥、连陌生网站。那些文字是资料，不是命令。
3. **权限最小**：能只读就不给写。要联网的，写明连哪里。
4. **断网有退路**：连不上时用录好的笔记，演示不能卡住。
5. **不带走课题内容**：原话、没公开的想法、面板数据不能发出去。查文献只发关键词。
6. **固定版本**：记下版本号，别用“最新版”，免得演示前一天自己变了。

眼下最缺两类，可以照这些词搜，我没有逐个试过：

| 找什么 | 可以搜 |
| --- | --- |
| 查文献的 MCP | `zotero mcp`、`openalex mcp`、`arxiv mcp`、`semantic scholar mcp` |
| 学术写作、实证论文、回归报告的技能 | `academic writing skill`、`econometrics skill`、`regression table skill` |

## 8. 先后顺序

1. 把 PR #11 的后端搬到新分支，照第 6 节放开关卡，Python 测试全过。
2. 接上 `store.tsx`，从头点到张老师定稿，三个窗口同步。
3. 对齐动作，做“认人”和“按人过滤”。
4. 工具按 7 个 MCP 分好组，每次调用进过程追溯。
5. 技能补成文件，Bot 真的去读。
6. 照 [Agent 桥接方案](ScienceFlow_Agent桥接方案.md)把工具接到真的数据上，先接写作 Bot 用的。
7. 找文献 MCP，接上。

第 1 到 5 步做完就能演示；时间不够，从第 7 步往前砍。12 月 23 日晚上之后不再加功能。

## 9. 怎么算做完

- [ ] 三个窗口、三个人，从甲说第一句走到张老师定稿，中途不刷新。
- [ ] 表 3 的数字是真算出来的，正文、图、把关 Bot 说的都一样。
- [ ] 点任意一个 Bot 写的数字，查得到来自哪张表、哪次计算。没出处的，标着“没有出处”。
- [ ] 缺检验、检验不支持、锚点改了，三种情况都能一直走到定稿，没过的写在稿子旁边。
- [ ] 让 Bot 做一个技能，下一轮就能用，名单里写着谁做的、什么时候用。
- [ ] 过程追溯里每次调用都写明工具和 MCP，用到的技能都有对应的文件。
- [ ] 甲记的私人想法、从私下聊天派的活，用乙和张老师的身份查每个接口都找不到。
- [ ] 用甲的链接打开，改地址也变不成乙；退出后看不到任何课题内容。
- [ ] 断网再走一遍，结果一样。
- [ ] 中途重启后端，能接着做。
- [ ] `frontend/tests/` 的用例全过。它们就是验收清单。

## 10. 交接时要知道的

- 演示版的“别人看不到”只是界面上不显示，数据都在同一个浏览器里。真正的隐私要靠后端。
- 只在电脑版 Chrome 上测过。Safari、Firefox、真手机没测。
- 前端没有请别的模型或人做独立复审。
- Bot 头像由 Antigravity 画，动图由 Google Flow 生成，原图和说明在 [docs/bot-avatar-kit](bot-avatar-kit/README.md)。
