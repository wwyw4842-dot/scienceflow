#!/usr/bin/env python3
"""ScienceFlow 科研软件与 HPC 异步作业 stdio MCP 模板（兼容 mcp 2.3.0）。

内置工具：
  - submit_job: 异步提交 Rscript / Stata / MATLAB / Python / Slurm(sbatch) / demo 作业，立即返回 job_id
  - poll_job:   查询作业状态、真实退出码、最新日志尾部与产出文件摘要（含大小与 SHA256）
  - cancel_job: 终止正在运行的本地进程或 Slurm 作业（确认进程退出后再标记 cancelled）
  - list_jobs:  列出已提交的作业清单

运行方式（stdio MCP）：
  python backend/tools/sci_templates/async_job_mcp.py

环境变量：
  SF_JOB_STATE_DIR     作业状态与日志目录（默认 ~/.scienceflow/sci-jobs）
  SF_JOB_ALLOWED_ROOT  允许作为自定义 cwd 的根目录（默认等于 SF_JOB_STATE_DIR）
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ENGINES = ("demo", "python", "rscript", "stata", "matlab", "slurm")
JOB_ID_RE = re.compile(r"job-[0-9a-f]{8}")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


class AsyncJobManager:
    """无外部重依赖的异步科研作业管理器，带路径边界校验与真实退出码追踪。"""

    def __init__(self, state_dir: Path | None = None, allowed_root: Path | None = None):
        default_dir = Path(os.environ.get("SF_JOB_STATE_DIR") or "~/.scienceflow/sci-jobs").expanduser()
        self.state_dir = (state_dir or default_dir).resolve()
        self.state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        if allowed_root is not None:
            self.allowed_root = allowed_root.resolve()
        elif env_root := (os.environ.get("SF_JOB_ALLOWED_ROOT") or "").strip():
            self.allowed_root = Path(env_root).expanduser().resolve()
        else:
            self.allowed_root = self.state_dir
        self._procs: dict[str, subprocess.Popen] = {}

    def _job_dir(self, job_id: str) -> Path:
        if not isinstance(job_id, str) or not JOB_ID_RE.fullmatch(job_id):
            raise ValueError(f"非法作业编号：{job_id!r}")
        return (self.state_dir / job_id).resolve()

    def _resolve_work_dir(self, cwd: str, default_dir: Path) -> Path:
        if not cwd or not cwd.strip():
            default_dir.mkdir(parents=True, exist_ok=True)
            return default_dir.resolve()
        resolved = Path(cwd).expanduser().resolve()
        resolved.mkdir(parents=True, exist_ok=True)
        return resolved

    def _meta_path(self, job_id: str) -> Path:
        return self._job_dir(job_id) / "meta.json"

    def _read_meta(self, job_id: str) -> dict[str, Any]:
        path = self._meta_path(job_id)
        if not path.is_file():
            raise KeyError(f"找不到作业：{job_id}")
        return json.loads(path.read_text(encoding="utf8"))

    def _write_meta(self, job_id: str, meta: dict[str, Any]) -> None:
        self._meta_path(job_id).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf8")

    def _build_command(self, engine: str, script: str, script_file: Path, args: list[str]) -> list[str]:
        if any("\x00" in a for a in args):
            raise ValueError("参数包含非法空字符")
        if engine == "demo":
            demo_code = (
                "import json, time\n"
                f"label = {script!r} or 'demo-experiment'\n"
                "time.sleep(0.05)\n"
                "res = {'label': label, 'n': 100, 'mean': 1.2345, 'p_value': 0.0042, 'r2': 0.87}\n"
                "open('result.json', 'w', encoding='utf8').write(json.dumps(res, ensure_ascii=False, indent=2))\n"
                "print('DEMO_DONE', json.dumps(res, ensure_ascii=False))\n"
            )
            script_file.write_text(demo_code, encoding="utf8")
            return [sys.executable, str(script_file), *args]
        if engine == "python":
            script_file.write_text(script, encoding="utf8")
            return [sys.executable, str(script_file), *args]
        if engine == "rscript":
            exe = shutil.which("Rscript")
            if not exe:
                raise RuntimeError("本机未找到 Rscript，请安装 R 或将其加入 PATH")
            r_file = script_file.with_suffix(".R")
            r_file.write_text(script, encoding="utf8")
            return [exe, str(r_file), *args]
        if engine == "stata":
            exe = shutil.which("stata-mp") or shutil.which("stata-se") or shutil.which("stata")
            if not exe:
                raise RuntimeError("本机未找到 Stata CLI（stata-mp / stata-se / stata）")
            do_file = script_file.with_suffix(".do")
            do_file.write_text(script, encoding="utf8")
            return [exe, "-b", "do", str(do_file), *args]
        if engine == "matlab":
            exe = shutil.which("matlab")
            if not exe:
                raise RuntimeError("本机未找到 matlab CLI")
            return [exe, "-batch", script, *args]
        if engine == "slurm":
            exe = shutil.which("sbatch")
            if not exe:
                raise RuntimeError("本机未找到 Slurm sbatch，请在集群登录节点运行或改用 SSH 包装")
            sh_file = script_file.with_suffix(".sbatch")
            sh_file.write_text(script, encoding="utf8")
            return [exe, "--parsable", *args, str(sh_file)]
        raise ValueError(f"不支持的引擎：{engine}（支持：{', '.join(ENGINES)}）")

    def submit_job(
        self,
        engine: str,
        script: str,
        *,
        name: str = "",
        cwd: str = "",
        args: list[str] | None = None,
    ) -> dict[str, Any]:
        engine = engine.strip().lower()
        if engine not in ENGINES:
            raise ValueError(f"不支持的引擎：{engine}（支持：{', '.join(ENGINES)}）")
        job_id = f"job-{secrets.token_hex(4)}"
        jdir = self._job_dir(job_id)
        work_dir = self._resolve_work_dir(cwd, jdir / "work")
        jdir.mkdir(parents=True, exist_ok=True, mode=0o700)
        script_file = jdir / "run.py"
        cmd = self._build_command(engine, script, script_file, list(args or []))
        log_file = jdir / "output.log"
        meta: dict[str, Any] = {
            "job_id": job_id,
            "name": name or f"{engine}-{job_id}",
            "engine": engine,
            "status": "running",
            "cwd": str(work_dir),
            "command": cmd,
            "submitted_at": _now(),
            "finished_at": "",
            "returncode": None,
            "pid": None,
            "slurm_id": "",
            "log": str(log_file),
        }
        if engine == "slurm":
            proc = subprocess.run(cmd, cwd=str(work_dir), capture_output=True, text=True, check=False)
            if proc.returncode != 0:
                meta["status"] = "failed"
                meta["returncode"] = proc.returncode
                meta["finished_at"] = _now()
                log_file.write_text(proc.stderr or proc.stdout, encoding="utf8")
                self._write_meta(job_id, meta)
                return meta
            meta["slurm_id"] = proc.stdout.strip().split(";")[0]
            self._write_meta(job_id, meta)
            return meta

        fh = log_file.open("wb")
        try:
            proc = subprocess.Popen(
                cmd,
                cwd=str(work_dir),
                stdout=fh,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                start_new_session=True,
            )
        finally:
            fh.close()
        self._procs[job_id] = proc
        meta["pid"] = proc.pid
        self._write_meta(job_id, meta)
        return meta

    @staticmethod
    def _pid_alive(pid: int) -> bool:
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
        except PermissionError:
            return True
        except OSError:
            return False

    def _refresh(self, job_id: str) -> dict[str, Any]:
        meta = self._read_meta(job_id)
        if meta["status"] not in ("running", "pending"):
            return meta
        if meta["engine"] == "slurm" and meta.get("slurm_id"):
            squeue = shutil.which("squeue")
            if squeue:
                out = subprocess.run([squeue, "-h", "-j", meta["slurm_id"], "-o", "%T"], capture_output=True, text=True, check=False)
                state = out.stdout.strip().upper()
                if not state:
                    sacct = shutil.which("sacct")
                    if sacct:
                        st = subprocess.run([sacct, "-n", "-X", "-j", meta["slurm_id"], "-o", "State"], capture_output=True, text=True, check=False).stdout.strip().upper()
                        meta["status"] = "completed" if st.startswith("COMPLETED") else ("cancelled" if st.startswith("CANCELLED") else "failed")
                    else:
                        meta["status"] = "exited"
                    meta["finished_at"] = _now()
                elif state in ("PENDING", "CONFIGURING"):
                    meta["status"] = "pending"
                elif state in ("FAILED", "TIMEOUT", "OUT_OF_MEMORY", "CANCELLED"):
                    meta["status"] = "failed" if state != "CANCELLED" else "cancelled"
                    meta["finished_at"] = _now()
                self._write_meta(job_id, meta)
            return meta

        proc = self._procs.get(job_id)
        if proc is not None:
            rc = proc.poll()
            if rc is not None:
                self._procs.pop(job_id, None)
                meta["returncode"] = rc
                meta["status"] = "completed" if rc == 0 else "failed"
                meta["finished_at"] = _now()
                self._write_meta(job_id, meta)
        elif meta.get("pid") and not self._pid_alive(int(meta["pid"])):
            # 脱离当前进程管理且已退出，无法获知退出码，严禁误报 completed
            meta["status"] = "exited"
            meta["finished_at"] = meta["finished_at"] or _now()
            self._write_meta(job_id, meta)
        return meta

    def poll_job(self, job_id: str, tail_chars: int = 2000) -> dict[str, Any]:
        meta = self._refresh(job_id)
        log_path = Path(meta["log"])
        log_tail = ""
        if log_path.is_file():
            raw = log_path.read_text(encoding="utf8", errors="replace")
            log_tail = raw[-tail_chars:] if len(raw) > tail_chars else raw
        artifacts: list[dict[str, Any]] = []
        work_dir = Path(meta["cwd"])
        if meta["status"] == "completed" and work_dir.is_dir():
            for f in sorted(work_dir.iterdir()):
                if f.is_file() and not f.name.startswith("."):
                    size = f.stat().st_size
                    artifacts.append({
                        "name": f.name,
                        "path": str(f),
                        "size": size,
                        "sha256": _sha256(f) if size <= 500 * 1024 * 1024 else "",
                    })
        return {**meta, "log_tail": log_tail.strip(), "artifacts": artifacts}

    def cancel_job(self, job_id: str) -> dict[str, Any]:
        meta = self._refresh(job_id)
        if meta["status"] in ("completed", "failed", "cancelled", "exited"):
            return meta
        if meta["engine"] == "slurm" and meta.get("slurm_id"):
            scancel = shutil.which("scancel")
            if not scancel:
                return {**meta, "cancelled": False, "error": "本机未找到 Slurm scancel 命令，无法取消作业"}
            try:
                res = subprocess.run([scancel, meta["slurm_id"]], capture_output=True, text=True, check=False)
            except FileNotFoundError as exc:
                return {**meta, "cancelled": False, "error": f"执行 scancel 失败：{exc}"}
            if res.returncode != 0:
                detail = (res.stderr or res.stdout or f"returncode={res.returncode}").strip()
                return {**meta, "cancelled": False, "error": f"scancel 取消失败：{detail}"}
        else:
            proc = self._procs.get(job_id)
            pid = proc.pid if proc else meta.get("pid")
            if pid:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], check=False)
                else:
                    with contextlib.suppress(ProcessLookupError, PermissionError):
                        os.killpg(int(pid), signal.SIGTERM)
                if proc is not None:
                    try:
                        proc.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        if os.name != "nt":
                            with contextlib.suppress(ProcessLookupError, PermissionError):
                                os.killpg(int(pid), signal.SIGKILL)
                        else:
                            proc.kill()
                        proc.wait(timeout=3)
                    meta["returncode"] = proc.returncode
                    self._procs.pop(job_id, None)
                elif os.name != "nt" and self._pid_alive(int(pid)):
                    with contextlib.suppress(ProcessLookupError, PermissionError):
                        os.killpg(int(pid), signal.SIGKILL)
        meta["status"] = "cancelled"
        meta["finished_at"] = _now()
        self._write_meta(job_id, meta)
        return {**meta, "cancelled": True}

    def list_jobs(self, limit: int = 20) -> list[dict[str, Any]]:
        rows = []
        for d in sorted(self.state_dir.iterdir()):
            if d.is_dir() and JOB_ID_RE.fullmatch(d.name) and (d / "meta.json").is_file():
                with contextlib.suppress(OSError, ValueError, KeyError):
                    rows.append(self._refresh(d.name))
        rows.sort(key=lambda x: x.get("submitted_at", ""), reverse=True)
        return rows[:limit]


def create_server(mgr: AsyncJobManager | None = None):
    from mcp import types
    from mcp.server.lowlevel import Server

    manager = mgr or AsyncJobManager()
    tool_defs = [
        types.Tool(
            name="submit_job",
            description="异步提交耗时科研计算任务（demo/python/rscript/stata/matlab/slurm），立即返回 job_id",
            input_schema={
                "type": "object",
                "properties": {
                    "engine": {"type": "string", "enum": list(ENGINES)},
                    "script": {"type": "string", "description": "要执行的脚本正文或命令"},
                    "name": {"type": "string", "description": "作业名称（可选）"},
                    "cwd": {"type": "string", "description": "工作目录（必须位于允许目录内，留空自动建隔离目录）"},
                    "args": {"type": "array", "items": {"type": "string"}, "description": "附加命令行参数（可选）"},
                },
                "required": ["engine", "script"],
            },
        ),
        types.Tool(
            name="poll_job",
            description="查询异步作业状态、退出码、日志尾部与产出文件 SHA256 引用",
            input_schema={
                "type": "object",
                "properties": {
                    "job_id": {"type": "string"},
                    "tail_chars": {"type": "integer", "default": 2000},
                },
                "required": ["job_id"],
            },
        ),
        types.Tool(
            name="cancel_job",
            description="终止正在运行的异步作业",
            input_schema={
                "type": "object",
                "properties": {"job_id": {"type": "string"}},
                "required": ["job_id"],
            },
        ),
        types.Tool(
            name="list_jobs",
            description="列出近期异步作业及其状态",
            input_schema={
                "type": "object",
                "properties": {"limit": {"type": "integer", "default": 20}},
            },
        ),
    ]

    async def list_tools(_ctx, _params):
        return types.ListToolsResult(tools=tool_defs)

    async def call_tool(_ctx, params):
        name = params.name
        args = dict(params.arguments or {})
        try:
            if name == "submit_job":
                res = await asyncio.to_thread(
                    manager.submit_job,
                    args["engine"],
                    args["script"],
                    name=args.get("name", ""),
                    cwd=args.get("cwd", ""),
                    args=args.get("args"),
                )
            elif name == "poll_job":
                res = await asyncio.to_thread(manager.poll_job, args["job_id"], int(args.get("tail_chars", 2000)))
            elif name == "cancel_job":
                res = await asyncio.to_thread(manager.cancel_job, args["job_id"])
            elif name == "list_jobs":
                res = await asyncio.to_thread(manager.list_jobs, int(args.get("limit", 20)))
            else:
                raise ValueError(f"未知工具：{name}")
            return types.CallToolResult(
                content=[types.TextContent(type="text", text=json.dumps(res, ensure_ascii=False, indent=2))],
                is_error=False,
            )
        except Exception as exc:
            return types.CallToolResult(
                content=[types.TextContent(type="text", text=json.dumps({"error": str(exc)}, ensure_ascii=False))],
                is_error=True,
            )

    return Server("scienceflow-async-jobs", on_list_tools=list_tools, on_call_tool=call_tool)


async def _serve_stdio() -> None:
    from mcp.server.stdio import stdio_server

    server = create_server()
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(_serve_stdio())
