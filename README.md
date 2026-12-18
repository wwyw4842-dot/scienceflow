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

## 自由接入任意 Agent 底座

默认使用 **WorkBuddy 的 CLI 版本 CodeBuddy**（`@tencent-ai/codebuddy-code`）作为测试运行底座。底层通过统一 **ACP（Agent Client Protocol）协议桥**（`backend/agents/`）解耦 Agent 运行时，可自由切换与接入 **Codex、DeepSeek Harness、豆包 CLI** 等任意 Agent，以及任何 OpenAI 兼容模型接口（含本机免密网关）。

## 依赖与本地运行

### 环境要求

- Python 3.11+
- Node.js 22+

### 依赖清单

| 路径 | 用途 |
| --- | --- |
| `backend/agents/requirements.txt` | ACP 协议桥与 MCP 工具服务核心依赖 |
| `services/requirements.txt` | 课题组云端五微服务运行依赖 |
| `backend/agents/requirements-lab.txt` | 可选：统计建模、数据分析与科研绘图依赖 |
| `frontend/package.json` | 前端工作台依赖 |

### 一键启动本机工作台

```bash
python3 start.py
```

- Mac 可直接双击 `启动.command`，Windows 可直接双击 `启动.bat`。
- 首次启动会自动安装运行依赖，完成后浏览器访问 **http://127.0.0.1:8766**。
- 单独安装可选科研绘图依赖：`python3 -m pip install -r backend/agents/requirements-lab.txt`。

### 直接使用 API Key 的两种方式

1. **界面填写**：点击右上角账号菜单 → 选择 `CodeBuddy` 或 `Codex` → 填写 API Key、可选自定义 Base URL 与模型名（凭据仅存本机，不进仓库与日志）。
2. **环境变量**（优先级高于界面配置）：

```bash
# 方式 A：使用 CodeBuddy CLI 底座
export SF_AGENT=codebuddy
export CODEBUDDY_API_KEY="your-api-key"
export CODEBUDDY_BASE_URL="https://your-endpoint/v1"   # 可选
export SF_MODEL="your-model-name"                      # 可选

# 方式 B：使用 Codex / OpenAI 兼容接口
export CODEX_API_KEY="your-api-key"                    # 或 OPENAI_API_KEY
export OPENAI_BASE_URL="https://your-endpoint/v1"      # 可选
export SF_MODEL="your-model-name"                      # 可选
```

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
python3 -m pip install -r backend/agents/requirements.txt -r services/requirements.txt
python3 -m unittest discover -s tests -p "test_*.py" -v
PYTHONPATH=. python3 -m unittest discover -s services/auth/tests -v
cd frontend && npm ci && npm run typecheck && npm test && npm run build && npm run e2e
```

## 开源协议

- **ScienceFlow 主体代码**：采用 [MIT License](LICENSE) 开源。
- **`codex/` 目录**：原样引入 `openai/codex` 与 `agentclientprotocol/codex-acp` 参考源码（详见 [codex/README.md](codex/README.md)），遵守原仓库 **Apache-2.0** 协议（许可原文见 `codex/source/LICENSE` 与 `codex/acp/LICENSE`）。
- **Orca 适配部分**：参考自 [stablyai/orca](https://github.com/stablyai/orca) 的端点规范与启动适配逻辑，已在对应源码文件头保留其 **MIT** 版权与许可声明。
