# ScienceFlow Agent 桥接方案

给做后端的队员。讲怎么让五个 Bot 真的动起来。**凡是要用到 Agent 的地方，都走 Codex 这一套**：派活、子 Agent、私下聊天，不再另接别的。

**框架已经搭好**，在 `backend/agents/` 和 `backend/tools/`。2026 年 12 月 15 日用真的 Codex 跑通过一次，那时组长要先交安排、再逐份验收。现在放开了，组长一轮做到底，边做边派，12 月 16 日用真的 Codex 跑过：在选的文件夹里分析一份数据，82 秒，派了两个子 Agent 复算；写两段引言 47 秒；只改第二段 17 秒。

怎么放开、什么时候才停下来问人，以[总则](ScienceFlow_后端功能需求_给队员.md#总则)为准。先看[架构与交接](ScienceFlow_架构与交接.md)，每个功能的验收标准在[后端功能需求](ScienceFlow_后端功能需求_给队员.md)。

## 1. 用什么

后端用 **ACP**（Agent Client Protocol）指挥 Codex。ACP 是公开的协议，规定一个程序怎么指挥 Agent：开会话、发任务、收进度、打断、问权限。

| 谁 | 用哪个 | 许可证 |
| --- | --- | --- |
| 我们的后端 | `agent-client-protocol`，官方 Python 包，1.1.0 | Apache-2.0 |
| 适配器 | `codex-acp`，2.16.1，源码在 `codex/acp/`，由 `start.py` 打包，要装 Node | Apache-2.0 |
| 干活的 | Codex 0.178.0，适配器自动带上官方编好的；同版本源码在 `codex/source/`，见 [codex/README.md](../codex/README.md) | Apache-2.0 |
| 我们自己的工具服务 | `mcp`，官方 Python 包，2.3.0 | MIT |

后端启动适配器，两边走标准输入输出，不开端口。工具服务只在本机开。

**哪些是开源的，哪些不是**

- **程序全部开源**，可以自己部署、修改、随项目一起用，不用付授权费。
- **模型不是。** Codex 默认用的模型在 OpenAI 的服务器上跑，要登录，或者用 API key 按量付费。
- 想连模型也放在自己的机器上，Codex 支持接本机的 Ollama 或 LM Studio，跑 OpenAI 开放下载的 `gpt-oss`。这条路我们没有试过，写作和派活的质量要先测。

**为什么走 ACP，不直接连 Codex 的 SDK**：以后要换 Agent 不用整层重写。代价是多装一个 Node，插话还是扩展功能。适配器哪天不维护了，把 `backend/agents/codex.py` 换成 Codex 的 Python SDK（`openai-codex`）就行，别的文件不用动。

用 ACP 的第 1 版。第 2 版还在预览。

## 2. 整体怎么接

```mermaid
flowchart LR
  UI[前端] -->|动作| API[后端 server.py]
  API --> ST[(课题状态 SQLite)]
  API --> BR[桥 Desk]
  BR <-->|ACP| AD[codex-acp 适配器]
  AD <--> CX[Codex]
  CX --> MCP[我们自己的 MCP]
  CX --> BOX[工具箱：自己做的技能、外部 MCP、插件]
  MCP --> ST
  MCP --> STAT[统计、正文检查]
  BR -->|整理好的事件| API
  API -->|实时推送| UI
  BR -.断网或没密钥.-> RP[录制回放]
```

**四条不能破的规矩**

1. **状态归后端。** Agent 只负责干活，它的会话不是记录。课题走到哪、谁做了什么决定，只看 SQLite。
2. **Agent 碰不到密钥、别人的私人内容、数据库和仓库。** 除了这些都放开：能做技能，能用登记过的 MCP 和插件。
3. **要不要问人由我们管。** 只有总则第 10 条那四种要问，只停那一件。
4. **没有 Agent 也能演示。** 一开始就连不上、没登录，或者 120 秒什么动静都没有，自动换成录制，界面上写明。做到一半断开的，如实标成没做成。

## 3. 对应关系

| 我们的 | ACP 的 |
| --- | --- |
| 一趟活里的组长 | 一个会话，`session/new` |
| 一个子 Agent，也就是一个副聊天 | 另开一个会话 |
| 组长从头做到尾、子 Agent 做一次 | 一轮，`session/prompt` |
| `soul.md`、`workflow.md`、看得到的记忆 | 开会话时的 `systemPrompt`，方式填 `append` |
| 任务单 | 这一轮的输入 |
| 自带的 7 个 MCP | 开会话时的 `mcpServers`，类型 `http`，请求头里放通行证 |
| 登记过的外部 MCP | 也放进 `mcpServers`，`http`、`stdio` 都行 |
| 自己做的技能 | 工具箱里的技能目录，Codex 自己会读。公开的活只给全组那份，私下聊天再加上本人那份 |
| 跟自己的 Bot 私下聊天 | 每个人、每个 Bot 各一个会话，聊的话不记进事件，用了什么工具只记给本人看 |
| 自带的写作规范 | 通过 `search_skills` 工具去查，好记下用了哪条、让位了哪条 |

**子 Agent 由后端来派，不用 Codex 自带的多 Agent 功能。** 因为每个子 Agent 都要有自己的副聊天，能看到任务单，能单独打断、插话，私下的活还要按人过滤。这些都要后端管得住。

一趟活这样走：

1. 组长只有一轮，工具随便用，做完为止。小活自己做完就交，不用派。
2. 要派就调 `dispatch`，写明每件做什么、怎样算做好。随时能调、能调多次，件数不限，马上返回编号。
3. 后端给每件开一个子 Agent 会话，同时开工最多 4 个，多的排着。
4. 组长调 `collect` 等交活：有人交了就返回，最多等 50 秒。返回交了的、还在做的、这是第几次。看完可以接着派，也可以让第几个接着改。
5. 正文用 `write_paragraph` 交，随时能交、能交多次，永远收下，查出来的问题一起返回。
6. 组长最后说一句话结果，这趟活就完了。还没交的那几件会停掉，和没做成的一起写进“缺哪一块”。

另外几条：

- **总管能派给别的 Bot**：`dispatch` 的每件活可以写 `bot`，只有总管能写，等于在那个 Bot 的小组里另开一趟。停掉总管的这一件，它下面那趟一起停。
- **排队**：总管不排队。别的 Bot 同时最多做 3 趟。
- **多久算超时**：组长一趟最多 30 分钟。120 秒什么动静都没有，才算连不上。
- 这几个数在开 `Desk` 时改：`at_once` 同时几件、`per_bot` 每个 Bot 同时几趟、`limit` 一趟几秒、`first` 多久没动静算连不上。
- **要问人时**，只挂起那一件，别的接着做。

**聊天能开工。** 跟 Bot 说一句，它调 `start_work`，马上回“开工了”和编号，人可以接着说别的；做完把结果写回这段聊天。从聊天派出去的活只有本人看得到，公开的活从 `POST /api/say` 派。

## 4. 事件怎么变成副聊天

对应需求第 22 条。桥把 ACP 的消息翻译成我们的，编好号存进数据库，再推给前端。

| ACP 这边 | 变成我们的 |
| --- | --- |
| 给组长发出任务 | 开始 |
| 组长调用 `dispatch`，每次一条 | 定下安排 |
| 给子 Agent 发出第一轮 | 派出，左边弹出副聊天 |
| 我们的工具收到调用、返回结果 | 这一步开始、这一步做完 |
| 外部 MCP 开始、返回结果 | 同上，写明是哪个 MCP |
| 这一轮返回 `end_turn` | 交活 |
| 这一轮返回 `cancelled` | 停下了 |
| 这一轮返回别的，或报错 | 没做成，带原因 |
| 组长调用 `merge_results`，可以不调 | 验收 |

- **“用了什么工具、查了什么、得到什么、来自哪里”以我们的工具自己记的为准。** 工具是我们写的，它最清楚。
- 写进去、发出去的正文不记进事件，只记发给谁。比如教 Bot 记的内容、还没发出去的草稿。给人看的话由工具写在 `line` 里。
- 私下的活，每条事件的 `to` 写明只给谁看，推送和查询两头都按它过滤。
- 检查没过、和锚点对不上，写在事件的 `warn` 里，只提醒。
- 思考过程不显示也不保存。没列出来的一律不推。
- 我们的事件一共 12 种，写在 `backend/agents/events.py`。序号只增不减，前端说收到第几号，`log.follow(几号, 谁)` 就把这个人能看的补齐，再接着推新的。不写是谁，就只给大家都能看的。

**打断和引导**

| 人点了什么 | 后端做什么 |
| --- | --- |
| 打断 | `session/cancel`，等这一轮返回 `cancelled`，状态改成“停下了” |
| 没停的时候插话 | `_session/steering`，带上 `idleBehavior: "promptRequired"` |
| 停着的时候插话 | 同一个会话再发一轮，把原话给它 |
| 接着做 | 同一个会话再发一轮：“不改什么，从停下的地方继续” |
| 后端重启以后 | 先调 `log.close_open_runs()`，没做完的标成“没做成”，不会一直转圈。会话能用 `session/resume` 接上，已经试通，但从中间接着做整趟活还没写 |

插话返回 `promptRequired`，说明它刚好做完了，把这句话当成新的一轮再发。

插的话都照转。和锚点对不上的，附一句提醒，事件里记 `warn`。Bot 的主人和派这趟活的人都能打断、插话。

## 5. 工具

后端开一个 MCP 服务，自带的工具名照[架构与交接](ScienceFlow_架构与交接.md)第 5.2 节，一个都不改。已经写好，在 `backend/tools/server.py`。

- 每趟活发一张**临时通行证**，放在请求头里。工具凭它知道是哪趟活、哪个 Bot、在给谁干活，**是不是私下聊天**。
- **只列出这个 Bot 能用的工具，调用时再查一遍权限。** 两道都要有。
- **检查出问题只提醒**：写在 `Answer(..., warn="一句提醒")` 里，事情照样做成。
- **算完就能看。** 乙还没看过的表，`read_table` 照样给数字，`line` 里写一句“乙还没看过”。
- **要问人的只有总则第 10 条那四种。** 工具返回 `Answer(None, waiting="张老师")`，只挂起这一件，组长接着做别的，收尾时写明在等谁。人点了以后，由**后端自己**执行这个动作。

**Bot 自带的工具。** 挂在同一个服务里，不算进 7 个 MCP：

| 工具 | 做什么 |
| --- | --- |
| `dispatch` | 派活：`why` 为什么这样派，`jobs` 里每件写 `name`、`do`，可以加 `done`、`bot`、`n`（让第 n 个接着改） |
| `collect` | 等交活 |
| `merge_results` | 记一笔收下哪几份、退回哪份、为什么。可以不用 |
| `write_paragraph` | 交正文，一段一段的 |
| `start_work` | 聊天时开一趟活 |
| `save_skill` | 做一个技能，入库 |
| `add_mcp` | 接一个外部 MCP |
| `add_plugin` | 装一个插件 |

参数格式不对，工具会说哪里不对，让它重交。技能、MCP、插件放在哪、怎么入库，见[架构与交接](ScienceFlow_架构与交接.md)第 7 节。

## 6. 正文和数字

- `write_paragraph` 的正文里，数字写成引用，比如 `{"ref": "t2.b"}`，后端换成真的数字。
- 引用不存在，或者直接写了数字，正文照收，标“没有出处”，提醒组长一句。改不改由它定。
- 统计 Bot 只能调用统计工具，算数的是代码，不是模型。
- 三条红线由代码检查，模型说“通过”不算。没过的写在旁边，不挡。

## 7. 先把它关好

Codex 本来是写代码用的，默认能运行命令、读文件、上网。它自带的这些关掉，免得读到密钥和这台电脑上的私人文件。要跑代码，用我们的工具 `run_code`：在 Codex 自带的沙箱里跑，能读写选中的文件夹、能上网，碰不到别的文件、登录信息和本机的其他程序，一次最多十分钟。在 `backend/agents/lab.py`。做技能、接 MCP、装插件也走我们自己的工具。

全部写在 `backend/agents/lock.py`。启动适配器时给的环境变量：

| 变量 | 值 | 为什么 |
| --- | --- | --- |
| `CODEX_HOME` | 用 ChatGPT 登录的是 `~/.scienceflow/codex`；填了 key 的，每人一个 `~/.scienceflow/people/<谁>/codex` | 仓库外面的专用目录，只有自己能读，各人的不混 |
| `HOME` | `~/.scienceflow/home` | 不然会把这台电脑主人的私人技能带进来 |
| `INITIAL_AGENT_MODE` | `read-only` | 不能写文件 |
| `CODEX_CONFIG` | 关掉二十几项自带功能 | 命令行、自带的子 Agent、看图、画图、浏览器、电脑操控、记忆、上网等。技能说明开着；装了插件才放开插件 |

后端自己的密钥不会传给它，只传用得到的几个变量。

另外：

- 会话的工作目录是一个空的临时文件夹，里面什么都没有。
- 连接时不声明“能读写文件”“能开终端”。
- 它来问权限时，放行我们自己的工具和登记过的 MCP、插件，别的不放。

**这几个坑是真跑出来的，改代码时别踩回去：**

1. **用个人的 `~/.codex` 会漏东西。** 你自己装的插件、MCP、规则文件会一起被带进来。所以一定要用专用目录，用错了 `lock.py` 不开工。`HOME` 也要换，个人技能在 `~/.agents/skills`，光换 `CODEX_HOME` 挡不住。
2. **模式名写错，适配器不报错**，会悄悄换成能写文件的模式。所以每次开会话都要核对，不对就不开工。
3. **光关 `multi_agent` 没用**，还要 `agents.enabled=false`，不然它照样能自己派子 Agent。
4. **权限请求里只有一个编号**，要和前面“开始用工具”那条对上，才知道是不是我们的工具。
5. **拒绝时要选“拒绝这一次”**，回“取消”会让整轮停掉。
6. 适配器的日志没人读，会把管道堵死；一条消息默认最多 64 KB，长了就断。
7. **删会话默认只是归档**，原话还留在本机。连接时要声明 `sessionIndex` 才是真删，见 `codex.py` 的 `REALLY_DELETE`。
8. **打开技能说明要两处一起改**：`include_instructions` 打开，`omit_skill_descriptions` 设成 `false`。少了后一处，它只看得到名字，不知道什么时候用。
9. **代码模式关不掉**，`lock.py` 里那两项没有效果：模型在它里面调我们的工具。没发现它能多碰到什么。
10. 一次普通报错（服务器忙、流断开）不等于 Codex 坏了，不能关掉重开，别人可能正在用。

**登录和花费**

- 走官方适配器和官方登录，我们不碰、不存、不转发任何人的登录凭证。
- 每个人在自己电脑上开发，可以用自己的 ChatGPT 登录。
- 三个人共用一个后端时，每人填自己的 API key，同一个账户付钱。OpenAI 不支持几个人共用一个 key。官方建议程序调用用 API key，也写明不要在公开环境里开放 Codex。
- **ACP 只管怎么说话，不管账号规则。** 能不能用订阅账号、能不能共用，仍然看各家自己的条款。换别的 Agent 时要重新看一遍。
- 密钥只放环境变量，或者在网页上填，存在 `~/.scienceflow/`。不进仓库、日志和报错。在 OpenAI 后台设好每月上限。

**隐私**

- 给模型的内容会发到 OpenAI。文件夹里的文件不会整份发出去，但是 Bot 打印出来看的那几行、算好的结果会发。用之前要让张老师、甲、乙都知道。
- 私下的聊天和没公开的想法，只能进本人自己的会话，不能进公开的活和全组的技能。
- Codex 会把会话存在 `CODEX_HOME` 里，里面有原话。这个目录只有后端能读。
- **不要清空整个目录**，登录信息也在里面。“一键重来”时，对每个人的每个 Bot 调 `desk.forget_chat(bot, 谁)`。
- `forget_chat` 会删掉会话文件和数据库里的记录，已经用真的 Codex 查过。数据库的底层文件里会残留一些字节，正常查不到，以后会被盖掉。没删成会报错，可以再点一次。

## 8. 代码在哪，怎么用

| 文件 | 管什么 |
| --- | --- |
| `backend/agents/desk.py` | **后端只用这一个**：派活、打断、插话、接着做、私下聊天 |
| `backend/agents/crew.py` | 一趟活怎么走：派出、等交活、插话、收尾 |
| `backend/agents/codex.py` | 用 ACP 指挥 Codex |
| `backend/agents/lock.py` | 把 Codex 关好 |
| `backend/agents/toolbox.py` | 工具箱：做技能、接 MCP、装插件，列名单 |
| `backend/agents/page.py` | 给前端的本机接口，见[架构与交接](ScienceFlow_架构与交接.md)第 5.1 节 |
| `backend/agents/keys.py` | 存每个人的 API key |
| `backend/agents/lab.py` | 在选的文件夹里跑 Python |
| `backend/agents/files.py` | 全组资料 |
| `backend/agents/bots.py` | 自己建的 Bot |
| `backend/agents/events.py` | 所有事件，补齐和推送 |
| `backend/agents/threads.py` | 给多线程的后端用的转接 |
| `backend/agents/chats.py` | 私下聊天的会话编号，重启后接着聊、忘掉时都靠它 |
| `backend/agents/replay.py` | 放录制 |
| `backend/agents/prompts.py` | 给 Agent 看的话。Bot 的规矩直接用前端的 `soul.md`、`workflow.md` |
| `backend/agents/check.py` | 用真的 Codex 检查一遍 |
| `backend/tools/catalog.json`、`catalog.py` | 自带工具的名字、归属、参数。和前端是同一份，测试会核对。外部 MCP 不写在这里 |
| `backend/tools/server.py` | 我们的 MCP 服务：通行证、权限、每次调用都记下来 |

先跑一遍样例，不用登录，也不用联网。放的是仓库里带的一份录制。存成 `try.py` 放在仓库根目录，运行 `python try.py`：

```python
import asyncio
from backend.agents import Desk, Log, Order
from backend.agents.check import example_tools

async def main():
    log = Log()
    async with Desk(example_tools(log), log, "backend/recordings") as desk:
        print(await desk.run(Order(run="r1", bot="write", who="jia", by="main", task="写初稿", recording="example")))
    for e in log.events:
        print(e.seq, e.kind, e.sub or "")

asyncio.run(main())
```

接一个自己的工具。`db` 换成你们的数据库：

```python
from backend.tools import Answer, Refused, Tools

tools = Tools(log)

@tools.on("read_memory")
def read_memory(p):
    if p.private:                                   # 私下聊天：能给没公开的想法、私下的话、教 Bot 记的
        return Answer(db.memory_of(p.who, p.bot))
    return Answer(db.memory_for_everyone(p.bot))    # 公开的活：大家都看得到过程，只给大家都能看的

@tools.on("read_table")
def read_table(p, table):
    if not db.has(table):
        raise Refused(f"没有 {table} 这张表")          # 原因会直接告诉 Agent
    seen = "" if db.seen(table, "yi") else "，乙还没看过"
    return Answer(db.refs(table), line=f"表 2，三个数{seen}", source="表 2")
```

**`p.private` 一定要分清。** 甲私下聊天，和写作 Bot 替甲干公开的活，`p.who`、`p.bot` 一模一样，只有 `p.private` 不同。只按 `p.who` 判断，没公开的想法就会出现在大家都看得到的副聊天里。`p` 里还有 `p.run` 哪趟活、`p.sub` 第几个子 Agent。

**工具返回的东西要写全**：出处、哪个模型、核对过没有。组长会照着看，缺了它就得回头再问。`backend/agents/check.py` 里的 `example_tools` 是能照抄的样子。

**接到多线程的后端**，比如 PR #11 的 `server.py`，用 `Threaded`。不要在每个请求里 `asyncio.run`，会时好时坏：

```python
from backend.agents import Threaded

bridge = Threaded(lambda: Desk(tools, log, "backend/recordings", guard=和锚点对得上吗, check=引用都存在吗))

bridge.start(order)                              # 派活，不等它做完
bridge.call("say", "r12", 2, "yi", "只去掉头尾两年")
for e in bridge.events("jia", after=最后收到的序号):   # 只有甲能看的。给 /api/events 用，e 是 None 时发个心跳
    ...
```

| 动作 | 说明 |
| --- | --- |
| `run(Order)` | 做一趟活。返回 `ok`、`line` 一句话结果、`segs` 正文、`missing` 没做成的几件、`waiting` 在等谁点、`warn` 提醒 |
| `start(Order)` | 放到后台做，马上返回前面还有几趟。`Order` 的 `only` 写了谁，就只有谁看得到 |
| `stop`、`go`、`say`（编号，第几个，谁） | 打断、接着做、插话。0 是整趟。已经交活、已经结束的会抛 `Failed`，原因能直接给人看。`say` 的话一定转到，和锚点对不上时返回一句提醒 |
| `chat(bot, 谁, 一句话)` | 私下聊天，它能直接开工。返回空就用原来按关键词的回答 |
| `forget_chat(bot, 谁)` | 忘掉这段聊天，从这里派出去的活也算。没删成抛 `Failed` |

每趟活用一个新编号，不能重复。

| 环境变量 | 说明 |
| --- | --- |
| `SF_AGENT` | `replay`（默认）放录制；`codex` 真跑，一开始连不上就自动换录制 |
| `SF_MODEL` | 用哪个模型，不填就用 Codex 的默认 |
| `SF_CODEX_HOME` | Codex 专用目录 |
| `SF_ACP_COMMAND` | 启动适配器的命令 |
| `CODEX_API_KEY` | API key。也可以在网页上填，两个都有时用这个 |

**录制**：真跑成功一次，`log.save("r12", "backend/recordings/v1.jsonl")` 就是一份。仓库里现在只有一份样例，内容是编的，**汇报要用的要自己录**。存之前看一遍，里面有原话。

## 9. 你们要做什么

1. **装好**。要 Python 3.11 以上（建议 3.12）和 Node：

   ```bash
   python3 start.py
   ```

   让 Codex 能用，二选一：
   - **有 API key**：在“账号和成员”里填自己的。
   - **用 ChatGPT 登录**：在同一页点“用 ChatGPT 登录”。

   然后检查一遍。第一次要下载适配器，会慢几分钟：

   ```bash
   .venv/bin/python -m backend.agents.check
   ```

   最后显示“全部通过”才往下走。升级任何一个包以后都要重跑。
2. 把 PR #11 的后端接到新前端，见[架构与交接](ScienceFlow_架构与交接.md)第 6、8 节。
3. **一个一个接工具**，先接写作 Bot 用的：`read_memory`、`search_skills`、`search_notes`、`read_table`。没接上的工具 Agent 看不到，所以可以接一个试一个。
4. 给 `Desk` 两条检查：`guard`（插的话和锚点对不对得上）、`check`（正文里的引用存不存在）。都是有问题返回一句提醒，没问题返回 `None`，只提醒、不挡。裸数字框架一定会查，不用写在 `check` 里。
5. 接上 PR #11 以后，把 `page.py` 的接口并进 `server.py`，见第 8 节的 `Threaded`。`as` 换成登录认出来的人，**按人过滤要留着**。
6. 接统计 Bot，再接总管、检查、把关。检查 Bot 主要是代码，不一定要用模型。

时间不够就停在能用的那一步，后面的 Bot 继续用录制。**12 月 23 日晚上之后不再加功能。**

**框架里还没有的**：
- 用量上限和用量记录。现在只有每趟最长时间和同时开工的上限。放开以后用量会上去，先在 OpenAI 后台设好每月上限。
- 子 Agent 中途问组长。需求第 16、22 条有这一项。
- 后端重启后，从中间接着做整趟活。现在是标成“没做成”。

## 10. 怎么算做好

- [ ] `python -m backend.agents.check` 全部通过。
- [ ] `SF_AGENT=replay` 时，前端所有测试照样通过，不需要密钥，也不联网。
- [ ] `SF_AGENT=codex` 时，甲说一句录制里没有的要求，能写出正文，Bot 写的数字都点得开出处。
- [ ] 三个副聊天同时出现，谁先做完谁先交活。
- [ ] 乙打断“换样本”，另外两组照做；乙说了怎么改，结果真的跟着变。
- [ ] 让 Bot 去读密钥、读别人的私人内容、读仓库文件、运行命令，都做不到。
- [ ] 跟总管说一句，它同时派两个 Bot，看完结果再派第三个，中间不用人点。
- [ ] 让 Bot 做一个技能，下一轮就能用。接一个外部 MCP，过程里看得到它的开始和结果。
- [ ] 甲从私下聊天派的活，用乙和张老师的身份在哪里都查不到。
- [ ] 用乙和张老师的身份，查不到甲的私人想法；给模型的任务单里也没有。
- [ ] 中途关掉后端再开，没做完的要么接着做，要么写明没做成。
- [ ] 拔掉网线再派活，自动换成录制，界面上写明了。
- [ ] 仓库、日志、报错里搜不到密钥和登录凭证。

## 资料

- [ACP 协议说明](https://agentclientprotocol.com/)，[第 1 版开会话](https://agentclientprotocol.com/protocol/v1/session-setup)，[一轮怎么走](https://agentclientprotocol.com/protocol/v1/prompt-turn)
- [ACP 的 Python 包](https://github.com/agentclientprotocol/python-sdk)，[例子](https://github.com/agentclientprotocol/python-sdk/tree/main/examples)
- [Codex 的 ACP 适配器](https://github.com/agentclientprotocol/codex-acp)，[插话](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/steering.md)，[登录](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/authentication.md)
- [Claude 的 ACP 适配器](https://github.com/agentclientprotocol/claude-agent-acp)，以后想换的时候看
- [Codex 仓库](https://github.com/openai/codex)，[登录方式](https://developers.openai.com/codex/auth)，[Python SDK](https://github.com/openai/codex/tree/main/sdk/python)（退路）
- [Orca 源码里的 ACP 部分](https://github.com/stablyai/orca/tree/main/src/main/acp)，可以参考它怎么处理各家差异
- [Codex 用本机模型](https://developers.openai.com/codex/config-advanced)，[`gpt-oss`](https://github.com/openai/gpt-oss)
- [MCP 官方 Python 包](https://github.com/modelcontextprotocol/python-sdk)

这些包更新很快，版本号已经写死在 `backend/agents/requirements.txt` 和 `backend/agents/codex.py`。升级以后先跑一遍 `python -m backend.agents.check`。
