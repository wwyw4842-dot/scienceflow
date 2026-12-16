# ScienceFlow Agent 桥接方案

给做后端的队员。讲怎么让五个 Bot 真的动起来：后端用 **ACP** 这个开放协议去指挥 Codex。

先看[架构与交接](ScienceFlow_架构与交接.md)，每个功能的验收标准在[后端功能需求](ScienceFlow_后端功能需求_给队员.md)。这份只写方案，**代码由你们写，里面的示意代码没有跑过**。资料是 2026 年 12 月 15 日查的。

## 1. 用什么

ACP（Agent Client Protocol）是一套公开的协议，规定一个程序怎么指挥 Agent：开会话、发任务、收进度、打断、问权限。三样东西接起来就行，全是 Apache-2.0：

| 谁 | 用哪个 | 干什么 |
| --- | --- | --- |
| 我们的后端 | `agent-client-protocol`，官方 Python 包，1.1 版，要 Python 3.10 以上 | 发任务、收进度 |
| 适配器 | `@agentclientprotocol/codex-acp`，2.16 版，要装 Node | 把 ACP 翻译给 Codex |
| 干活的 | Codex，适配器会自动带上 | 真正做事 |

后端启动适配器，两边走标准输入输出，不开端口。

**为什么用 ACP，不直接连 Codex**

| | 走 ACP | 直接用 Codex 的 Python SDK |
| --- | --- | --- |
| 换成 Claude、Gemini、OpenCode | 换一条启动命令，再补少量差异 | 整层重写 |
| 插话 | 有，但还是扩展功能，没进正式标准 | 正式功能 |
| 规定输出格式 | 没有，用工具来交结果，见第 5 节 | 有 |
| 要装什么 | Python 加 Node | 只要 Python |

我们选 ACP，因为不想绑死一家。第 9 节第 1 步要是试不通，退回直接用 Codex 的 Python SDK（`openai-codex`），桥的其他部分不用改。

Orca 接 Antigravity、Gemini、Grok、OpenCode、Goose 等二十几个 Agent，用的就是 ACP。它接 Codex 和 Claude 是各自直连的，没有走 ACP，所以 Codex 这条线要我们自己试过才算数。它给每个 Agent 都写了一小份差异处理，说明换 Agent 不是完全不用改。

**用 ACP 的第 1 版，不用第 2 版。** 第 2 版还在预览。

## 2. 整体怎么接

```mermaid
flowchart LR
  UI[前端] -->|动作| API[后端 server.py]
  API --> ST[(课题状态 SQLite)]
  API --> BR[桥 backend/agents]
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
4. **没有 Agent 也能演示。** 断网、没密钥、超时，自动换成录制，界面上写明。

## 3. 对应关系

| 我们的 | ACP 的 |
| --- | --- |
| 一趟活里的组长 | 一个会话，`session/new` |
| 一个子 Agent，也就是一个副聊天 | 另开一个会话 |
| 组长交代一次、子 Agent 做一次 | 一轮，`session/prompt` |
| `soul.md`、`workflow.md`、看得到的记忆 | 开会话时的 `systemPrompt`，方式填 `append` |
| 任务单 | 这一轮的输入 |
| 7 个 MCP | 开会话时的 `mcpServers`，类型 `http`，请求头里放通行证 |
| 技能和规范 | 通过 `search_skills` 工具去查，好记下用了哪条、让位了哪条 |

**子 Agent 由后端来派，不用 Codex 自带的多 Agent 功能。** 因为每个子 Agent 都要有自己的副聊天，能单独打断，最多同时 4 个，而且没批准的结果不能露出来。这些都要后端管得住。

一趟活这样走：

1. 组长会话第一轮：看任务，调用 `dispatch` 交出安排，包括自己做还是派人、派几个、每个做什么、怎样算做好。
2. 后端检查安排：不超过 4 个，工具在这个 Bot 的权限里。不合格，工具直接返回原因，让它重排。
3. 后端同时开几个子 Agent 会话，各做各的。
4. 子 Agent 交活，后端把结果给组长。组长第二轮调用 `merge_results` 验收：收下，或退回并写原因。同一件事最多 3 次。
5. 组长第三轮收尾，交出成果。后端过完正文检查，才写进课题状态。

## 4. 事件怎么变成副聊天

对应需求第 22 条。桥把 ACP 的消息翻译成我们的，编好号存进数据库，再推给前端。

| ACP 这边 | 变成我们的 |
| --- | --- |
| 给组长发出第一轮 | 开始 |
| 组长调用 `dispatch` | 定下安排 |
| 给子 Agent 发出第一轮 | 派出，左边弹出副聊天 |
| `session/update` 里的 `tool_call` | 这一步开始 |
| `session/update` 里的 `tool_call_update`，状态 `completed` 或 `failed` | 这一步做完，或没做成 |
| 这一轮返回 `end_turn` | 交活 |
| 这一轮返回 `cancelled` | 停下了 |
| 这一轮返回别的，或报错 | 没做成，带原因 |
| 组长调用 `merge_results` | 验收 |
| `usage_update` | 用量，记下来，不显示 |

- **“用了什么工具、查了什么、得到什么、来自哪里”以我们的工具自己记的为准。** 工具是我们写的，它最清楚。ACP 那边只用来知道什么时候开始、什么时候结束。
- 思考过程（`agent_thought_chunk`）不显示也不保存。没列出来的一律不推。

**打断和引导**

| 人点了什么 | 后端做什么 |
| --- | --- |
| 打断 | `session/cancel`，等这一轮返回 `cancelled`，状态改成“停下了” |
| 没停的时候插话 | `_session/steering`，带上 `idleBehavior: "promptRequired"` |
| 停着的时候插话 | 同一个会话再发一轮，把原话给它 |
| 接着做 | 同一个会话再发一轮：“不改什么，从停下的地方继续” |
| 后端重启以后 | 用存下的会话编号 `session/resume`，系统提示和 MCP 要重新带上。接不上就标“没做成”，不能一直转圈 |

插话返回 `promptRequired`，说明它刚好做完了，把这句话当成新的一轮再发。

插话之前，后端先拿原话对锚点和红线。对不上的不转给 Agent，直接回一句原因。

## 5. 工具和批准

后端开一个 MCP 服务，工具名照[架构与交接](ScienceFlow_架构与交接.md)第 5.2 节，一个都不改。建议用官方的 Python 包 `mcp`。

- 每趟活发一张**临时通行证**，放在请求头里。工具凭它知道是哪趟活、哪个 Bot、在给谁干活。
- **只列出这个 Bot 能用的工具，调用时再查一遍权限。** 两道都要有。
- 要批准的事这样做：
  1. Agent 调用 `send_message` 之类的工具。
  2. 工具发现没有批准记录，生成一张批准卡片，返回“等乙批准”。
  3. Agent 这一轮就此结束，不要挂着干等。
  4. 乙点了批准，由**后端自己**执行这个动作，再给组长开新的一轮，告诉它结果。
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

启动适配器时给的环境变量：

| 变量 | 值 | 为什么 |
| --- | --- | --- |
| `CODEX_HOME` | 仓库外面的专用目录 | 不然会读到开发者自己的 Codex 设置、插件和登录 |
| `INITIAL_AGENT_MODE` | `read-only` | 不能写文件 |
| `CODEX_CONFIG` | 下面这段 JSON | 关掉自带的功能 |

```json
{
  "web_search": "disabled",
  "project_doc_max_bytes": 0,
  "features": {
    "shell_tool": false, "unified_exec": false, "multi_agent": false,
    "apps": false, "plugins": false, "memories": false
  }
}
```

另外：

- 会话的 `cwd` 给一个空文件夹，里面什么都没有。
- 连接时不声明“能读写文件”“能开终端”，它来要也一律拒绝。
- 它来问权限（`session/request_permission`）时，只放行我们自己的 MCP 工具，其他一律拒绝。不能不回，不然会卡住。

**登录和花费**

- 走官方适配器和官方登录，我们不碰、不存、不转发任何人的登录凭证。
- 每个人在自己电脑上开发，可以用自己的 ChatGPT 登录。
- 三个人共用一个后端时用 API key，按用量收费。官方建议程序调用用 API key，也写明不要在公开环境里开放 Codex。
- **ACP 只管怎么说话，不管账号规则。** 能不能用订阅账号、能不能共用，仍然看各家自己的条款。换别的 Agent 时要重新看一遍。
- 密钥只放环境变量，不进仓库、日志和报错。在 OpenAI 后台设好每月上限。
- 一趟活设上限：最长时间、最多几轮、最多多少用量。到了就停，写明缺什么。

**隐私**

- 给模型的内容会发到 OpenAI。原始面板数据不发，只给算好的结果。用之前要让张老师、甲、乙都知道。
- 私下的聊天和没公开的想法，只能进本人自己的会话，不能进别的 Bot 的任务单。
- Codex 会把会话存在 `CODEX_HOME` 里，里面有原话。这个目录只有后端能读，“一键重来”时一起清掉。

## 8. 代码放哪里

```text
backend/agents/
  runner.py      统一的样子：start、say、stop、resume，吐出我们的事件
  replay.py      录制回放。默认用它，测试和 CI 也用它
  acp.py         用 ACP 实现同样的四个方法
  events.py      把 ACP 的消息翻译成我们的
  prompts.py     拼 soul.md、workflow.md、记忆、任务单
backend/mcp/     7 组工具、3 个交结果的工具、通行证检查
```

用环境变量切换：

| 变量 | 例子 |
| --- | --- |
| `SF_AGENT` | `replay`（默认）或 `acp` |
| `SF_ACP_COMMAND` | `npx -y @agentclientprotocol/codex-acp@2.16.0` |
| `SF_MODEL` | 模型名，不写死在代码里 |

**录制可以自动得到**：真跑成功一次，把翻译后的事件存成文件，就能给 `replay.py` 放。汇报前用这个办法录一份最好的，断网也能演。

示意代码，**没有跑过**：

```python
from acp import PROTOCOL_VERSION, Client, spawn_agent_process
from acp.schema import HttpHeader, HttpMcpServer, SystemPrompt, TextContentBlock

text = lambda words: [TextContentBlock(type="text", text=words)]

class Bridge(Client):
    """Agent 发来的东西都到这里"""
    async def session_update(self, session_id, update, **_):
        if event := translate(self.jobs[session_id], update):
            await self.emit(event)

    async def request_permission(self, session_id, tool_call, options, **_):
        return allow_once(options) if is_ours(tool_call) else reject(options)

class AcpRunner:
    async def run(self):
        async with spawn_agent_process(self.bridge, *self.command, env=self.locked_env) as (conn, _):
            self.conn = conn
            await conn.initialize(protocol_version=PROTOCOL_VERSION)
            await self.until_closed()

    async def start(self, job):
        """job：哪趟活、哪个 Bot、第几个子 Agent、任务单、通行证"""
        session = await self.conn.new_session(
            cwd=job.empty_dir,
            system_prompt=SystemPrompt(mode="append", content=text(job.instructions)),
            mcp_servers=[HttpMcpServer(
                name="scienceflow", url=self.mcp_url,
                headers=[HttpHeader(name="Authorization", value=f"Bearer {job.token}")],
            )],
        )
        self.remember(job, session.session_id)
        done = await self.conn.prompt(session_id=session.session_id, prompt=text(job.task))
        await self.finish(job, done.stop_reason)

    async def stop(self, session_id):
        await self.conn.cancel(session_id=session_id)

    async def say(self, session_id, words):
        # 这个包会自动在前面加下划线，实际发出去的是 _session/steering
        return await self.conn.ext_method("session/steering", {
            "sessionId": session_id,
            "prompt": [{"type": "text", "text": words}],
            "_meta": {"steering": {"idleBehavior": "promptRequired"}},
        })
```

## 9. 按什么顺序做

先把 PR #11 的后端接到新前端，见[架构与交接](ScienceFlow_架构与交接.md)第 6、8 节。然后：

1. **先试五件事**，每件写个几十行的小脚本，通了再往下：
   - 后端启动 `codex-acp`，开一个会话，问一句答一句。
   - 按第 7 节关好以后，让它“列出当前文件夹”“打开一个网页”，确认真的做不到。
   - 单个会话挂上我们的 MCP，请求头里的通行证能收到，而且两个会话互不串。
   - 打断、没停时插话、停着时插话，都和第 4 节说的一样。
   - 关掉程序再 `session/resume`，它还记得前面做过什么。
2. 写 `runner.py` 和 `replay.py`，把现在的录制接进来。这时前端应该和原来一模一样。
3. 写 `acp.py`，只接**写作 Bot**，自己做、不派人，走通“甲说一句，写出初稿”。
4. 加子 Agent：查规范、查文献、读统计表，同时开三个副聊天。
5. 加打断和引导。
6. 接统计 Bot 和批准。
7. 总管、检查、把关最后接。检查 Bot 主要是代码，不一定要用模型。

时间不够就停在能用的那一步，后面的 Bot 继续用录制。**12 月 23 日晚上之后不再加功能。**

## 10. 怎么算做好

- [ ] `SF_AGENT=replay` 时，前端所有测试照样通过，不需要密钥，也不联网。
- [ ] `SF_AGENT=acp` 时，甲说一句录制里没有的要求，能写出正文，每个数字都点得开出处。
- [ ] 三个副聊天同时出现，谁先做完谁先交活。
- [ ] 乙打断“换样本”，另外两组照做；乙说了怎么改，结果真的跟着变。
- [ ] 让 Bot 去读文件、运行命令、上网，都做不到。
- [ ] 乙没批准回传前，在甲能看到的每个地方都搜不到拐点的数字。
- [ ] 用乙和张老师的身份，查不到甲的私人想法；给模型的任务单里也没有。
- [ ] 中途关掉后端再开，没做完的要么接着做，要么写明没做成。
- [ ] 拔掉网线，自动换成录制，界面上写明了。
- [ ] 仓库、日志、报错里搜不到密钥和登录凭证。

## 资料

- [ACP 协议说明](https://agentclientprotocol.com/)，[第 1 版开会话](https://agentclientprotocol.com/protocol/v1/session-setup)，[一轮怎么走](https://agentclientprotocol.com/protocol/v1/prompt-turn)
- [ACP 的 Python 包](https://github.com/agentclientprotocol/python-sdk)，[例子](https://github.com/agentclientprotocol/python-sdk/tree/main/examples)
- [Codex 的 ACP 适配器](https://github.com/agentclientprotocol/codex-acp)，[插话](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/steering.md)，[登录](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/authentication.md)
- [Claude 的 ACP 适配器](https://github.com/agentclientprotocol/claude-agent-acp)，以后想换的时候看
- [Codex 仓库](https://github.com/openai/codex)，[登录方式](https://developers.openai.com/codex/auth)，[Python SDK](https://github.com/openai/codex/tree/main/sdk/python)（退路）
- [Orca 源码里的 ACP 部分](https://github.com/stablyai/orca/tree/main/src/main/acp)，可以参考它怎么处理各家差异
- [MCP 官方 Python 包](https://github.com/modelcontextprotocol/python-sdk)

这些包更新很快，装的时候把版本号固定下来。升级前先把第 9 节的五个小脚本再跑一遍。
