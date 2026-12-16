# TEST_PLAN.md — 分层测试计划

> 唯一测试入口。分为上下两区：**日常开发与独立审查只跑【第一部分：自动测试】；【第二部分：人工验收路线】仅在负责人明确要求时执行，平时不自动触发。**

---

## 第一部分：自动测试与 CI 检查（日常开发 / 审查 / CI 必用）

### 1. 基础仓库卫生与单测

```bash
python3 -m pip install -r backend/agents/requirements.txt   # 建议装在 .venv 里
python3 -m unittest discover -s tests -p "test_*.py" -v
```

### 1.1 前端（`frontend/`）

```bash
cd frontend
npm ci
npm test          # 状态机、红线检查、统计自洽、离线回放
npm run build     # 类型检查与构建
npm run e2e       # 用本机 Chrome 点完整条故事线，并检查没有请求离开本机
```

### 1.2 Agent 桥（`backend/agents/`、`backend/tools/`）

自动测试用假的 Codex，不联网、不用登录，已包含在第 1 步里。改了桥、升级 Codex 或适配器以后，在本机再跑一遍真的（要登录，会用掉一点额度，两三分钟，CI 不跑）：

```bash
python3 -m backend.agents.check
```

> 随业务代码落地，在此按模块补充对应单元测试、类型检查与构建命令。

### 2. CI 自动检查工作流

入口见 [.github/workflows/pr-gate.yml](.github/workflows/pr-gate.yml)，覆盖：
- 仓库唯一总入口与 `INTENT.md` 作用域校验
- 敏感文件 / `.env` / 密钥防入库索引检查
- `tests/` 自动单测
- `frontend/` 单测、类型检查与构建（`npm run e2e` 只在本机跑，CI 不跑）

---

## 第二部分：人工验收路线与历史盲区账本（按需触发）

> **触发边界**：仅在负责人明确要求人工端到端验收时执行；日常编码与普通审查不自动运行。

- （待首批核心工作流落地后补充端到端验收路线与历史踩坑必查点）
