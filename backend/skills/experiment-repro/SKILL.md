---
name: "experiment-repro"
description: "实验设计与可复现留痕规范：固定随机种子、环境版本锁定、输入/产出哈希校验与 manifest.json 审计"
metadata: {"by": "pi", "bot": "stat", "at": "2026-12-17T00:00:00+00:00", "run": "builtin", "version": "1"}
---

# 实验设计与可复现留痕（Experiment Reproducibility）

当开展数值模拟、机器学习训练、统计抽样或长流程数据处理实验时使用本技能。

## 1. 确定性与随机种子固定
- 所有含随机性的脚本开头必须统一设置并打印随机种子（如 `SEED = 42`）：
  `random.seed(SEED)`、`np.random.seed(SEED)`，如使用 PyTorch/TensorFlow 同步固定其 RNG 与确定性算子。
- 数据划分（train/val/test、K-fold）、Bootstrap 抽样与超参数搜索均须显式传入 `random_state=SEED`。

## 2. 原始数据只读与中间产物治理
- **原始数据永不覆写**：清洗与特征工程输出写入新文件（如 `derived/clean_v1.parquet`）。
- 面对 GB 级大数据集、模型权重（`.ckpt`/`.pt`/`.h5`/`.safetensors`）或生物信息大文件（`.bam`/`.fastq`），在工作区根目录维护 `.sfignore`，避免自动拷贝撑爆全组资料库；系统会自动对超过 200MB 的大产出记录路径、大小与 SHA256 引用。

## 3. 自动复现清单（`manifest.json`）审计
- 每次调用 `run_code` 后，ScienceFlow 会自动落盘 `manifest.json`（含 `run_id`、`script_sha256`、`inputs`/`outputs` 文件 SHA256、`duration_ms`、`returncode`、`python_version` 与科学包版本摘要）。
- 关键实验完成后，核对并汇总：
  1. 输入数据文件名与 SHA256（确认未混用旧版数据）；
  2. 核心脚本 hash 与关键超参/样本筛选条件；
  3. 关键指标与对应产出文件的 SHA256。

## 4. 环境与长任务管理
- 如需安装额外依赖，记录包名与精确版本号（`pip show <pkg>`），确保他人可复现。
- 预计耗时超过 10 分钟的实验，优先通过 `SF_RUN_TIMEOUT` 调整上限，或使用异步作业 MCP（`sci-software-hpc` 技能）提交后台任务，避免同步超时中断。
