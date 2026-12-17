# ScienceFlow · 项目协作与工程入口

科研工作流项目。本文件为仓库唯一精简总入口（控制在 100 行内）；`CLAUDE.md` 仅以单行 `@AGENTS.md` 引用，不建 `CLAUDE.local.md`。具体实现与结构直接通过检索源码与测试获取，不额外堆砌同步文档。

## 1. 单分支与工作区隔离

- 长期分支只有一条：`main`（集成与正式基线）；不设 `dev`、`test` 分支。
- 流程：功能分支 → PR 合入 `main`。合入后由合并者手动删除远端功能分支（`git push origin --delete <branch>`），`main` 永不删除。
- 主检出目录停在 `main`，日常开发在临时 `git worktree` 的功能分支中完成（分支前缀如 `ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*`），合入后及时清理临时 worktree。
- PR 统一使用 Merge commit（不使用 Squash / Rebase）；`main` 不强推、不删除，退回使用 `git revert`。
- `main` 有 GitHub Ruleset 保护，对所有人生效：**必须走 PR，两项 CI 都通过才能合**，直接推会被拒绝。不要求别人审批，不设 `.github/CODEOWNERS`。改 CI 的任务名时，要同步改 Ruleset 里的检查名，否则谁都合不进去。

## 2. 技术选型（已定，不要另起一套）

- **后端只用 Python**，放在 `backend/`，以 PR #11 那套为底子；不写 PHP，不再加第二套后端。怎么搬见 `docs/ScienceFlow_架构与交接.md` 第 6 节。
- **Agent 只走 ACP 桥**（`backend/agents/`，支持 Codex 与 CodeBuddy），不另起第二套 Agent 框架。
- **产品总原则：能不挡就不挡**。检查只提醒，错了靠后续对话改；不加审批、必填理由和灰按钮。全文在 `docs/ScienceFlow_后端功能需求_给队员.md` 最前面，别的说明和它对不上时以它为准。
- 课题组服务器在 `services/`：五个小服务，各自一个进程、一份数据，互相不 import，接口约定见 `services/README.md`。**服务器不跑 Agent、不收私下的对话**；权限只在 `services/common/identity.py` 定一次。登录由队员照 `services/auth/README.md` 写。
- 启动只有两个入口：每个人的电脑用 `start.py`，服务器用 `server.py`。`codex/` 是原样放进来的 Codex 源码（用户定的，唯一的例外），需要时可以读、可以搜，但**不改**；它里面的 `AGENTS.md` 不是本仓库的规则；换版本见 `codex/README.md`。
- Orca 的源码（`github.com/stablyai/orca`，MIT 许可，不在本仓库里）同样可以读、可以搜、可以参考或复制；复制时保留它的 `LICENSE` 和版权声明。
- Bot 在人选的文件夹里干活，每人一个 Codex、一个 key。整体见 `docs/ScienceFlow_分布式架构.md`。
- 第三方依赖包、日志不进仓库（`vendor/`、`node_modules/`、`storage/logs/` 等）。推之前先看一眼这次传几个文件，数量明显不对就停下来问人。

## 3. 一改一审与分层测试

- 源头单点修复，避免在下游叠补丁或保留死分支；改代码同时在 `tests/` 补齐复现反例与相邻正常路径正例。
- 合入 `main` 前执行「一改一审」：由另一模型或人按 `REVIEW.md` 独立检查 `git diff`，并沿调用路径自选 1–2 条最易受影响的既有测试实跑验证。
- 严格区分 `TEST_PLAN.md` 上半区（日常自动测试与 CI）与下半区（仅在明确点名时执行的人工验收路线）。

## 4. 设计意图卡与极简留痕

- 修改模块前，先阅读同目录及向上沿途的 `*INTENT.md`，并检查 `.claude/rules/intent/` 中按路径命中的规则；严守 `[红线]` 与仍成立的 `[条件]`，冲突时先停下确认。
  - `frontend/src/screens/MAP_INTENT.md`：研究地图只看不改，要改的去消息和总管那里说。
  - `frontend/src/ui/IDEA_INTENT.md`：没公开的想法默认只有本人看得到；导师的开关只管以后新写的。私下的话始终只有本人看得到。
- 日常留痕直接写入结构化 Git Commit Message 或 PR 描述（根因、一句话关键取舍、已跑/未跑测试诚实申报），不强制维护独立 `change_logs/` 或 `sessions/`。
- 淘汰草稿统一移入系统废纸篓（如 `/usr/bin/trash`），严禁在仓库内新建 `backups/` 目录。

## 5. 安全与数据边界

- 严禁提交任何密钥、运行态或隐私数据：`.env`、`.env.*`（`.env.example` 除外）、`*.pem`、`*.key`、`*.sqlite3`、`*.db` 均不得进入 Git 索引。
- 生产或远程部署凭证、账号地址仅留本机隔离环境，不写入仓库。
