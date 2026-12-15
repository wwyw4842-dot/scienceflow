# ScienceFlow

科研工作流项目（私有仓库）。

## 分支与协作结构

本仓库沿用精简版双分支协作架构（不含分支权限拦截与 CODEOWNERS 规则）：

- `main`：正式基线分支（由已验证的 `dev` 经 PR 以 Merge commit 合入；日常开发不直接在主检出目录改代码）
- `dev`：日常开发唯一集成出口（多工具/多人并行通过 `git worktree` 与独立分支前缀 `ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*` 隔离，经 PR 合入 `dev`）

流程：功能分支 → PR 合入 `dev` → `dev` 经 PR 合入 `main`。仓库已关闭“合并后自动删除源分支”以保护 `dev`；功能分支合入 `dev` 后由合并者手动删除远端功能分支（`git push origin --delete <branch>`），`dev` 与 `main` 永不删除。

## 核心入口文件

- `AGENTS.md`：项目规则与协作总入口（`CLAUDE.md` 单行 `@AGENTS.md` 引用）
- `REVIEW.md`：合入 `dev` 前的异构独立审查规范
- `TEST_PLAN.md`：分层测试清单（上半区日常自动测试，下半区按需人工验收）
- `orca.yaml`：Orca worktree 初始化配置
- `.github/workflows/pr-gate.yml`：基础仓库卫生、密钥防泄漏与单元测试检查

## 设计规格文档

- [ScienceFlow UI 功能设计说明（v3 定稿，供 UI 设计师）](docs/ScienceFlow_UI功能设计说明_v3定稿_供UI设计师.md)
- [ScienceFlow V1 工程规格与 1226 倒排计划（v3 定稿）](docs/ScienceFlow_V1工程规格与1226倒排计划_v3定稿.md)

## 可点击原型

`frontend/` 是 v3 六个界面的可点击原型（React、Vite、React Flow）。它只回放录制好的示例数据，不接真模型，也不跑真统计。

```bash
cd frontend && npm ci && npm run dev
```

打开 <http://127.0.0.1:5187/?as=jia>。说明见 [frontend/README.md](frontend/README.md)，截图在 [docs/ui-prototype-v3/screens](docs/ui-prototype-v3/screens)。

## 本地验证

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
```
