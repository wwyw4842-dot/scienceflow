---
name: scienceflow-setup
description: ScienceFlow 的 AI 自动配置与排障指南。默认以 CodeBuddy（CodeBuddy CLI）为主引擎；覆盖项目架构、全部依赖下载与安装、CodeBuddy / Codex 引擎配置、启动验证、未配置好时的逐项检查与修复、可选云端多人服务配置与测试命令。当用户要求「配置/启动/运行/排查 ScienceFlow」时使用。
---

# ScienceFlow 配置与运行 Skill（给 AI 助手）

> 目标：让 AI 助手在评审/演示电脑上，**不靠用户手工摸索**，直接完成环境检查、依赖下载、CodeBuddy 安装、启动、配置与验证；遇到问题时能按明确清单定位并修复。

---

## 0. 先把项目讲透（架构、目录与运行方式）

ScienceFlow 是面向科研课题组的**权限隔离 + 多 Agent 拓扑编排协同工作台**，由本机工作台和可选的课题组云端两部分组成：

| 部分 | 目录 | 作用 |
| --- | --- | --- |
| **一键启动入口** | `start.py`、`启动.command`、`启动.bat` | 创建 `.venv`、安装依赖、构建前端、启动本机服务；默认引擎为 **CodeBuddy** |
| **本机后端** | `backend/agents/` | 本机 HTTP/SSE 服务（`page.py`，默认端口 `8766`）、ACP 协议桥（`codex.py`，连 CodeBuddy / Codex）、多 Bot 调度（`crew.py` / `desk.py`）、会话与安全（`lock.py` / `keys.py`） |
| **科研工具与技能** | `backend/tools/`、`backend/skills/` | 36 个科研 MCP 工具、Python 统计/绘图执行环境（`lab.py`）与 6 个预置科研技能 |
| **前端工作台** | `frontend/` | React + Vite 单页应用，构建产物在 `frontend/dist/`；包含对话、研究地图、过程追溯、资料库与账号成员页 |
| **可选云端多人服务** | `services/`、`server.py` | `gateway`(8800) / `auth`(8801) / `vault`(8802) / `files`(8803) / `relay`(8804) 五个独立微服务，用于登录、共享文件、消息与加密保存 Key |
| **预置演示数据** | `backend/recordings/`、`frontend/src/replay/` | 未配置模型/未登录时自动回放录制内容，保证离线也能完整演示界面流程 |
| **本机配置与状态** | `~/.scienceflow/`（`SF_CODEX_HOME` 可改其根部） | 网关 Key / 地址（`people/<成员>/api_key.json`）、会话与隔离目录；**不写入仓库**。CodeBuddy 官方账号登录态可能在 `~/.codebuddy` 或系统认证目录 |
| **测试** | `tests/`、`services/auth/tests/`、`frontend/tests/`、`frontend/e2e/` | 后端、服务与前端单测 / 类型检查 / 构建 / E2E |

**核心设计要点（方便 AI 向用户解释）：**
- **端云分工与隐私边界**：每个成员的 Agent 在本人电脑本地沙箱运行，私下对话与 API Key 不上传；可选云端只做认人、共享文件、消息与加密保管 Key，五个服务各自独立进程/数据，权限在 `services/common/identity.py` 统一定义。
- **单 Bot 三档案**：每个预置/自建 Bot 维护 `soul.md`（性格与规范）、`memory.md`（专属记忆）、`permissions.md`（权限与红线），人类可直接阅读修改。
- **多 Agent 拓扑编排**：`Orchestrator` 按任务实时编排串行/并行/混合子任务；用户可随时打断、插话纠偏；遵循「能不挡就不挡」的非阻断协作原则。
- **科研工具链**：`backend/tools/` 提供 36 个科研 MCP 工具，`backend/skills/` 内置 6 个科研技能（统计、复现、文献、绘图、算力、仪器）；分析产出 `manifest.json` 与可回链图表。
- **单一状态来源**：前端 `frontend/src/domain/` 从后端 `AppState` 推导聊天、研究地图、记忆、任务与追溯，不各存一份；无网络、未安装引擎或未配置模型时可回退到内置录制回放。

**核心数据流：**

```text
浏览器前端 (frontend/dist)
  └─> 本机服务 backend/agents/page.py (127.0.0.1:8766)
        ├─> Desk / Crew：多 Bot 调度（Orchestrator / Writer / Analyst / Verifier / Gate）
        ├─> Codex / CodeBuddy 引擎（ACP 协议，默认 CodeBuddy；无配置时回退 Replay 录制）
        ├─> 科研 MCP 工具 / 技能 / 本机工作文件夹
        └─> 可选：backend/team/ 连接课题组云端 services/（登录同步、共享资料与消息）
```

**重要事实：**
- 第三方参考源码目录 `codex/` 不是运行必需：若使用不含 `codex/` 的精简代码包，**`start.py` 已做存在性判断**，默认 CodeBuddy 不受影响；切到 Codex 时会自动通过 `npx -y @agentclientprotocol/codex-acp@2.16.1` 调用官方 ACP 适配器（完整仓库也可使用内置 `codex/acp` 构建产物）。
- 本仓库与代码包都**不需要 `.env` 文件**，内含文件不含任何真实密钥、账号、数据库或本地运行记录。
- 未安装 CodeBuddy CLI（或设置 `SF_AGENT=replay`）时自动使用内置录制回放（顶部显示「演示版」/ 状态卡「只放录好的」）；已安装 CLI 但未登录/未填 Key 时顶部显示「没登录」并提供「登录 CodeBuddy」按钮；只有安装 CLI 并完成登录或 Key 配置后才显示「已接 CodeBuddy」并真正调用模型。
- 五席预置 Bot：`main` = Orchestrator（总管）、`write` = Writer（写稿）、`stat` = Analyst（分析）、`check` = Verifier（核查）、`gate` = Gate（定稿门禁）；每个 Bot 有 `soul.md` / `memory.md` / `permissions.md` 等人类可读档案。
- 产品内「张老师 / 甲 / 乙」是演示角色名；`pi`=张老师（导师）、`jia`=甲、`yi`=乙。

---

## 1. 依赖与下载清单

### 1.1 运行环境（必须）

| 依赖 | 要求 | 检查命令 |
| --- | --- | --- |
| **Python** | 3.11 及以上（推荐 3.11 / 3.12） | `python3 --version` |
| **Node.js** | 22 及以上（自带 `npm` / `npx`） | `node --version && npm --version && npx --version` |
| **网络** | 首次安装必需；真实模型调用每次都需要 | 安装 Python/前端依赖；Codex 适配器首次 `npx` 下载；调用 CodeBuddy/Codex 模型 |

### 1.2 Python / 前端依赖（`start.py` 会自动安装，通常无需手工操作）

| 文件 / 位置 | 内容 | 用途 |
| --- | --- | --- |
| `backend/agents/requirements.txt` | `agent-client-protocol==1.1.0`、`mcp==2.3.0` | ACP 协议桥与 MCP 工具服务 |
| `backend/agents/requirements-lab.txt` | `pandas>=2.3`、`scipy>=1.14`、`scikit-learn>=1.7`、`statsmodels>=0.14.5`、`linearmodels>=6.1`、`matplotlib>=3.10`、`seaborn>=0.13`、`pyarrow>=18.0`、`duckdb>=1.1`、`openpyxl>=3.1`、`pypdf>=6.0`、`python-docx>=1.2` | 科研数据分析、统计建模与出版级绘图 |
| `services/requirements.txt` | `argon2-cffi==25.1.0`、`cryptography==51.0.1`、`httpx==0.29.0`、`PyJWT==2.15.1`、`starlette==1.10.0`、`uvicorn==0.58.0` | 可选云端五微服务（`server.py` 会自动安装） |
| `frontend/package.json` + `package-lock.json` | React 19、Vite、TypeScript、Vitest、Playwright 等 | 前端界面与测试；`start.py` 自动执行 `npm ci` 与 `vite build` |

手工安装（仅在需要单独调试时）：

```bash
python3 -m pip install -r backend/agents/requirements.txt -r backend/agents/requirements-lab.txt -r services/requirements.txt
cd frontend && npm ci && cd ..
```

### 1.3 默认引擎：CodeBuddy CLI（**必须安装并登录或配置 Key，才能真跑**）

| 项目 | 说明 |
| --- | --- |
| **官方下载页** | <https://www.codebuddy.ai/cli>（UI 中「官网下载」按钮指向此地址；国内站点 <https://www.codebuddy.cn/cli/> 同样可用） |
| **官方安装文档** | <https://www.codebuddy.ai/docs/zh/cli/installation>（官方文档中亦称 WorkBuddy Code CLI；npm 包名与 `codebuddy` 命令不变） |
| **npm 安装命令（推荐）** | `npm install -g @tencent-ai/codebuddy-code` |
| **验证安装** | `command -v codebuddy && codebuddy --version` |
| **界面一键安装** | 启动后打开 `http://127.0.0.1:8766` → 右上角头像 →「账号和成员」→ CodeBuddy 页签 → 点击「一键安装」或「复制安装命令」/「官网下载」 |
| **原生二进制安装（Beta，可选）** | macOS/Linux：`curl -fsSL https://www.codebuddy.cn/cli/install.sh \| bash`；Windows PowerShell：`irm https://www.codebuddy.cn/cli/install.ps1 \| iex` |
| **重要顺序** | **只填 `CODEBUDDY_API_KEY` 但没安装 CodeBuddy CLI 仍会回退 `replay`**（后端先检查 CLI 是否存在）；必须先装 CLI，再登录或填 Key |
| **登录 / Key** | 安装后刷新「账号和成员」，页面上方 CodeBuddy 状态卡显示「没登录」时点击 **「登录 CodeBuddy」** 走官方账号登录；或在 CodeBuddy 页签填写 `CODEBUDDY_API_KEY`（可选 `CODEBUDDY_BASE_URL`、`SF_MODEL`） |
| **自定义路径** | 若 CLI 不在默认 PATH（`npm` 全局 bin），可用 `SF_CODEBUDDY_COMMAND` 指定可执行文件路径 |

> 本项目默认 `SF_AGENT=codebuddy`（由 `start.py` 设置）。未安装 CodeBuddy CLI 时程序**不会崩溃**，界面会自动退回内置录制回放（显示「演示版」）。

### 1.4 可选引擎：Codex（用户明确要求时才需配置）

| 项目 | 说明 |
| --- | --- |
| **启用方式** | 启动前设置 `SF_AGENT=codex`（或在界面「账号和成员」→ Codex 页签点「改用 Codex」） |
| **Adapter** | 无需手动常驻安装；首次调用自动执行 `npx -y @agentclientprotocol/codex-acp@2.16.1`（需 Node/npx 与网络） |
| **认证方式** | 界面点击「用 ChatGPT 登录」走账号登录；或设置 `CODEX_API_KEY`（**本项目不读取 `OPENAI_API_KEY`**） |
| **可选变量** | `CODEX_API_KEY`、`OPENAI_BASE_URL`、`SF_MODEL` |

---

## 2. 需要检查哪些配置

| 配置项 | 默认值 | 位置 / 说明 | 检查方法 |
| --- | --- | --- | --- |
| `SF_AGENT` | `codebuddy`（由 `start.py` 注入） | 启动环境变量；可取 `codebuddy` / `codex` / `replay` | `echo "$SF_AGENT"`；`science status --json` 看 `activeEngine` |
| **成员已保存引擎** | 未设置则跟随默认 | `~/.scienceflow/people/<成员>/api_key.json` 的 `agent` 字段（界面点过「改用 Codex/CodeBuddy」会写入，**优先级高于默认 `SF_AGENT`**） | `science key status --as pi --json` 看 `active` |
| `SF_PORT` | `8766` | 本机工作台端口 | `curl -fsS http://127.0.0.1:8766/api/hello?as=pi` |
| `CODEBUDDY_API_KEY` | 无 | CodeBuddy 引擎 Key（环境变量优先于界面保存） | `science key status --as pi --json` 看 `codebuddy.env` / `tail` |
| `CODEBUDDY_BASE_URL` | CodeBuddy 官方默认服务 | 可选自定义网关请求地址（不要带 `/chat/completions` 等后缀） | 同上，看 `codebuddy.url` |
| `CODEBUDDY_MODEL` | 无 | CodeBuddy 专用模型名（`SF_MODEL` 优先于它） | 看 `codebuddy.model` |
| `CODEX_API_KEY` | 无 | Codex 引擎 Key（不是 `OPENAI_API_KEY`） | 看 `codex.env` / `tail` |
| `OPENAI_BASE_URL` | 官方 OpenAI | Codex / OpenAI 兼容网关地址 | 看 `codex.url` |
| `SF_MODEL` | 自动识别 | 两种引擎通用模型覆盖（CodeBuddy 下 `SF_MODEL` 优先于 `CODEBUDDY_MODEL`） | 看 `codebuddy.model` / `codex.model`；`science model list --json` |
| `SF_CODEX_HOME` | `~/.scienceflow/codex` | 隔离配置、会话与登录态目录根，同时影响 Codex 与 CodeBuddy 隔离目录 | `ls -la ~/.scienceflow` |
| `SF_CODEBUDDY_COMMAND` | 自动探测 PATH | 指定 CodeBuddy CLI 可执行文件路径 | `command -v codebuddy` |
| `SF_ACP_COMMAND` | 自动使用 npx 官方适配器 | 自定义 Codex ACP 启动命令（高级选项） | 一般不需要 |
| `SF_RECORD` | 未设置 | 设为 `1` 时把真实运行录成 `recordings/`（开发调试） | 一般不需要 |
| `SF_FAKE_PASSWORD` | 无 | 仅 `server.py` 试用模式监听非本机地址时必填；三人共用该密码 | `python3 server.py --host 0.0.0.0` 是否报错 |
| `SF_GROUP_ID` / `SF_SERVER_DATA` | `local` / `~/.scienceflow-server` | 仅云端服务；`--auth real` 首次初始化时绑定 | 启动日志 / `curl http://127.0.0.1:8800/health` |
| `SF_VAULT_KEY` | 自动生成 `vault.key` | 仅云端 `vault` 服务使用的 base64 32 字节主密钥 | `services/vault/main.py` 或数据目录 |
| `SF_MAX_FILE_MB` | `200` | **仅云端 `services/files` 生效**；本机 `/api/files` 固定 200MB | 云端上传超限时检查 |
| `SF_GROUPS` | `local → server.txt 或 http://127.0.0.1:8800` | **客户端**可信网关映射 JSON（格式 `{"local":"http://127.0.0.1:8800"}`）；UI 不填网关 URL | 启动本机客户端前设置 |

**配置优先级与生效规则（源码实际行为）：**
1. 同一引擎下，**环境变量优先于界面保存值**（Key / Base URL / Model 都是如此；设置了对应环境变量后界面也无法覆盖该字段）。
2. 成员在 `~/.scienceflow/people/<成员>/api_key.json` 保存过 `agent` 时，`active_agent()` 优先用该值；全新机器没有该文件时跟随 `SF_AGENT`（`start.py` 默认 `codebuddy`）。
3. 修改环境变量后需**重启 `start.py`**；界面保存后即时生效，无需重启。
4. `SF_AGENT` 只允许 `codebuddy` / `codex` / `replay`，非法值会让后端启动报错。
5. 本项目保存的 Key / 请求地址 / 会话在 `~/.scienceflow/`（或 `SF_CODEX_HOME` 指定目录），日志/状态只显示最后四位（`tail`）；CodeBuddy 官方账号登录态可能另保存在 `~/.codebuddy` 或系统认证目录；**绝不要在聊天回复、仓库文件或日志中输出完整 Key**。

---

## 3. 推荐自动配置流程（AI 按顺序执行）

### 第 1 步：环境预检
```bash
python3 --version
node --version && npm --version && npx --version
```
- Python < 3.11 → 让用户安装 3.11/3.12；
- Node < 22 或无 npm/npx → 安装 Node.js 22 LTS；
- 不要跳过版本检查，否则 `start.py` 会直接退出。

### 第 2 步：安装 CodeBuddy CLI（默认引擎）
优先在**项目根目录**执行 npm 安装（或让用户在界面点「一键安装」）：
```bash
npm install -g @tencent-ai/codebuddy-code
command -v codebuddy && codebuddy --version
```
- 若 npm 网络失败：给出官方下载页 <https://www.codebuddy.ai/cli>（国内可访问 <https://www.codebuddy.cn/cli/>）与官方文档 <https://www.codebuddy.ai/docs/zh/cli/installation>，或让用户在界面「账号和成员 → CodeBuddy → 官网下载 / 复制安装命令」；
- 若 npm 全局 bin 不在 PATH：把 `npm prefix -g` 的 `bin` 加入 PATH，或用 `SF_CODEBUDDY_COMMAND=/绝对路径/codebuddy`；
- **不要为了配置 CodeBuddy 去改代码或改 `main`**，只做安装/配置操作。

### 第 3 步：启动本机工作台
在项目根目录后台启动（首次会创建 `.venv`、装 Python 依赖、`npm ci` 并构建前端，可能需要几分钟，请耐心等待日志出现「开好了」）。macOS/Linux 可如下后台运行并记录日志；Windows 请在单独终端运行 `python start.py --no-open` 或使用宿主后台任务机制：
```bash
python3 start.py --no-open > /tmp/scienceflow-start.log 2>&1 &
# 也可以另开一个终端前台运行：python3 start.py --no-open
```
- 等待服务就绪（建议最多等 5 分钟，首次安装耗时较久）：
```bash
for i in $(seq 1 60); do curl -fsS "http://127.0.0.1:8766/api/hello?as=pi" && break; sleep 5; done
```
- 期望返回类似 `{"agent":"login","engine":"codebuddy",...}`；服务已启动即成功，`agent` 表示模型认证状态（见下）。

### 第 4 步：检查配置状态（唯一权威检查入口）
优先用项目自带 CLI（`bin/science` 在 macOS/Linux；Windows 可用 `.venv\Scripts\python.exe backend\cli.py`）：
```bash
./bin/science status --as pi --json
# 若脚本没有执行权限：sh bin/science status --as pi --json
```
重点看这些字段：

| 字段 | 期望值 / 含义 |
| --- | --- |
| `running` | `true` 表示本机服务已启动；`false` 需先启动 `start.py` |
| `agentState` | `"codex"` = 已接上真实引擎（**对 CodeBuddy 也返回 codex，代表「能真跑」**）；`"login"` = 引擎已安装但没登录/没填 Key；`"replay"` = 只放录制（未装引擎/模式为 replay/引擎启动失败）；`"offline"` = 服务未运行 |
| `activeEngine` | 应为 `"codebuddy"`（默认）；若为 `"codex"` 说明被成员已保存配置（`api_key.json` 的 `agent`）或环境变量 `SF_AGENT=codex` 切走了 |
| `panel.codebuddy.installed` | `true` 表示检测到 CodeBuddy CLI；`false` 时看 `panel.codebuddy.downloadUrl` 与 `panel.codebuddy.installCmd` |
| `panel.codebuddy.set` / `tail` / `env` | Key 是否已配置、最后四位、是否来自环境变量 |
| `panel.codebuddy.url` / `model` | 可选自定义网关与模型 |

也可以用 HTTP 直接检查：
```bash
curl -fsS "http://127.0.0.1:8766/api/hello?as=pi"
curl -fsS -H "x-sf-providers: 1" "http://127.0.0.1:8766/api/key?as=pi"
```

> 注意：服务未启动时 `./bin/science status` 走本地离线模式，反映的是当前 shell 环境的 `SF_AGENT`（未导出时可能显示 codex），**不代表 `start.py` 的默认配置**；请先启动本机服务再检查，或显式带上 `SF_AGENT=codebuddy`。

### 第 5 步：把认证配置好（让 `agentState` 变成 `"codex"`）
**方式 A：界面配置（推荐给人工/评委，无需重启）**
1. 打开 <http://127.0.0.1:8766>；
2. 点右上角**头像 →「账号和成员」**；
3. 在 **「我的 API key」** 卡片顶部的页签中选中 **CodeBuddy**：
   - 若未安装 CLI：页签内会显示「官网下载 / 一键安装 / 复制安装命令」；点击安装或复制命令到终端执行，安装完成后刷新页面；
   - 若已安装但未认证：页面上方 **CodeBuddy 状态卡**会显示「没登录」并出现 **「登录 CodeBuddy」** 按钮（此按钮**不在页签里**），点击走官方账号登录；
   - 也可在该页签的 Key 输入框粘贴 **API Key**，按需填写请求地址/模型，点击**保存**；
   - 若当前引擎不是 CodeBuddy（顶部显示「已接 Codex」），在 CodeBuddy 页签点 **「改用 CodeBuddy」**（该按钮仅在 CodeBuddy CLI 已安装或已保存 CodeBuddy Key 时出现；若未出现，请先安装 CLI 或先保存 Key，保存 Key 后会自动切到 CodeBuddy；未安装且未保存 Key 时输入栏选择 CodeBuddy 也不会生效）。
4. 状态文字含义：
   - 页面顶部：`演示版`（回放）/ `没登录`（已装引擎未认证）/ `已接 CodeBuddy` / `已接 Codex` / `断开了`；
   - 账号状态卡：`只放录好的`（replay）/ `没登录`（login）/ `接上了`（codex，表示真实引擎可用）。

**方式 B：环境变量配置（优先级高于界面保存，需重启 `start.py`）**
```bash
# 默认 CodeBuddy（start.py 已默认，显式写出更清晰）
export SF_AGENT=codebuddy
export CODEBUDDY_API_KEY="your-api-key"
export CODEBUDDY_BASE_URL="https://your-compatible-endpoint/v1"   # 可选，留空走 CodeBuddy 默认服务
export SF_MODEL="your-model-name"                                 # 可选
python3 start.py --no-open
```
Windows PowerShell：
```powershell
$env:SF_AGENT = "codebuddy"
$env:CODEBUDDY_API_KEY = "your-api-key"
$env:CODEBUDDY_BASE_URL = "https://your-compatible-endpoint/v1"   # 可选
$env:SF_MODEL = "your-model-name"                                 # 可选
python start.py --no-open
```

**方式 C：用项目 CLI 写入 Key（AI 自动化友好，避免 Key 出现在命令历史/进程参数里）**
```bash
printf '%s' "$MY_API_KEY" | ./bin/science key set --as pi --provider codebuddy \
  --base-url https://your-compatible-endpoint/v1 --model your-model-name --key-stdin --json
./bin/science engine set codebuddy --as pi --json
```
- 不要把 Key 写进 `README`、`SKILL.md`、`.env` 或任何仓库文件；`--key-stdin` 通过标准输入传递；
- 切换回 Codex（仅在需要时）：`export SF_AGENT=codex` 且使用 `CODEX_API_KEY`（不是 `OPENAI_API_KEY`），或界面/CLI `engine set codex`。

### 第 6 步：复核就绪
```bash
./bin/science status --as pi --json
# 期望：running=true，agentState="codex"，activeEngine="codebuddy"，panel.codebuddy.installed=true
```
如需真实模型冒烟测试（会消耗少量 API 配额，按需执行）：
```bash
./bin/science chat --as pi --bot write --text "只回复：配置成功" --json
```
（若不做真实对话测试，至少确认 `agentState` 已是 `"codex"`，而不是 `login`/`replay`。）

---

## 4. 没配置好怎么检查、怎么修（排障手册）

| 现象 | 可能原因 | 检查命令 / 修复 |
| --- | --- | --- |
| `start.py` 提示「Python 太旧」 | Python < 3.11 | `python3 --version`；安装 3.11/3.12 后重跑 |
| `start.py` 提示「还没装 Node」/「Node 太旧」 | Node < 22 或无 npm/npx | `node --version`；安装 Node 22 LTS 后重跑 |
| 首次启动卡在「第一次要装东西」或「装 Python 的包」 | 首次安装依赖较慢或网络问题 | 等几分钟；检查网络/代理；失败后直接重新执行 `python3 start.py --no-open`，日志会给出最后几行错误 |
| 端口被占用 / 打不开 `8766` | 端口冲突或服务未启动 | `curl -fsS http://127.0.0.1:8766/api/hello?as=pi`；改用 `SF_PORT=8767 python3 start.py --no-open`；确认没有旧进程占用端口 |
| 界面显示「演示版」 | 未安装 CodeBuddy CLI，或 `SF_AGENT=replay`，或引擎启动失败（已安装但未登录会显示「没登录」而不是「演示版」） | ① 启动服务后先跑 `./bin/science status --as pi --json`，看 `agentState` 与 `panel.codebuddy.installed`；② 检查启动环境是否误设 `SF_AGENT=replay`（`start.py` 子进程默认 `codebuddy`）；③ 未安装则安装 CodeBuddy CLI（下载页 <https://www.codebuddy.ai/cli> 或 `npm install -g @tencent-ai/codebuddy-code`）；④ 已安装未登录则看下一条「没登录」 |
| 界面显示「没登录」或 `agentState="login"` | 引擎已安装但没有登录/Key | 在界面「账号和成员」上方的 CodeBuddy 状态卡点「登录 CodeBuddy」；或在 CodeBuddy 页签填 Key 保存；或设置 `CODEBUDDY_API_KEY` 并重启；Codex 对应「用 ChatGPT 登录」或 `CODEX_API_KEY` |
| 界面显示「已接 Codex」而不是 CodeBuddy | 之前保存过 `agent=codex` 或设置了 `SF_AGENT=codex` | 检查 `echo "$SF_AGENT"`；在界面 CodeBuddy 页签点「改用 CodeBuddy」，或用 `./bin/science engine set codebuddy --as pi --json`；必要时检查 `~/.scienceflow/people/<成员>/api_key.json` 的 `agent` 字段（该字段优先于默认 `SF_AGENT`） |
| 安装完 CodeBuddy CLI 仍检测不到 | 全局 bin 不在 PATH / 安装到 nvm 目录 | `command -v codebuddy`、`npm prefix -g`、`ls "$(npm prefix -g)/bin"`；把该目录加入 PATH 后重开终端，或设置 `SF_CODEBUDDY_COMMAND=/绝对路径/codebuddy` 后重跑 `start.py` |
| 填了 `OPENAI_API_KEY` 但 Codex 不生效 | 本项目配置只读 `CODEX_API_KEY`（不读 `OPENAI_API_KEY`） | 改用 `export CODEX_API_KEY=...`（Codex 引擎还需 `SF_AGENT=codex`）；或界面登录 |
| 只填了 `CODEBUDDY_API_KEY` 但仍显示「演示版」/`replay` | 只填 Key 不够，`Desk.state()` 先检查本机是否安装了 CodeBuddy CLI | 先安装 `@tencent-ai/codebuddy-code`，确认 `command -v codebuddy`；再登录或填 Key |
| `start.py` 报错 `SF_AGENT 只能是 replay、codex 或 codebuddy` | `SF_AGENT` 写错（如 `code-body`、空值组合） | 设为合法值 `codebuddy` / `codex` / `replay` 后重启 |
| 一键安装超时/失败（180 秒） | 网络或 npm 全局权限问题 | 复制安装命令到终端手动执行 `npm install -g @tencent-ai/codebuddy-code`，或从 <https://www.codebuddy.ai/cli> 官网下载安装 |
| 自定义 Base URL 保存失败 | 地址格式不对（带空格/参数/尾部接口路径） | 填完整的 `https://` 或 `http://` 地址，不要带 `?`、`#` 或 `/chat/completions`、`/responses`、`/models` 后缀；Key 填在 Key 输入框，不要写进 URL |
| `curl 8766` 返回 `agent:"replay"` 且 `/api/key` 面板正常 | 未配置真实引擎 | 按第 5 步配置；或确认 `SF_AGENT` 是 `codebuddy`/`codex` 而非 `replay` |
| 运行 `tests/test_repo_hygiene.py` 报错找不到 `.git` | 解压代码包不含 `.git` | 这是解压包的预期行为；完整仓库运行该测试，或跳过该文件后运行其他测试 |
| `server.py --host 0.0.0.0` 报「必须设置 SF_FAKE_PASSWORD」 | 假登录监听非本机地址的安全限制 | `export SF_FAKE_PASSWORD='强密码'` 后重跑；正式使用请改 `--auth real` 并前置 HTTPS |
| `server.py --auth real` 忘记临时密码 | 临时密码只在首次启动打印一次，不可找回 | 可重设数据目录（会清空服务端数据）或由 `pi` 管理员重设别人密码；发新邀请码用 `python3 -m services.auth.invite` |
| 云端登录不上 `http://127.0.0.1:8800` | 服务未启动、端口不对或客户端网关映射不对 | `curl -fsS http://127.0.0.1:8800/health`；确认 `server.py` 终端正在运行，且客户端 `SF_GROUPS` 中该课题组 ID 的网关地址与服务端一致（界面只填课题组 ID，不填 URL） |

**绝对禁止：** 把用户的 API Key 写进仓库、文档、日志、命令参数或聊天回复；不要把 `.env`/密钥文件打包进 zip；不要为了让它能跑而擅自修改 `main` 或业务源码（除非用户明确要求）。

---

## 5. 可选：课题组云端多人服务配置

本机工作台不依赖服务器即可运行；只有需要多人协作同步时启动：

```bash
# 试用模式（本机演示账号；默认监听 127.0.0.1:8800）
python3 server.py

# 正式认证模式（真实注册/登录/邀请码；首次启动在终端打印 pi/jia/yi 临时密码一次）
python3 server.py --auth real

# 另开终端签发邀请码（24 小时一次有效）
python3 -m services.auth.invite
```

- 客户端连接：首次打开的「加入课题组」页（或登录后点右上角头像 →「账号和成员」→「课题组服务器」区域），直接输入**课题组 ID**（默认 `local`，**不是网关 URL**），核对后再输入学号/原有账号与密码登录；网关地址由客户端环境变量 `SF_GROUPS`（或包内 `server.txt` / 默认 `http://127.0.0.1:8800`）决定；
- 关键服务端变量：`SF_GROUP_ID`（默认 `local`，首次初始化绑定）、`SF_SERVER_DATA`（默认 `~/.scienceflow-server`）、`SF_FAKE_PASSWORD`（试用模式监听非本机地址必填，三人共用密码）、`SF_VAULT_KEY`（base64 32 字节，未设置自动生成 `vault.key`）、`SF_MAX_FILE_MB`（默认 200，仅云端 `services/files` 生效；本机 `/api/files` 固定 200MB）；
- 客户端变量：`SF_GROUPS` 为可信网关映射 JSON（如 `{"local":"http://127.0.0.1:8800"}`），配置后替代默认映射，改后需退出原组并重启；
- `server.py` 只在缺少依赖时自动安装 `services/requirements.txt`；`--auth real` 的 `pi/jia/yi` 临时密码**仅在首次初始化**打印一次；发邀请码需在服务器本机、使用相同环境变量执行 `python3 -m services.auth.invite`（24 小时一次性）；
- 验收：`curl -fsS http://127.0.0.1:8800/health` 返回服务健康；详细协议见 `services/README.md` 与 `services/auth/README.md`；
- 公网部署前：使用 `--auth real`、网关前置 HTTPS、备份 `SF_VAULT_KEY` / `vault.key`，不要把内部认证端口直接暴露到公网。

---

## 6. 测试与验收命令

```bash
# 补齐测试依赖：start.py 已创建 .venv 并装好后端/科研与前端依赖，但不会装 services/requirements.txt
.venv/bin/python -m pip install -r backend/agents/requirements.txt -r backend/agents/requirements-lab.txt -r services/requirements.txt

# Python 核心单测（使用 Mock ACP，不联网、不消耗 Token；参考规模 230 项）
.venv/bin/python -m unittest discover -s tests -p "test_*.py" -v

# 课题组认证/科研服务单测（参考规模 7 项）
PYTHONPATH=. .venv/bin/python -m unittest discover -s services/auth/tests -v

# 前端类型检查 / 单测 / 生产构建（若尚未安装前端依赖先 npm ci；参考规模 367 项单测）
cd frontend
npm ci
npm run typecheck
npm test
npm run build
# 可选 E2E（需要本机 Chrome）：npm run e2e
```

> 说明：Windows 上将 `.venv/bin/python` 换成 `.venv\Scripts\python.exe`；首次解压环境需先完成第 2、3 步（`start.py` 会安装后端依赖与前端依赖到 `.venv` / `frontend/node_modules`，`services/requirements.txt` 需按上面命令安装或由 `server.py` 按需安装）。`tests/test_repo_hygiene.py` 依赖 `.git` 索引，在没有 `.git` 的解压代码包中会失败，属于预期（完整仓库可直接运行）；若 `frontend/dist/index.html` 不存在，必须先成功执行 `npm ci && npm run build`（或重新运行 `start.py`），不要手改源码绕过。

---

## 7. 给 AI 的执行原则（收尾）

1. **先检查再动手**：先跑第 1 步和第 4 步确认现状，不要盲目重装或改代码。
2. **默认 CodeBuddy**：除非用户明确点名 Codex，否则默认按 CodeBuddy 配置；给出下载页 <https://www.codebuddy.ai/cli> 与安装命令 `npm install -g @tencent-ai/codebuddy-code`。
3. **不泄密**：不打印完整 Key / 临时密码；不把凭据写入项目文件。
4. **可复现**：每次配置完用 `./bin/science status --as pi --json` 或 `curl /api/hello?as=pi` 复核，并向用户报告三件事：服务地址、当前引擎、`agentState`（是否已接上真实引擎）。
5. **只做配置**：本 Skill 面向配置与排障，不修改业务源码、不提交到 Git、不改 `main`。
