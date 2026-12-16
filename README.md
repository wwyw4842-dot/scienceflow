# ScienceFlow

科研工作流项目（私有仓库）。三个人各带几个 Bot 做论文，Bot 背后是 Codex，源码就在 `codex/` 里。

## 打开来用

先装好 [Python](https://www.python.org/downloads/) 3.11 以上和 [Node](https://nodejs.org/) 22 以上，把仓库下载下来，然后：

- Mac：双击 `启动.command`
- Windows：双击 `启动.bat`
- 或者运行 `python3 start.py`

第一次会自动下载要用的东西，要联网，几分钟；以后直接打开。页面开在 <http://127.0.0.1:8766>。点右上角的账号，用 ChatGPT 登录，或者填自己的 API key，Bot 就能真的干活。在输入框下面选一个文件夹，它就在那里面干活。

不登录也能看录好的演示。

## 三个人一起用

一个人开服务器：`python3 server.py`，在 <http://127.0.0.1:8800> 能下载 Mac 版和 Windows 版（先运行 `python3 packaging/build.py` 打包）。每个人在自己电脑上打开 ScienceFlow，点“登录课题组服务器”。稿子、文件、任务、进度会自动同步；跟自己 Bot 说的话只在自己电脑上。

现在的登录是假的，只能自己试用。怎么搭、什么时候能放到公网，见[分布式架构](docs/ScienceFlow_分布式架构.md)。

## 分支与协作结构

本仓库只保留一条长期分支（`main` 受保护：必须走 PR，CI 通过才能合；不要求别人审批）：

- `main`：唯一的集成出口和正式基线（经 PR 以 Merge commit 合入；日常开发不直接在主检出目录改代码）
- 功能分支：多工具/多人并行通过 `git worktree` 与独立分支前缀 `ag/*`、`codex/*`、`claude/*`、`feat/*`、`fix/*` 隔离，合入 `main` 后删除

流程：功能分支 → PR 合入 `main`。合入后由合并者手动删除远端功能分支（`git push origin --delete <branch>`），`main` 永不删除。

## 核心入口文件

- `AGENTS.md`：项目规则与协作总入口（`CLAUDE.md` 单行 `@AGENTS.md` 引用）
- `REVIEW.md`：合入 `main` 前的异构独立审查规范
- `TEST_PLAN.md`：分层测试清单（上半区日常自动测试，下半区按需人工验收）
- `start.py`：一步启动。`codex/`：Codex 和桥的源码，别人写的，不改，见 [codex/README.md](codex/README.md)
- `server.py`、`services/`：课题组服务器，五个小服务，接口见 [services/README.md](services/README.md)。`backend/team/` 是电脑这头
- `packaging/`：打 Mac 和 Windows 的安装包
- `orca.yaml`：Orca worktree 初始化配置
- `.github/workflows/pr-gate.yml`：基础仓库卫生、密钥防泄漏与单元测试检查

## 设计规格文档

- [ScienceFlow 分布式架构](docs/ScienceFlow_分布式架构.md)：活在各人自己的电脑上干，东西放到共用的服务器上；哪些做好了，哪些还没做
- [ScienceFlow UI 功能设计说明（v3 定稿，供 UI 设计师）](docs/ScienceFlow_UI功能设计说明_v3定稿_供UI设计师.md)
- [ScienceFlow V1 工程规格与 1226 倒排计划（v3 定稿）](docs/ScienceFlow_V1工程规格与1226倒排计划_v3定稿.md)
- [ScienceFlow 架构与交接](docs/ScienceFlow_架构与交接.md)：先看这份。整体怎么搭、研究地图是什么、要接哪些接口、MCP 和技能怎么找
- [ScienceFlow Agent 桥接方案](docs/ScienceFlow_Agent桥接方案.md)：后端怎么用 Codex 让五个 Bot 真的动起来。框架在 `backend/agents/`、`backend/tools/`
- [ScienceFlow 后端功能需求（给队员）](docs/ScienceFlow_后端功能需求_给队员.md)：开头的[总则](docs/ScienceFlow_后端功能需求_给队员.md#总则)写明 Bot 怎么放开干、什么时候才停下来问人，别的说明和它对不上的，以它为准

## 前端

`frontend/` 是以 Bot 为中心的前端（React、Vite、React Flow）：打开就是和总管聊天，写稿、算数、检查交给各个 Bot。不开后端时只回放录好的示例；开了本机后端、登录或填了 key，自己打的话就真的派活；数据分析是真的跑 Python。

只改页面时，可以单独开：

```bash
cd frontend && npm ci && npm run dev
```

打开 <http://127.0.0.1:5187/?as=jia>。说明见 [frontend/README.md](frontend/README.md)，截图在 [docs/ui-prototype-v4/screens](docs/ui-prototype-v4/screens)。

## 本地验证

```bash
python3 -m pip install -r backend/agents/requirements.txt -r services/requirements.txt
python3 -m unittest discover -s tests -p "test_*.py" -v
```
