# 科研软硬件 MCP 接入模板（`backend/tools/sci_templates/`）

本目录提供两套开箱即用的标准 **stdio MCP** 启动模板，用于将常用科研计算软件/HPC 集群与实验室仪器硬件安全接入 ScienceFlow：

1. **`async_job_mcp.py`** — 科研软件与 HPC 异步作业网关
   - 工具：`submit_job` / `poll_job` / `cancel_job` / `list_jobs`
   - 支持引擎：`demo`（内置纯 Python 演示）、`python`、`rscript`（R）、`stata`、`matlab`、`slurm`（`sbatch`/`squeue`/`scancel`）
   - 解决 `run_code` 600s 同步超时与大文件拷入问题，作业完成后返回产出路径、大小与 SHA256。
   - 可选环境变量：`SF_JOB_STATE_DIR`（默认 `~/.scienceflow/sci-jobs`）。

2. **`instrument_gateway_mcp.py`** — 科研仪器硬件网关
   - 工具：`list_instruments` / `read_sensor` / `set_parameter`
   - 读写分离：传感器读取免拦；参数写入**默认 `dry_run=true`** 且在服务端强制校验**硬物理安全上下限**（越界直接拒绝）。
   - 默认运行在模拟器模式（`sim-temp-01`、`sim-pump-01`、`sim-spec-01`）；接入真实设备时在 `HardwareDriver` 中替换为 `pyvisa`（SCPI）、`pyserial` 或 `opcua` 调用即可。

## 如何挂载到 ScienceFlow

### 方式一：通过前端「资料库 → 自己做的 → 添加外部 MCP」
- **异步作业 MCP**：
  - 名称：`sci-jobs`
  - 类型：`stdio`
  - 命令：`python3`（或项目 `.venv/bin/python`）
  - 参数：`backend/tools/sci_templates/async_job_mcp.py`
- **仪器网关 MCP**：
  - 名称：`sci-instruments`
  - 类型：`stdio`
  - 命令：`python3`（或项目 `.venv/bin/python`）
  - 参数：`backend/tools/sci_templates/instrument_gateway_mcp.py`

### 方式二：直接让 Bot 调用 `add_mcp`
在对话中告诉 Bot：
> 帮我接上 `sci-jobs`（stdio），命令是 `.venv/bin/python`，参数 `["backend/tools/sci_templates/async_job_mcp.py"]`，用来提交 R/Stata/Slurm 异步计算任务。
