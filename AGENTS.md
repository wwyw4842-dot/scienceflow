# ScienceFlow · 项目协作与工程入口

科研工作流项目。本文件为仓库唯一精简总入口（控制在 100 行内）；`CLAUDE.md` 仅以单行 `@AGENTS.md` 引用，不建 `CLAUDE.local.md`。具体实现与结构直接通过检索源码与测试获取，不额外堆砌同步文档。

## 1. 双分支与工作区隔离

- 长期分支只有两条：`dev`（日常开发集成）→ `main`（正式基线）；不设 `test` 分支。
- 流程：功能分支 → PR 合入 `dev` → `dev` 经 PR 合入 `main`。仓库已关闭“合并后自动删除源分支”以保护 `dev`；功能分支合入 `dev` 后由合并者手动删除远端功能分支（`git push origin --delete <branch>`），`dev` 与 `main` 永不删除。
- 主检出目录保留作正式基线，日常开发在 `dev` 或临时 `git worktree` 中完成（分支前缀如 `ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*`），合入后及时清理临时 worktree。
- PR 统一使用 Merge commit（不使用 Squash / Rebase），`main` 更新后及时合并回 `dev`；长期分支不强推、不删除，退回使用 `git revert`。
- 本仓库按项目要求**不设置** GitHub Ruleset 分支权限拦截、`.github/CODEOWNERS` 或强制审批人数限制。

## 2. 一改一审与分层测试

- 源头单点修复，避免在下游叠补丁或保留死分支；改代码同时在 `tests/` 补齐复现反例与相邻正常路径正例。
- 合入 `dev` 前执行「一改一审」：由另一模型或人按 `REVIEW.md` 独立检查 `git diff`，并沿调用路径自选 1–2 条最易受影响的既有测试实跑验证。
- 严格区分 `TEST_PLAN.md` 上半区（日常自动测试与 CI）与下半区（仅在明确点名时执行的人工验收路线）。

## 3. 设计意图卡与极简留痕

- 修改模块前，先阅读同目录及向上沿途的 `*INTENT.md`，并检查 `.claude/rules/intent/` 中按路径命中的规则；严守 `[红线]` 与仍成立的 `[条件]`，冲突时先停下确认。
- 日常留痕直接写入结构化 Git Commit Message 或 PR 描述（根因、一句话关键取舍、已跑/未跑测试诚实申报），不强制维护独立 `change_logs/` 或 `sessions/`。
- 淘汰草稿统一移入系统废纸篓（如 `/usr/bin/trash`），严禁在仓库内新建 `backups/` 目录。

## 4. 安全与数据边界

- 严禁提交任何密钥、运行态或隐私数据：`.env`、`.env.*`（`.env.example` 除外）、`*.pem`、`*.key`、`*.sqlite3`、`*.db` 均不得进入 Git 索引。
- 生产或远程部署凭证、账号地址仅留本机隔离环境，不写入仓库。
