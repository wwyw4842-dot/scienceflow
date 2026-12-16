# ScienceFlow Agent 桥接方案

给做后端的队员。讲怎么让五个 Bot 真的动起来：用 Codex 干活，后端用一层“桥”管着它。

先看[架构与交接](ScienceFlow_架构与交接.md)，每个功能的验收标准在[后端功能需求](ScienceFlow_后端功能需求_给队员.md)。这份只写方案，**代码由你们写，里面的示意代码没有跑过**。Codex 的资料在 2026 年 12 月 15 日按 0.177 和 0.178 版查的。

## 1. 用什么

**Codex 的官方 Python SDK：`openai-codex`。**

- 开源，Apache-2.0，和 Codex CLI 同一个仓库、同一天发版。
- PR #11 的后端就是 Python，直接装：`pip install openai-codex`，要 Python 3.10 以上。它自带配套的 Codex，不用另装。
- 我们要的它都有：开会话、一步步推事件、中途插话、打断、重启后接着做、规定输出格式、接 MCP。

Codex 有三种接法，选第二种：

| 接法 | 合不合适 |
| --- | --- |
| 命令行 `codex exec --json` | 只能发一次等结果，中途不能插话。留着手动调试用 |
| **Python SDK** | **选它**。背后是 `codex app-server`，走标准输入输出，官方默认的连法 |
| 自己连 `codex app-server` 的 WebSocket | 官方写明是实验性的、不受支持，不用 |

别的开源框架也看过，都能用，但这次不选：

| 框架 | 许可证 | 为什么不选 |
| --- | --- | --- |
| OpenCode | MIT | 自带 HTTP 服务，能接很多家模型。哪天要换模型厂商，先考虑它 |
| Goose | Apache-2.0 | 更像给个人用的助手，嵌进后端要多写一层 |
| LangGraph、OpenAI Agents SDK | MIT | 是搭流程的库，会话、打断、沙箱要自己拼。我们的流程已经在后端状态机里了 |

## 2. 整体怎么接

```mermaid
flowchart LR
  UI[前端] -->|动作| API[后端 server.py]
  API --> ST[(课题状态 SQLite)]
  API --> BR[桥 backend/agents]
  BR -->|派活、插话、打断| CX[Codex]
  CX -->|每走一步推一条| BR
  CX -->|只能用这些工具| MCP[我们自己的 MCP]
  MCP --> ST
  MCP --> STAT[统计、正文检查]
  BR -->|整理好的事件| API
  API -->|实时推送| UI
  BR -.断网或没密钥.-> RP[录制回放]
```

**四条不能破的规矩**

1. **状态归后端。** Codex 只负责干活，它的会话不是记录。课题走到哪、谁批准了，只看 SQLite。
2. **Codex 碰不到数据库、文件和网络**，只能用我们给的 MCP 工具。
3. **批准由我们管，不用 Codex 自带的批准。** 它问的是“能不能运行命令”，我们问的是“能不能发给乙”，不是一回事。
4. **没有 Codex 也能演示。** 断网、没密钥、超时，自动换成录制，界面上写明。

## 3. 对应关系

| 我们的 | Codex 的 |
| --- | --- |
| 一趟活里的组长 | 一个会话（thread） |
| 一个子 Agent，也就是一个副聊天 | 另开一个会话 |
| 组长交代一次、子 Agent 做一次 | 会话里的一轮（turn） |
| `soul.md`、`workflow.md`、看得到的记忆 | 会话的 `developer_instructions` |
| 任务单 | 这一轮的输入 |
| 技能和规范 | 通过 `search_skills` 工具去查，好记下用了哪条、让位了哪条 |
| 7 个 MCP | 会话的 `mcp_servers`，用 `enabled_tools` 只放开这个 Bot 能用的 |

**子 Agent 由后端来派，不用 Codex 自带的多 Agent 功能。** 因为每个子 Agent 都要有自己的副聊天，能单独打断，最多同时 4 个，而且没批准的结果不能露出来。这些都要后端管得住。

一趟活这样走：

1. 组长会话第一轮：看任务，按固定格式交出安排，包括自己做还是派人、派几个、每个做什么、怎样算做好。
2. 后端检查安排：不超过 4 个，工具在这个 Bot 的权限里。不合格就退回重排。
3. 后端同时开几个子 Agent 会话，各做各的。
4. 子 Agent 交活，后端把结果给组长，组长第二轮验收：收下，或退回并写原因。同一件事最多 3 次。
5. 组长第三轮收尾，交出成果。后端过完正文检查，才写进课题状态。

## 4. 事件怎么变成副聊天

对应需求第 22 条。桥把 Codex 的事件翻译成我们的，编好号存进数据库，再推给前端。

| Codex 发来的 | 变成我们的 |
| --- | --- |
| 组长会话的 `turn/started` | 开始 |
| 组长第一轮的固定格式输出 | 定下安排 |
| 子 Agent 会话的 `turn/started` | 派出，左边弹出副聊天 |
| `item/started`，类型是 MCP 工具调用 | 这一步开始 |
| `item/completed`，类型是 MCP 工具调用 | 这一步做完：工具、查了什么、得到什么、来自哪里 |
| `turn/completed`，状态是完成 | 交活 |
| `turn/completed`，状态是失败 | 没做成，带原因 |
| `turn/completed`，状态是被打断 | 停下了 |
| 组长第二轮的固定格式输出 | 验收 |
| `thread/tokenUsage/updated` | 用量，记下来，不显示 |

没列出来的一律不推。Codex 的思考过程不显示也不保存。

**打断和引导**

| 人点了什么 | 后端做什么 |
| --- | --- |
| 打断 | `turn.interrupt()`，状态改成“停下了” |
| 没停的时候插话 | `turn.steer(原话)`，接着当前这一轮 |
| 停着的时候插话 | 同一个会话再开一轮，把原话给它 |
| 接着做 | 同一个会话再开一轮：“不改什么，从停下的地方继续” |
| 后端重启以后 | 用存下的会话编号 `thread_resume(...)`。接不上就标“没做成”，不能一直转圈 |

插话之前，后端先拿原话对锚点和红线。对不上的不转给 Codex，直接回一句原因。

## 5. 工具和批准

后端开一个 MCP 服务，工具名照[架构与交接](ScienceFlow_架构与交接.md)第 5.2 节，一个都不改。建议用官方的 Python 包 `mcp`。

- 每趟活发一张**临时通行证**，放在请求头里。工具收到调用，凭它知道是哪趟活、哪个 Bot、在给谁干活，再决定给不给。
- **权限在工具里再查一遍。** `enabled_tools` 只是第一道，不能只靠它。
- 要批准的事这样做：
  1. Codex 调用 `send_message` 之类的工具。
  2. 工具发现没有批准记录，生成一张批准卡片，返回“等乙批准”。
  3. Codex 这一轮就此结束，不要挂着干等。
  4. 乙点了批准，由**后端自己**执行这个动作，再给组长开新的一轮，告诉它结果。
- 没批准的结果，`read_table` 对别人的 Bot 只返回“等乙批准回传”，数字一个都不给。

## 6. 正文和数字

- 写作 Bot 用 `output_schema` 规定格式：正文是一段一段的，遇到数字只能写引用，比如 `{"ref": "t2.b"}`，不能写数字本身。
- 后端把引用换成真的数字。引用不存在，或者文字里混进了裸数字，就退回重写。
- 统计 Bot 只能调用统计工具，算数的是代码，不是模型。
- 三条红线由代码检查，模型说“通过”不算。

## 7. 先把它关好

Codex 本来是写代码用的，默认能运行命令、读文件、上网。这里全部关掉，只留我们的工具。

| 设置 | 值 | 为什么 |
| --- | --- | --- |
| `CODEX_HOME` | 仓库外面的专用目录 | 不然会读到开发者自己的 Codex 设置、插件和登录 |
| `cwd` | 一个空文件夹 | 看不到项目文件 |
| `sandbox` | `read_only` | 不能写文件 |
| `approval_mode` | `deny_all` | 要越权的一律拒绝，不会卡住等人点 |
| `features.shell_tool`、`features.unified_exec` | `false` | 不能运行命令 |
| `features.multi_agent` | `false` | 子 Agent 由后端派 |
| `features.apps`、`features.plugins`、`features.memories` | `false` | 不用它自带的插件和记忆 |
| `web_search` | `"disabled"` | 查文献走我们自己的工具 |
| `project_doc_max_bytes` | `0` | 不读 `AGENTS.md` |

**登录和花费**

- 每个人在自己电脑上开发，可以用自己的 ChatGPT 登录。
- 三个人共用一个后端时用 API key，按用量收费。官方建议程序调用用 API key，也写明不要在公开环境里开放 Codex。
- 密钥只放环境变量，不进仓库、日志和报错。在 OpenAI 后台设好每月上限。
- 一趟活设上限：最长时间、最多几轮、最多多少用量。到了就停，写明缺什么。

**隐私**

- 给模型的内容会发到 OpenAI。原始面板数据不发，只给算好的结果。用之前要让张老师、甲、乙都知道。
- 私下的聊天和没公开的想法，只能进本人自己的会话，不能进别的 Bot 的任务单。
- Codex 会把会话存在 `CODEX_HOME` 里，里面有原话。这个目录只有后端能读，“一键重来”时一起清掉。私下聊天用 `ephemeral=True`，不让它存。

## 8. 代码放哪里

```text
backend/agents/
  runner.py      统一的样子：start、say、stop、resume，吐出我们的事件
  replay.py      录制回放。默认用它，测试和 CI 也用它
  codex.py       用 openai-codex 实现同样的四个方法
  events.py      把 Codex 的事件翻译成我们的
  prompts.py     拼 soul.md、workflow.md、记忆、任务单
  schemas/       安排、验收、正文的输出格式
backend/mcp/     7 组工具，和通行证检查
```

用环境变量切换：`SF_AGENT=replay`（默认）或 `SF_AGENT=codex`。模型名也放环境变量，不写死。

**录制可以自动得到**：Codex 跑成功一次，把翻译后的事件存成文件，就能给 `replay.py` 放。汇报前用这个办法录一份最好的，断网也能演。

示意代码，**没有跑过**：

```python
from openai_codex import ApprovalMode, Sandbox

LOCK = {
    "web_search": "disabled",
    "project_doc_max_bytes": 0,
    "features": {k: False for k in ("shell_tool", "unified_exec", "multi_agent", "apps", "plugins", "memories")},
}

class CodexRunner:
    async def start(self, job):
        """job：哪趟活、哪个 Bot、第几个子 Agent、任务单、能用的工具、通行证"""
        thread = await self.codex.thread_start(
            cwd=job.empty_dir,
            sandbox=Sandbox.read_only,
            approval_mode=ApprovalMode.deny_all,
            model=self.model,
            developer_instructions=job.instructions,
            config={**LOCK, "mcp_servers": {"scienceflow": {
                "url": self.mcp_url,
                "http_headers": {"Authorization": f"Bearer {job.token}"},
                "enabled_tools": job.tools,
                "default_tools_approval_mode": "approve",
            }}},
        )
        self.save_thread_id(job, thread.id)
        turn = await thread.turn(job.task, output_schema=job.schema)
        self.live[job.key] = turn
        async for raw in turn.stream():
            if event := translate(job, raw):
                await self.emit(event)

    async def stop(self, key):
        await self.live[key].interrupt()

    async def say(self, key, words):
        await self.live[key].steer(words)
```

## 9. 按什么顺序做

先把 PR #11 的后端接到新前端，见[架构与交接](ScienceFlow_架构与交接.md)第 6、8 节。然后：

1. **先试四件事**，每件写个几十行的小脚本，通了再往下：
   - 按第 7 节关好以后，让它“列出当前文件夹”，确认真的做不到。
   - 通过 `config` 给单个会话挂我们的 MCP，`enabled_tools` 和请求头都生效。
   - `deny_all` 时，我们自己的 MCP 工具还能正常调用，不会被一起拒绝。`default_tools_approval_mode` 该填什么，以试出来的为准。
   - 打断、插话、关掉程序再 `thread_resume`，都和第 4 节说的一样。
2. 写 `runner.py` 和 `replay.py`，把现在的录制接进来。这时前端应该和原来一模一样。
3. 写 `codex.py`，只接**写作 Bot**，自己做、不派人，走通“甲说一句，写出初稿”。
4. 加子 Agent：查规范、查文献、读统计表，同时开三个副聊天。
5. 加打断和引导。
6. 接统计 Bot 和批准。
7. 总管、检查、把关最后接。检查 Bot 主要是代码，不一定要用模型。

时间不够就停在能用的那一步，后面的 Bot 继续用录制。**12 月 23 日晚上之后不再加功能。**

## 10. 怎么算做好

- [ ] `SF_AGENT=replay` 时，前端所有测试照样通过，不需要密钥，也不联网。
- [ ] `SF_AGENT=codex` 时，甲说一句录制里没有的要求，能写出正文，每个数字都点得开出处。
- [ ] 三个副聊天同时出现，谁先做完谁先交活。
- [ ] 乙打断“换样本”，另外两组照做；乙说了怎么改，结果真的跟着变。
- [ ] 让 Bot 去读文件、运行命令、上网，都做不到。
- [ ] 乙没批准回传前，在甲能看到的每个地方都搜不到拐点的数字。
- [ ] 用乙和张老师的身份，查不到甲的私人想法；给模型的任务单里也没有。
- [ ] 中途关掉后端再开，没做完的要么接着做，要么写明没做成。
- [ ] 拔掉网线，自动换成录制，界面上写明了。
- [ ] 仓库、日志、报错里搜不到密钥。

## 资料

- [Codex 仓库](https://github.com/openai/codex)
- [Python SDK 说明](https://github.com/openai/codex/tree/main/sdk/python)，[接口清单](https://github.com/openai/codex/blob/main/sdk/python/docs/api-reference.md)，[打断和插话的例子](https://github.com/openai/codex/tree/main/sdk/python/examples/14_turn_controls)
- [app-server 协议](https://developers.openai.com/codex/app-server)，[登录方式](https://developers.openai.com/codex/auth)，[命令行自动化](https://developers.openai.com/codex/noninteractive)
- [MCP 官方 Python 包](https://github.com/modelcontextprotocol/python-sdk)

Codex 更新很快，装的时候把版本号固定下来。升级前先把第 9 节的四个小脚本再跑一遍。
