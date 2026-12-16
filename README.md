# ScienceFlow

科研工作流项目（私有仓库）。

## 分支与协作结构

本仓库只保留一条长期分支（不含分支权限拦截与 CODEOWNERS 规则）：

- `main`：唯一的集成出口和正式基线（经 PR 以 Merge commit 合入；日常开发不直接在主检出目录改代码）
- 功能分支：多工具/多人并行通过 `git worktree` 与独立分支前缀 `ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*` 隔离，合入 `main` 后删除

流程：功能分支 → PR 合入 `main`。合入后由合并者手动删除远端功能分支（`git push origin --delete <branch>`），`main` 永不删除。

## 核心入口文件

- `AGENTS.md`：项目规则与协作总入口（`CLAUDE.md` 单行 `@AGENTS.md` 引用）
- `REVIEW.md`：合入 `main` 前的异构独立审查规范
- `TEST_PLAN.md`：分层测试清单（上半区日常自动测试，下半区按需人工验收）
- `orca.yaml`：Orca worktree 初始化配置
- `.github/workflows/pr-gate.yml`：基础仓库卫生、密钥防泄漏与单元测试检查

## 设计规格文档

- [ScienceFlow UI 功能设计说明（v3 定稿，供 UI 设计师）](docs/ScienceFlow_UI功能设计说明_v3定稿_供UI设计师.md)
- [ScienceFlow V1 工程规格与 1226 倒排计划（v3 定稿）](docs/ScienceFlow_V1工程规格与1226倒排计划_v3定稿.md)
- [ScienceFlow 后端功能需求（给队员）](docs/ScienceFlow_后端功能需求_给队员.md)

## 本机全栈演示

全栈浏览器测试在 frontend 目录运行 `npm run e2e:backend`，使用临时数据库，端口 8766。默认使用 Chrome，若只有 Edge，可将环境变量 `SF_BROWSER` 设为 `msedge`。

先激活 Python 3.12 或 3.13 虚拟环境，使用 Node.js 24。在仓库根目录执行以下命令。

```bash
python -m pip install -r backend/requirements.txt
cd frontend
npm ci
npm run build:backend
cd ..
python -m backend.server
```

分别打开 [甲](http://127.0.0.1:8765/?as=jia)、[乙](http://127.0.0.1:8765/?as=yi) 和 [张老师](http://127.0.0.1:8765/?as=pi)，按[演示顺序](frontend/README.md#怎么演示)操作。安装和构建完成后可断网运行。仅限本机演示，角色由地址选择，无身份认证。

首次启动和跳步时，Python 生成模拟制造业面板并联合计算表 2 和表 3。乙运行检验时复用同一次计算的表 3，业务规则据此判断能否放行。模型使用离线回放。自选 CSV 由乙提交到本机做字段识别，最多 8 MiB，不保存、不替换演示面板。核心测度“数字经济指数”对应 dig_index，其他解释变量可直接填写列名（英文标识符）。绿色专利申请数和绿色发明专利数分别对应 green_pat 和 green_inv。无法映射或缺列会明确提示。锚点变更后仅能识别，恢复原锚点后才可复用演示结果。

后端从 `backend/skills/*.yaml` 加载结果解读规范。每次写作保存当次选择、指令和理由，离线回放使用 recorded 强度，未命中时使用 verify 默认值。

按 Ctrl+C 停止服务。再次运行 `python -m backend.server` 会从 `.run/project.sqlite3` 恢复。侧栏可重来或跳步，三个窗口一起切换，历史版本保留。演示内容包括原话会落盘，请勿录入隐私数据。

- `GET /api/state` 返回 `version` 和 `state`，可用 `?version=1` 查历史快照。`GET /api/events` 首次及重连发送最新快照，后续通过 SSE 同步。
- `GET /api/history?after=0` 每页最多返回 100 个后续版本的操作者、动作、UTC 时间和处理耗时（纳秒）。用最后一个版本号继续翻页。
- `POST /api/action?as=jia` 接收 JSON `{"key":"demo-1","version":0,"action":{"type":"jump","stage":0}}`。动作按前端 Action 定义，跳步为 0–9。重试沿用相同请求编号和版本。不同操作使用相同编号或旧版本时返回 409，核对新状态后重新操作。
- `POST /api/inspect?as=yi` 接收 `application/octet-stream` 格式的 UTF-8 CSV。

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
