# ScienceFlow

面向科研课题组的权限隔离与多 Agent 拓扑编排协同工作台。

## 核心特色

1. **端云架构与成员权限拆分**：每个成员的 Agent 在本人电脑的本地沙箱中运行，私下对话与 API Key 永不上传；课题组云端拆分为五个独立微服务（`services/`：认证、项目与成果库、文件同步、密钥保险库、网关），由 `services/common/identity.py` 统一鉴权，实现文件、Skill 与 MCP 共享及免切窗口的 Bot 跨人代发任务协作。
2. **单 Bot 三档案**：每个预置或 DIY 自定义 Bot 独立维护 `soul.md`（性格与常用做法）、`memory.md`（专属记忆本）、`permissions.md`（能力与权限清单）三份人类可读的纯文本档案。
3. **动态多 Agent 拓扑编排**：`Orchestrator` 按任务实时编排串行、并行或混合执行拓扑；运行全程透明输出思考流与工具调用，支持科研人员随时打断、插话纠偏与定点返工。
4. **出版级图表可视化与数字出处回链**：内置 36 个科研 MCP 工具与 6 个预置科研技能，数据分析自动产出 `manifest.json` 复现清单与出版级图表，报告正文中的关键数值可直接回链原始数据与脚本出处。

## 系统架构图

### 1. 成员权限治理与端云协作架构
![ScienceFlow 成员权限与端云协作架构](docs/architecture/01-permissions-and-sync.jpg)

### 2. 免切窗口：Bot 跨人代发任务协作流
![ScienceFlow 免切窗口 Bot 代发任务协作流](docs/architecture/02-bot-task-handoff.jpg)

### 3. 单 Agent vs 多 Bot 协同 · 单 Bot 三档案 · 多 Agent 拓扑编排
![单 Agent vs ScienceFlow 多 Bot 协同](docs/architecture/03-single-vs-multibot.jpg)
![ScienceFlow 单 Bot 三档案设计](docs/architecture/04-bot-three-files.jpg)
![ScienceFlow 多 Agent 拓扑编排](docs/architecture/05-topology-orchestration.jpg)

## 推荐：让 AI 直接配置（已内置配置 Skill）

不用手工逐项折腾：把仓库交给任意 AI 编程助手（Claude Code、Codex、WorkBuddy / CodeBuddy、Cursor 等），直接说「按 README 配置并启动 ScienceFlow」。AI 会按 README 指引读取内置配置 Skill **[`.claude/skills/scienceflow-setup/SKILL.md`](.claude/skills/scienceflow-setup/SKILL.md)**（Claude Code 等支持项目 Skill 的助手会自动发现；其他 AI 按此路径读取即可），完成环境检查、依赖安装、默认引擎 CodeBuddy CLI 的下载/安装、启动、登录或 API Key 配置、状态复核与排障。

该 Skill 已把项目讲透，写清了：
- 项目架构、目录结构与运行数据流；
- 需要下载安装的全部依赖（Python / Node / Python 包 / 前端依赖 / CodeBuddy CLI，含官方下载地址 `https://www.codebuddy.ai/cli` 与安装命令）；
- 需要检查的每一项配置及其默认值、优先级与作用；
- 如何用 `./bin/science status --as pi --json` 与 `/api/hello` 判断配置是否真的生效；
- 遇到「演示版 / 没登录 / 检测不到 CodeBuddy / 端口冲突 / 依赖失败 / 云端服务异常」时如何逐项检查并修复。

## 自由接入任意 Agent 底座

`python3 start.py` 默认使用 **CodeBuddy Code（官方文档亦称 WorkBuddy Code）CLI**（`@tencent-ai/codebuddy-code`，官方下载：<https://www.codebuddy.ai/cli>，安装：`npm install -g @tencent-ai/codebuddy-code`）作为运行引擎。未安装 CLI（或设置 `SF_AGENT=replay`）时会回退到内置录制回放（界面显示「演示版」）；已安装但未登录/未填 Key 时显示「没登录」并提供「登录 CodeBuddy」按钮；完成登录或 Key 配置后才真正调用模型。底层通过统一 **ACP（Agent Client Protocol）协议桥**（`backend/agents/`）解耦 Agent 运行时，也可通过 `SF_AGENT=codex` 或界面切换到 **Codex**，并自由接入 DeepSeek Harness、豆包 CLI 等任意 Agent，以及任何 OpenAI 兼容模型接口（含本机免密网关）。

## 依赖与本地运行

### 环境要求

- Python 3.11+
- Node.js 22+（含 `npm`、`npx`）
- 默认引擎 **CodeBuddy CLI**（真跑模型时必需）：官方下载 <https://www.codebuddy.ai/cli>（国内站点 <https://www.codebuddy.cn/cli/>，安装文档 <https://www.codebuddy.ai/docs/zh/cli/installation>），安装 `npm install -g @tencent-ai/codebuddy-code`；也可在启动后右上角「账号和成员 → CodeBuddy」点「官网下载 / 一键安装」
- 可选引擎 **Codex**：无需常驻安装，首次调用自动通过 `npx -y @agentclientprotocol/codex-acp@2.16.1` 启动官方适配器（需要 Node/npx 与网络）

### 运行条件与配置检查

- **首次启动需要网络**：会自动创建 `.venv`、安装 Python / 前端依赖；使用 Codex 引擎时首次还会下载 ACP 适配器。
- **不配置 Key 也能启动**：未安装 CodeBuddy CLI（或设置 `SF_AGENT=replay`）时自动使用内置录制回放（界面显示「演示版」）；已安装 CLI 但未登录/未填 Key 时显示「没登录」并提供「登录 CodeBuddy」按钮；完成登录或 Key 配置后才真正调用模型。
- **无需手动创建 `.env`**：凭据默认保存在 `~/.scienceflow/`（CodeBuddy 官方账号登录态可能在 `~/.codebuddy`），不会写入仓库与日志。
- **配置检查命令**：启动后执行 `./bin/science status --as pi --json`，查看 `running`、`activeEngine`、`agentState` 与 `panel.codebuddy.installed`；`agentState == "codex"` 表示已接上真实引擎（对 CodeBuddy 也返回 `codex`），`login` 表示已安装未认证，`replay` 表示只放录制。
- 完整依赖、配置项、排障步骤与云端服务说明见内置 Skill：`.claude/skills/scienceflow-setup/SKILL.md`。

### 依赖清单

| 路径 | 用途 |
| --- | --- |
| `backend/agents/requirements.txt` | ACP 协议桥与 MCP 工具服务核心依赖 |
| `services/requirements.txt` | 课题组云端五微服务运行依赖 |
| `backend/agents/requirements-lab.txt` | 可选：统计建模、数据分析与科研绘图依赖 |
| `frontend/package.json` | 前端工作台依赖 |
| `@tencent-ai/codebuddy-code` | 默认引擎 CodeBuddy CLI（全局 npm 安装；未安装时自动回退录制回放） |

### 一键启动本机工作台

```bash
python3 start.py
```

- Mac 可直接双击 `启动.command`，Windows 可直接双击 `启动.bat`。
- 首次启动会自动安装运行依赖，完成后浏览器访问 **http://127.0.0.1:8766**。
- 单独安装可选科研绘图依赖：`python3 -m pip install -r backend/agents/requirements-lab.txt`。

### 直接使用 API Key 的两种方式

1. **界面填写**：点击右上角账号菜单 → 选择 `CodeBuddy` 或 `Codex` → 填写 API Key、可选自定义 Base URL 与模型名（凭据仅存本机，不进仓库与日志）。
2. **环境变量**：API Key、Base URL 与模型名以环境变量为准，覆盖界面填写；引擎选择相反——本人在界面选过的优先，`SF_AGENT` 只决定未选择时的默认引擎。

```bash
# 方式 A：使用 CodeBuddy CLI 底座
export SF_AGENT=codebuddy
export CODEBUDDY_API_KEY="your-api-key"
export CODEBUDDY_BASE_URL="https://your-endpoint/v1"   # 可选
export SF_MODEL="your-model-name"                      # 可选

# 方式 B：使用 Codex / OpenAI 兼容接口
export SF_AGENT=codex
export CODEX_API_KEY="your-api-key"                    # 本项目读取 CODEX_API_KEY（不是 OPENAI_API_KEY）
export OPENAI_BASE_URL="https://your-endpoint/v1"      # 可选
export SF_MODEL="your-model-name"                      # 可选
```

> 未安装 CodeBuddy CLI（或设置 `SF_AGENT=replay`）时回退到内置录制回放（界面显示「演示版」）；已安装 CLI 但未登录/未填 Key 时显示「没登录」并提供「登录 CodeBuddy」按钮；完整配置检查与排障见 [`.claude/skills/scienceflow-setup/SKILL.md`](.claude/skills/scienceflow-setup/SKILL.md)。

### 课题组云端多人同步服务器

```bash
python3 server.py              # 默认试用登录模式
python3 server.py --auth real  # 真实账户体系、邀请码注册与多项目协作
```

部署细节与服务接口约定见 [docs/ScienceFlow_分布式架构.md](docs/ScienceFlow_分布式架构.md) 与 [services/README.md](services/README.md)。

## 开源 PR 协作与 AI 代码审查机制

本项目在完整开发周期内坚持规范的开源工程治理：

- **单长期分支与 `worktree` 隔离**：仓库仅保留唯一长期分支 `main`，并启用 GitHub Ruleset 保护——**禁止任何直接推送**，所有改动必须在独立 `git worktree` 功能分支（`ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*`）完成，经 PR 且两项必需 CI 全绿后，统一以 **Merge Commit** 合入并删除远端功能分支。
- **GitHub 自动化 AI Code Review**：仓库接入 `chatgpt-codex-connector`（Codex in GitHub），每次 PR 开启或推送更新时自动触发逐行代码与安全审查。PR #16–#28 全程保留公开审查记录，可直接查阅如 [PR #28](https://github.com/wwyw4842-dot/scienceflow/pull/28)、[PR #27](https://github.com/wwyw4842-dot/scienceflow/pull/27)、[PR #25](https://github.com/wwyw4842-dot/scienceflow/pull/25)。
- **异构模型「一改一审」与 CI 门禁**：每次合入 `main` 前，严格按 [REVIEW.md](REVIEW.md) 由另一模型或人工独立审阅最终 `git diff` 并实跑调用路径上的核心测试，同时叠加 [.github/workflows/pr-gate.yml](.github/workflows/pr-gate.yml) 两项强制 CI 检查（仓库卫生 + 密钥防泄漏 + 后端单测；前端单测 + 类型检查 + 生产构建）。

工程总入口见 [AGENTS.md](AGENTS.md) 与 [TEST_PLAN.md](TEST_PLAN.md)。

## 本地测试

```bash
# 使用 start.py 已创建的 .venv（Windows 为 .venv\Scripts\python.exe）
.venv/bin/python -m pip install -r backend/agents/requirements.txt -r backend/agents/requirements-lab.txt -r services/requirements.txt
.venv/bin/python -m unittest discover -s tests -p "test_*.py" -v
PYTHONPATH=. .venv/bin/python -m unittest discover -s services/auth/tests -v
cd frontend && npm ci && npm run typecheck && npm test && npm run build && npm run e2e
```

> 注：先执行 `python3 start.py` 生成 `.venv`（或自行创建虚拟环境）；`start.py` 只安装后端/科研依赖与前端依赖，`services/requirements.txt` 需按上面命令安装或由 `server.py` 按需安装；`npm run e2e` 需要本机已安装 Chrome。

## 开源协议

- **ScienceFlow 主体代码**：采用 [MIT License](LICENSE) 开源。
- **`codex/` 目录**：原样引入 `openai/codex` 与 `agentclientprotocol/codex-acp` 参考源码（详见 [codex/README.md](codex/README.md)），遵守原仓库 **Apache-2.0** 协议（许可原文见 `codex/source/LICENSE` 与 `codex/acp/LICENSE`）。
- **Orca 适配部分**：参考自 [stablyai/orca](https://github.com/stablyai/orca) 的端点规范与启动适配逻辑，已在对应源码文件头保留其 **MIT** 版权与许可声明。
