# ScienceFlow Agent 桥接方案

给做后端的队员。讲怎么让五个 Bot 真的动起来。**凡是要用到 Agent 的地方，都走 Codex 这一套**：派活、子 Agent、私下聊天，不再另接别的。

**框架已经搭好**，在 `backend/agents/` 和 `backend/tools/`。2026 年 12 月 15 日用真的 Codex 跑通过：组长安排，三个子 Agent 同时查，组长退回一份重做，最后交出正文。你们要做的是把工具接到真的数据上，再接到后端，见第 9 节。

先看[架构与交接](ScienceFlow_架构与交接.md)，每个功能的验收标准在[后端功能需求](ScienceFlow_后端功能需求_给队员.md)。

## 1. 用什么

后端用 **ACP**（Agent Client Protocol）指挥 Codex。ACP 是公开的协议，规定一个程序怎么指挥 Agent：开会话、发任务、收进度、打断、问权限。

| 谁 | 用哪个 | 许可证 |
| --- | --- | --- |
| 我们的后端 | `agent-client-protocol`，官方 Python 包，1.1.0 | Apache-2.0 |
| 适配器 | `@agentclientprotocol/codex-acp`，2.16.0，要装 Node | Apache-2.0 |
| 干活的 | Codex，适配器自动带上 | Apache-2.0 |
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
  CX -->|只能用这些工具| MCP[我们自己的 MCP]
  MCP --> ST
  MCP --> STAT[统计、正文检查]
  BR -->|整理好的事件| API
  API -->|实时推送| UI
  BR -.断网或没密钥.-> RP[录制回放]
```

**四条不能破的规矩**

1. **状态归后端。** Agent 只负责干活，它的会话不是记录。课题走到哪、谁批准了，只看 SQLite。
2. **Agent 碰不到数据库、文件和网络**，只能用我们给的 MCP 工具。
3. **批准由我们管。** Agent 自带的问的是“能不能运行命令”，我们问的是“能不能发给乙”，不是一回事。
4. **没有 Agent 也能演示。** 一开始就连不上、没登录，或者组长第一轮太慢，自动换成录制，界面上写明。做到一半断开的，如实标成没做成。

## 3. 对应关系

| 我们的 | ACP 的 |
| --- | --- |
| 一趟活里的组长 | 一个会话，`session/new` |
| 一个子 Agent，也就是一个副聊天 | 另开一个会话 |
| 组长交代一次、子 Agent 做一次 | 一轮，`session/prompt` |
| `soul.md`、`workflow.md`、看得到的记忆 | 开会话时的 `systemPrompt`，方式填 `append` |
| 任务单 | 这一轮的输入 |
| 7 个 MCP | 开会话时的 `mcpServers`，类型 `http`，请求头里放通行证 |
| 跟自己的 Bot 私下聊天 | 每个人、每个 Bot 各一个会话，不记进事件 |
| 技能和规范 | 通过 `search_skills` 工具去查，好记下用了哪条、让位了哪条 |

**子 Agent 由后端来派，不用 Codex 自带的多 Agent 功能。** 因为每个子 Agent 都要有自己的副聊天，能单独打断，最多同时 4 个，而且没批准的结果不能露出来。这些都要后端管得住。

一趟活这样走：

1. 组长会话第一轮：看任务，调用 `dispatch` 交出安排，包括自己做还是派人、派几个、每个做什么、怎样算做好。
2. 后端检查安排：不超过 4 个，每件都写了做什么、怎样算做好。不合格，工具直接返回原因，让它重排。能用哪些工具，在列出和调用时查。
3. 后端同时开几个子 Agent 会话，各做各的。
4. 子 Agent 交活，后端把结果给组长。组长第二轮调用 `merge_results` 验收：收下，或退回并写原因。主人中途插过的话会一起给组长，以那个为准。没做成的不能收。同一件事最多 3 次，还不成就算缺这一块，如实写。
5. 组长第三轮收尾，交出成果。后端过完正文检查，才写进课题状态。

## 4. 事件怎么变成副聊天

对应需求第 22 条。桥把 ACP 的消息翻译成我们的，编好号存进数据库，再推给前端。

| ACP 这边 | 变成我们的 |
| --- | --- |
| 给组长发出第一轮 | 开始 |
| 组长调用 `dispatch` | 定下安排 |
| 给子 Agent 发出第一轮 | 派出，左边弹出副聊天 |
| 我们的工具收到调用、返回结果 | 这一步开始、这一步做完 |
| 这一轮返回 `end_turn` | 交活 |
| 这一轮返回 `cancelled` | 停下了 |
| 这一轮返回别的，或报错 | 没做成，带原因 |
| 组长调用 `merge_results` | 验收 |

- **“用了什么工具、查了什么、得到什么、来自哪里”以我们的工具自己记的为准。** 工具是我们写的，它最清楚。
- 写进去、发出去的正文不记进事件，只记发给谁。比如教 Bot 记的内容、还没批准的消息。给人看的话由工具写在 `line` 里。
- 思考过程不显示也不保存。没列出来的一律不推。
- 我们的事件一共 12 种，写在 `backend/agents/events.py`。序号只增不减，前端说收到第几号，`log.follow(几号)` 就把后面的补齐，再接着推新的。

**打断和引导**

| 人点了什么 | 后端做什么 |
| --- | --- |
| 打断 | `session/cancel`，等这一轮返回 `cancelled`，状态改成“停下了” |
| 没停的时候插话 | `_session/steering`，带上 `idleBehavior: "promptRequired"` |
| 停着的时候插话 | 同一个会话再发一轮，把原话给它 |
| 接着做 | 同一个会话再发一轮：“不改什么，从停下的地方继续” |
| 后端重启以后 | 先调 `log.close_open_runs()`，没做完的标成“没做成”，不会一直转圈。会话能用 `session/resume` 接上，已经试通，但从中间接着做整趟活还没写 |

插话返回 `promptRequired`，说明它刚好做完了，把这句话当成新的一轮再发。

插话之前，后端先拿原话对锚点和红线。对不上的不转给 Agent，直接回一句原因。

## 5. 工具和批准

后端开一个 MCP 服务，工具名照[架构与交接](ScienceFlow_架构与交接.md)第 5.2 节，一个都不改。已经写好，在 `backend/tools/server.py`。

- 每趟活发一张**临时通行证**，放在请求头里。工具凭它知道是哪趟活、哪个 Bot、在给谁干活，**是不是私下聊天**。
- **只列出这个 Bot 能用的工具，调用时再查一遍权限。** 两道都要有。
- 要批准的事这样做：
  1. Agent 调用 `send_message` 之类的工具。
  2. **工具自己查有没有批准记录**，没有就生成一张批准卡片，返回 `Answer(None, waiting="乙")`。框架不会替你查。
  3. Agent 这一轮就此结束。组长要是因此交不出东西，这趟活就收住，结果里写着 `waiting: "乙"`，不会催它，也不算出错。
  4. 乙点了批准，由**后端自己**执行这个动作，然后**用新编号再派一趟活**，把结果写进任务单。
- 没批准的结果，`read_table` 对别人的 Bot 只返回“等乙批准回传”，数字一个都不给。

**交结果也用工具。** ACP 不能规定输出格式，所以让 Agent 调用工具来交，工具的参数就是格式：

| 工具 | 交什么 |
| --- | --- |
| `dispatch` | 怎么安排：派几个、每个做什么、怎样算做好 |
| `merge_results` | 收下哪几份、退回哪份、为什么 |
| `write_paragraph` | 正文，一段一段的 |

这三个名字前端已经在用，算 Bot 自带的，挂在同一个服务里，但不算进 7 个 MCP。格式不对，工具返回哪里不对，让它重交。一轮结束了还没交，再提醒一次，仍然不交就算没做成。

## 6. 正文和数字

- `write_paragraph` 的正文里，遇到数字只能写引用，比如 `{"ref": "t2.b"}`，不能写数字本身。
- 后端把引用换成真的数字。引用不存在，或者文字里混进了裸数字，就退回重写。
- 统计 Bot 只能调用统计工具，算数的是代码，不是模型。
- 三条红线由代码检查，模型说“通过”不算。

## 7. 先把它关好

Codex 本来是写代码用的，默认能运行命令、读文件、上网。这里全部关掉，只留我们的工具。

全部写在 `backend/agents/lock.py`。启动适配器时给的环境变量：

| 变量 | 值 | 为什么 |
| --- | --- | --- |
| `CODEX_HOME` | `~/.scienceflow/codex`，可以用 `SF_CODEX_HOME` 改 | 仓库外面的专用目录，只有自己能读 |
| `INITIAL_AGENT_MODE` | `read-only` | 不能写文件 |
| `CODEX_CONFIG` | 关掉二十几项自带功能 | 命令行、子 Agent、代码模式、看图、画图、浏览器、插件、记忆、上网等 |

后端自己的密钥不会传给它，只传用得到的几个变量。

另外：

- 会话的工作目录是一个空的临时文件夹，里面什么都没有。
- 连接时不声明“能读写文件”“能开终端”。
- 它来问权限时，只放行我们自己的工具，其他一律拒绝。

**这几个坑是真跑出来的，改代码时别踩回去：**

1. **用个人的 `~/.codex` 会漏东西。** 你自己装的插件、MCP、规则文件会一起被带进来。所以一定要用专用目录，`lock.py` 会拦。
2. **模式名写错，适配器不报错**，会悄悄换成能写文件的模式。所以每次开会话都要核对，不对就不开工。
3. **光关 `multi_agent` 没用**，还要 `agents.enabled=false`，不然它照样能自己派子 Agent。
4. **权限请求里只有一个编号**，要和前面“开始用工具”那条对上，才知道是不是我们的工具。
5. **拒绝时要选“拒绝这一次”**，回“取消”会让整轮停掉。
6. 适配器的日志没人读，会把管道堵死；一条消息默认最多 64 KB，长了就断。
7. **删会话默认只是归档**，原话还留在本机。连接时要声明 `sessionIndex` 才是真删，见 `codex.py` 的 `REALLY_DELETE`。
8. 一次普通报错（服务器忙、流断开）不等于 Codex 坏了，不能关掉重开，别人可能正在用。

**登录和花费**

- 走官方适配器和官方登录，我们不碰、不存、不转发任何人的登录凭证。
- 每个人在自己电脑上开发，可以用自己的 ChatGPT 登录。
- 三个人共用一个后端时用 API key，按用量收费。官方建议程序调用用 API key，也写明不要在公开环境里开放 Codex。
- **ACP 只管怎么说话，不管账号规则。** 能不能用订阅账号、能不能共用，仍然看各家自己的条款。换别的 Agent 时要重新看一遍。
- 密钥只放环境变量，或者在网页上填，存在 `~/.scienceflow/`。不进仓库、日志和报错。在 OpenAI 后台设好每月上限。

**隐私**

- 给模型的内容会发到 OpenAI。原始面板数据不发，只给算好的结果。用之前要让张老师、甲、乙都知道。
- 私下的聊天和没公开的想法，只能进本人自己的会话，不能进别的 Bot 的任务单。
- Codex 会把会话存在 `CODEX_HOME` 里，里面有原话。这个目录只有后端能读。
- **不要清空整个目录**，登录信息也在里面。“一键重来”时，对每个人的每个 Bot 调 `desk.forget_chat(bot, 谁)`。
- `forget_chat` 会删掉会话文件和数据库里的记录，已经用真的 Codex 查过。数据库的底层文件里会残留一些字节，正常查不到，以后会被盖掉。没删成会报错，可以再点一次。

## 8. 代码在哪，怎么用

| 文件 | 管什么 |
| --- | --- |
| `backend/agents/desk.py` | **后端只用这一个**：派活、打断、插话、接着做、私下聊天 |
| `backend/agents/crew.py` | 一趟活怎么走：安排、派出、验收、收尾 |
| `backend/agents/codex.py` | 用 ACP 指挥 Codex |
| `backend/agents/lock.py` | 把 Codex 关好 |
| `backend/agents/keys.py`、`page.py` | 存 API key；网页填 key 的临时接口 |
| `backend/agents/events.py` | 12 种事件，补齐和推送 |
| `backend/agents/threads.py` | 给多线程的后端用的转接 |
| `backend/agents/chats.py` | 私下聊天的会话编号，重启后接着聊、忘掉时都靠它 |
| `backend/agents/replay.py` | 放录制 |
| `backend/agents/prompts.py` | 给 Agent 看的话。Bot 的规矩直接用前端的 `soul.md`、`workflow.md` |
| `backend/agents/check.py` | 用真的 Codex 检查一遍 |
| `backend/tools/catalog.json`、`catalog.py` | 24 个工具的名字、归属、参数。和前端是同一份，测试会核对 |
| `backend/tools/server.py` | 我们的 MCP 服务：通行证、权限、每次调用都记下来 |

先跑一遍样例，不用登录，也不用联网。放的是仓库里带的一份录制。存成 `try.py` 放在仓库根目录，运行 `python try.py`：

```python
import asyncio
from backend.agents import Desk, Log, Order
from backend.agents.check import example_tools

async def main():
    log = Log()
    async with Desk(example_tools(log), log, "backend/recordings") as desk:
        print(await desk.run(Order(run="r1", bot="write", who="jia", by="main", task="写初稿", paragraph=True, recording="example")))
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
    if not db.approved(table, p.who):
        return Answer(None, waiting="乙")             # 还没批准，Agent 会停下
    return Answer(db.refs(table), line="表 2，三个数", source="表 2")
```

**`p.private` 一定要分清。** 甲私下聊天，和写作 Bot 替甲干公开的活，`p.who`、`p.bot` 一模一样，只有 `p.private` 不同。只按 `p.who` 判断，没公开的想法就会出现在大家都看得到的副聊天里。`p` 里还有 `p.run` 哪趟活、`p.sub` 第几个子 Agent。

**工具返回的东西要写全**：出处、哪个模型、核对过没有。组长很较真，缺了它会一直退回，最后写“缺这一块”。`backend/agents/check.py` 里的 `example_tools` 是能照抄的样子。

**接到多线程的后端**，比如 PR #11 的 `server.py`，用 `Threaded`。不要在每个请求里 `asyncio.run`，会时好时坏：

```python
from backend.agents import Threaded

bridge = Threaded(lambda: Desk(tools, log, "backend/recordings", guard=越过锚点吗, check=引用都存在吗))

bridge.start(order)                          # 派活，不等它做完
bridge.call("say", "r12", 2, "yi", "只去掉头尾两年")
for e in bridge.events(after=最后收到的序号):    # 给 /api/events 用，e 是 None 时发个心跳
    ...
```

| 动作 | 说明 |
| --- | --- |
| `run(Order)` | 做一趟活。返回 `ok`、`line` 一句话结果、`segs` 正文、`missing` 没做成的几件、`waiting` 在等谁批准。没做成时 `segs` 是空的 |
| `stop`、`go`、`say`（编号，第几个，谁） | 打断、接着做、插话。已经交活、已经结束的会抛 `Failed`，原因能直接给人看。`say` 被拒时返回原因 |
| `chat(bot, 谁, 一句话)` | 私下聊天。返回空就用原来按关键词的回答 |
| `forget_chat(bot, 谁)` | 忘掉这段聊天，没删成抛 `Failed` |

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
   python3.12 --version && node --version
   python3.12 -m venv .venv && source .venv/bin/activate
   pip install -r backend/agents/requirements.txt
   ```

   让 Codex 能用，二选一：
   - **有 API key**：运行 `python -m backend.agents.page`，再开前端，用张老师的身份在“账号和成员”里填。
   - **用 ChatGPT 登录**：`npm install -g @openai/codex`，然后 `mkdir -p ~/.scienceflow/codex && CODEX_HOME=~/.scienceflow/codex codex login`。

   然后检查一遍。第一次要下载适配器，会慢几分钟：

   ```bash
   python -m backend.agents.check
   ```

   最后显示“全部通过”才往下走。升级任何一个包以后都要重跑。
2. 把 PR #11 的后端接到新前端，见[架构与交接](ScienceFlow_架构与交接.md)第 6、8 节。
3. **一个一个接工具**，先接写作 Bot 用的：`read_memory`、`search_skills`、`search_notes`、`read_table`。没接上的工具 Agent 看不到，所以可以接一个试一个。
4. 给 `Desk` 两条检查：`guard`（插的话有没有越过锚点和红线）、`check`（正文里的引用存不存在）。都是有问题返回原因，没问题返回 `None`。裸数字框架一定会查，不用写在 `check` 里。
5. 后端收到“用这句试试”时派活，把事件接到 `GET /api/events` 推给前端，见第 8 节的 `Threaded`。**推之前要按人过滤**：乙没批准回传的，甲不能看到结果。
6. 谁能打断、插话，由后端先查：只有这个 Bot 的主人。
7. 接统计 Bot 和批准，再接总管、检查、把关。检查 Bot 主要是代码，不一定要用模型。
8. 私下聊天接 `desk.chat`。返回空就用原来按关键词的回答。

时间不够就停在能用的那一步，后面的 Bot 继续用录制。**12 月 23 日晚上之后不再加功能。**

**框架里还没有的**：
- 用量上限和用量记录。现在只有每轮最长时间和最多重做次数。
- 子 Agent 中途问组长。需求第 16、22 条有这一项。
- 后端重启后，从中间接着做整趟活。现在是标成“没做成”。
- 批准以后在原来的会话里接着做。现在是另派一趟。

## 10. 怎么算做好

- [ ] `python -m backend.agents.check` 全部通过。
- [ ] `SF_AGENT=replay` 时，前端所有测试照样通过，不需要密钥，也不联网。
- [ ] `SF_AGENT=codex` 时，甲说一句录制里没有的要求，能写出正文，每个数字都点得开出处。
- [ ] 三个副聊天同时出现，谁先做完谁先交活。
- [ ] 乙打断“换样本”，另外两组照做；乙说了怎么改，结果真的跟着变。
- [ ] 让 Bot 去读文件、运行命令、上网，都做不到。
- [ ] 乙没批准回传前，在甲能看到的每个地方都搜不到拐点的数字。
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
