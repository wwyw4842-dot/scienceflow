# ScienceFlow

科研工作流项目（私有仓库）。

## 分支与协作结构

本仓库沿用精简版三分支协作架构（不含分支权限拦截与 CODEOWNERS 规则）：

- `main`：正式基线分支（日常开发不直接在主检出目录改代码）
- `test`：联调与版本验收分支（由已验证 `dev` 推进）
- `dev`：日常开发唯一集成出口（多工具/多人并行通过 `git worktree` 与独立分支前缀 `ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*` 隔离）

## 核心入口文件

- `AGENTS.md`：项目规则与协作总入口（`CLAUDE.md` 单行 `@AGENTS.md` 引用）
- `REVIEW.md`：合入 `dev` 前的异构独立审查规范
- `TEST_PLAN.md`：分层测试清单（上半区日常自动测试，下半区按需人工验收）
- `orca.yaml`：Orca worktree 初始化配置
- `.github/workflows/pr-gate.yml`：基础仓库卫生、密钥防泄漏与单元测试检查

## 本地验证

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
```
