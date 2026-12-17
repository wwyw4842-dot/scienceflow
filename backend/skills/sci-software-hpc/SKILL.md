---
name: "sci-software-hpc"
description: "常用科研软件与集群接入规范：通过异步 submit_job/poll_job/cancel_job MCP 接入 R、Stata、MATLAB、Jupyter 与 Slurm HPC"
metadata: {"by": "pi", "bot": "stat", "at": "2026-12-17T00:00:00+00:00", "run": "builtin", "version": "1"}
---

# 常用科研软件与 HPC 集群接入（Scientific Software & HPC）

当需要调用 R、Stata、MATLAB、Jupyter、学科专用仿真软件或 Slurm HPC 集群运行耗时计算时使用本技能。

## 1. 为什么采用异步 Job MCP 模式
- `run_code` 适合 10 分钟以内的 Python 交互式分析；对于小时级训练、CFD/MD 仿真、大型 Stata/R 面板回归或 Slurm 排队作业，必须采用 **异步作业协议（`submit_job` → `poll_job` → `cancel_job` / `list_jobs`）**，避免阻塞会话与触发同步超时。
- 仓库内置开箱即用的标准模板：`backend/tools/sci_templates/async_job_mcp.py`。

## 2. 挂载异步作业 MCP
- 可在前端「工具箱 → 添加外部 MCP」或让 Bot 调用 `add_mcp` 挂载：
  - `name`: `sci-jobs`
  - `kind`: `stdio`
  - `command`: `python3`（或项目 `.venv/bin/python`）
  - `args`: `["backend/tools/sci_templates/async_job_mcp.py"]`
- 如需对接远程 Slurm/SSH 集群，可在模板中配置 `SF_JOB_STATE_DIR` 与对应提交命令，凭证通过环境变量名注入，严禁硬编码密码或私钥。

## 3. 常见科研软件调用约定
- **R (`Rscript`)**：脚本开头输出 `sessionInfo()`，结果写为 `.csv`/`.json` 与 300dpi `.pdf`。
- **Stata (`stata-mp -b do`)**：使用 `esttab`/`estout` 同时导出 `.tex` 与 `.csv`，检查 `.log` 中无 `r(...)` 报错。
- **MATLAB (`matlab -batch`)**：显式设 `rng(42)`，导出 `.mat` 与摘要 `.json`。
- **Slurm (`sbatch`)**：记录 `slurm_job_id`、分区、CPU/GPU 资源与日志路径；大权重/轨迹文件留在共享存储，仅回传摘要表与 SHA256 引用。

## 4. 轮询与异常处理
- 提交后立即把 `job_id` 告诉用户，按合理间隔调用 `poll_job` 查询状态；若参数填错或长时间异常，使用 `cancel_job` 及时终止并说明原因。
- 作业完成后，将结构化结果摘要导入 `save_table` 供后续写作引用。
