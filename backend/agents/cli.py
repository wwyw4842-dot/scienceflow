"""ScienceFlow 命令行工具（`science`）：模仿 `orca` CLI 的本机控制、模型切换、派活与自描述全局技能入口。

用法示例：
  science status --json
  science model list --json
  science model set Deepseek-v4.1-flash --provider codebuddy --json
  science engine set codebuddy --json
  science chat --bot write --text "把第一段改简练一点" --wait --json
  science runs --limit 10 --json
  science steer --run r12 --how say --words "换用保守学术语气" --json
  science folder set /path/to/data --bot stat --json
  science files list --json
  science skills get science-cli
  science skills install --json
"""
import argparse
import asyncio
import contextlib
import json
import os
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from ..tools.catalog import BOTS, PEOPLE
from . import keys, lock

ROOT = Path(__file__).resolve().parents[2]

SKILL_STUB = """---
name: science-cli
description: 通过 `science` CLI 操控本机 ScienceFlow 科研工作台：查询状态、切换模型与引擎（Codex/CodeBuddy）、向各科研 Bot 对话派活与中途插话、管理工作文件夹与全组资料。
---

# Science CLI

本发现桩从当前机器安装的 `science` 可执行文件加载版本严格对齐的完整操作指南。

## 解析可执行文件

- 若环境变量 `SCIENCE_CLI_COMMAND` 已设置，优先使用该路径；
- 否则使用 `science`（默认安装在 `~/.local/bin/science`）。

## 运行前先加载完整指南

```text
science skills get science-cli
```

不加 `--json` 直接运行 `science skills get science-cli` 获取完整 Markdown 命令手册；其余业务命令优先加 `--json` 获取结构化输出。
"""

SKILL_FULL = """---
name: science-cli
description: 通过 `science` CLI 操控本机 ScienceFlow 科研工作台：查询状态、切换模型与引擎（Codex/CodeBuddy）、向各科研 Bot 对话派活与中途插话、管理工作文件夹与全组资料。
---

# Science CLI 完整操作指南

当需要通过命令行或外部智能体操控本机正在运行（或离线配置态）的 ScienceFlow 工作台时使用 `science`。

## 全局参数与环境变量

- `--url <url>`：本机服务地址，默认读取 `$SCIENCE_URL` 或 `http://127.0.0.1:${SF_PORT:-8766}`。
- `--as <jia|yi|pi>`：当前操作成员身份（默认读取 `$SCIENCE_AS` 或 `jia`；`jia`=甲、`yi`=乙、`pi`=张老师）。
- `--json`：输出 `{"ok": true, "result": ...}` 结构化 JSON（供智能体和脚本解析）。

## 常用命令速查

### 1. 状态、模型与引擎切换（在线/离线均可用）

```bash
# 查看服务在线状态、当前激活引擎（codebuddy/codex）、当前模型与可用模型列表
science status --json

# 列出双引擎配置与网关自动发现的模型清单
science model list --as jia --json

# 一键切换当前模型（在线时自动触发引擎热重载，无需重填 key）
science model set Deepseek-v4.1-flash --provider codebuddy --as jia --json
science model set qwen3.7-plus --provider codex --as jia --json

# 一键切换底层 Agent 引擎（codebuddy 或 codex）
science engine set codebuddy --as jia --json
science engine set codex --as jia --json

# 安全写入自定义网关与 API key（通过 stdin 传入密钥，避免出现在 ps 或历史记录中）
printf '%s' "$MY_API_KEY" | science key set --provider codebuddy --base-url https://example.com/v1 --model qwen3.7-plus --key-stdin --json
```

### 2. 跟科研 Bot 对话、派活与流式等待结果

核心 Bot ID：`main`（Orchestrator）、`write`（Writer）、`stat`（Analyst）、`check`（Verifier）、`gate`（Gate），以及 `science bots list` 查到的自建 Bot ID。所有预置与自建 Bot 均采用统一的模块封装架构，支持自定义名称、职责、挂载模块（`memory,norms,notes,stats,tables,checks,messages`）与读写权限（`canWriteDraft` / `canSaveTable`）。

```bash
# 向 Bot 发送指令并等待整趟任务完成（默认 --wait，实时等待 SSE end 事件返回）
science chat --bot write --text "写两句制造业数字化转型的学术引言" --json

# 在指定子对话 thread 中继续聊，或投递公开任务（--public）
science chat --bot main --thread exp-1 --public --text "派发工作流交叉核对引言" --json

# 仅投递后台执行、不阻塞等待
science chat --bot stat --text "跑一遍基准回归" --no-wait --json
```

### 3. 查看运行记录与中途打断 / 插话引导（Steer）

```bash
# 查看最近运行记录与状态
science runs --limit 15 --json

# 中途插话引导整趟任务（--sub 0）或指定子 Agent（如 --sub 2）
science steer --run r12 --how say --sub 0 --words "全部改用保守学术语气" --json

# 暂停或恢复任务
science steer --run r12 --how stop --sub 0 --json
science steer --run r12 --how go --sub 0 --json
```

### 4. 管理 Bot、工作文件夹与全组共享资料

```bash
# 查看或新建自定义 Bot
science bots list --json
science bots create --name "审稿助手" --job "专门挑逻辑漏洞和缺出处断言" --json

# 查看或绑定对话工作目录（Bot 跑 Python 与读写数据的真实目录）
science folder list --bot stat --json
science folder set /path/to/dataset --bot stat --json

# 查看、上传或删除全组共享资料（CSV / 图表 / 文档）
science files list --json
science files upload ./result.csv --json
science files drop f0123456789ab --json
```
"""


class CliError(RuntimeError):
    pass


def _default_url() -> str:
    if env := (os.environ.get("SCIENCE_URL") or "").strip():
        return env.rstrip("/")
    port = (os.environ.get("SF_PORT") or "8766").strip()
    return f"http://127.0.0.1:{port}"


def _http(base_url: str, method: str, path: str, body: object = None, *, headers: dict[str, str] | None = None, timeout: float = 30.0) -> dict:
    hdrs = {"x-sf-providers": "1", **(headers or {})}
    data: bytes | None = None
    if isinstance(body, (bytes, bytearray)):
        data = bytes(body)
        hdrs.setdefault("content-type", "application/octet-stream")
    elif body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf8")
        hdrs.setdefault("content-type", "application/json")
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf8", errors="replace")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf8", errors="replace")
        exc.close()
        try:
            err = json.loads(raw).get("error") or raw
        except ValueError:
            err = raw or f"HTTP {exc.code}"
        raise CliError(str(err).strip()) from None


def _online(base_url: str, who: str) -> dict | None:
    try:
        return _http(base_url, "GET", f"/api/hello?as={urllib.parse.quote(who)}", timeout=2.5)
    except (OSError, CliError):
        return None


def _launcher_script(root: Path) -> str:
    return f"""#!/bin/sh
ROOT={json.dumps(str(root))}
if [ -x "$ROOT/.venv/bin/python" ]; then
  exec "$ROOT/.venv/bin/python" "$ROOT/backend/cli.py" "$@"
fi
for p in python3.14 python3.13 python3.12 python3.11 python3; do
  if command -v "$p" >/dev/null 2>&1; then
    exec "$p" "$ROOT/backend/cli.py" "$@"
  fi
done
echo "science: Python 3.11+ not found" >&2
exit 1
"""


def _ensure_domain_row(domain_file: Path, row: str) -> bool:
    if not domain_file.is_file():
        return False
    text = domain_file.read_text(encoding="utf8")
    if "`science-cli`" in text:
        return False
    lines = text.rstrip("\n").splitlines()
    lines.append(row)
    domain_file.write_text("\n".join(lines) + "\n", encoding="utf8")
    return True


def install_global_skill(root: Path = ROOT, *, host: bool = True, force: bool = False) -> dict:
    """自动安装 `~/.local/bin/science`，并注册到 ScienceFlow 内部全组技能架与宿主全局技能目录。"""
    installed: dict[str, object] = {}

    # 1. ScienceFlow 内部全组全局技能（流程配方 -> 全组技能）
    team_skill = lock.home().parent / "toolbox/team/.agents/skills/science-cli/SKILL.md"
    team_skill.parent.mkdir(parents=True, exist_ok=True)
    meta = {"by": "pi", "bot": "main", "at": "2026-12-17T00:00:00+00:00", "run": "builtin", "version": "1"}
    body_lines = SKILL_FULL.split("---\n", 2)[-1].strip()
    team_doc = (
        "---\n"
        f"name: {json.dumps('science-cli')}\n"
        f"description: {json.dumps('通过 science CLI 查询与控制 ScienceFlow 状态、切换模型/引擎、派发科研任务与管理资料', ensure_ascii=False)}\n"
        f"metadata: {json.dumps(meta, ensure_ascii=False)}\n"
        "---\n\n"
        f"{body_lines}\n"
    )
    lock.write(team_skill, team_doc)
    installed["toolboxSkill"] = str(team_skill)

    if not host:
        return installed

    home = Path.home()
    # 2. 本机可执行命令 ~/.local/bin/science
    bin_dir = home / ".local/bin"
    with contextlib.suppress(OSError):
        bin_dir.mkdir(parents=True, exist_ok=True)
        target_bin = bin_dir / ("science.cmd" if os.name == "nt" else "science")
        if os.name == "nt":
            py = root / ".venv/Scripts/python.exe"
            entry = root / "backend/cli.py"
            cmd_txt = f'@echo off\r\nif exist "{py}" ("{py}" "{entry}" %*) else (python "{entry}" %*)\r\n'
            target_bin.write_text(cmd_txt, encoding="utf8")
        else:
            target_bin.write_text(_launcher_script(root), encoding="utf8")
            target_bin.chmod(target_bin.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        installed["binary"] = str(target_bin)

    # 3. 宿主全局技能 ~/.agents/skills/science-cli/SKILL.md（对齐 orca-cli 发现桩结构；已存在时不盲目覆盖）
    agents_skills = home / ".agents/skills"
    with contextlib.suppress(OSError):
        skill_dir = agents_skills / "science-cli"
        skill_dir.mkdir(parents=True, exist_ok=True)
        skill_md = skill_dir / "SKILL.md"
        if force or not skill_md.exists():
            skill_md.write_text(SKILL_STUB, encoding="utf8")
        installed["globalSkill"] = str(skill_md)

        claude_skills = home / ".claude/skills"
        if claude_skills.is_dir():
            link = claude_skills / "science-cli"
            if not link.exists() and not link.is_symlink():
                link.symlink_to(Path("../../.agents/skills/science-cli"))
            installed["claudeSkill"] = str(link)

        router_domains = agents_skills / "skill-router/domains"
        if router_domains.is_dir():
            row = "| `science-cli` | 通过 `science` CLI 操控本机 ScienceFlow 工作台：状态查询、模型与引擎切换、向科研 Bot 派活与插话、管理目录与资料 |  | ScienceFlow（`science` CLI） | `~/.agents/skills/science-cli/SKILL.md` | 原生 |"
            _ensure_domain_row(router_domains / "agent_tooling.md", row)
            _ensure_domain_row(router_domains / "science_research.md", row)
    return installed


def _wait_for_run(base_url: str, who: str, run_id: str, timeout: float) -> dict:
    deadline = time.monotonic() + timeout
    req = urllib.request.Request(f"{base_url}/api/events?as={urllib.parse.quote(who)}&after=0")
    talks: list[str] = []
    steps: list[dict] = []
    paras: list[dict] = []
    end_data: dict | None = None
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        while time.monotonic() < deadline:
            raw_line = resp.readline()
            if not raw_line:
                break
            line = raw_line.decode("utf8", errors="replace").strip()
            if not line.startswith("data: "):
                continue
            ev = json.loads(line[6:])
            ev_run = str(ev.get("run") or "")
            if ev_run != run_id and not ev_run.startswith(f"{run_id}/"):
                continue
            kind, data = ev.get("kind"), ev.get("data") or {}
            if kind == "talk" and data.get("text"):
                talks.append(str(data["text"]))
            elif kind == "step":
                steps.append({"tool": data.get("tool"), "ok": data.get("ok"), "line": data.get("line")})
            elif kind == "para" and data.get("how") != "note":
                paras.append({"n": data.get("n"), "part": data.get("part"), "how": data.get("how"), "segs": data.get("segs")})
            elif kind == "end" and ev_run == run_id:
                end_data = data
                break
    if end_data is None:
        raise CliError(f"等待 {run_id} 超时（{timeout:g}s），任务仍在后台运行")
    return {"run": run_id, **end_data, "talks": talks, "steps": steps, "written": paras}


def _read_events(base_url: str, who: str) -> list[dict]:
    if _online(base_url, who):
        req = urllib.request.Request(f"{base_url}/api/events?as={urllib.parse.quote(who)}&after=0")
        events: list[dict] = []
        with contextlib.suppress(OSError, TimeoutError):
            # 读完现有积压历史后到下一条心跳即停
            with urllib.request.urlopen(req, timeout=2.0) as resp:
                t0 = time.monotonic()
                while time.monotonic() - t0 < 1.5:
                    raw = resp.readline()
                    if not raw:
                        break
                    txt = raw.decode("utf8", errors="replace").strip()
                    if txt.startswith("data: "):
                        events.append(json.loads(txt[6:]))
                    elif txt == ": 还在":
                        break
        if events:
            return events
    ev_file = lock.home().parent / "events.jsonl"
    if not ev_file.is_file():
        return []
    out = []
    for ln in ev_file.read_text(encoding="utf8").splitlines():
        if ln.strip():
            with contextlib.suppress(ValueError):
                ev = json.loads(ln)
                to = ev.get("to")
                if to and to != who:
                    continue
                out.append(ev)
    return out


def _fold_runs(events: list[dict], bot_filter: str = "", limit: int = 20) -> list[dict]:
    runs: dict[str, dict] = {}
    for ev in events:
        rid = str(ev.get("run") or "")
        kind = ev.get("kind")
        data = ev.get("data") or {}
        if kind == "start":
            runs[rid] = {
                "run": rid,
                "bot": data.get("bot", ""),
                "who": data.get("who", ""),
                "by": data.get("by", ""),
                "thread": ev.get("thread", ""),
                "status": "running",
                "task": data.get("line", ""),
                "line": "",
                "at": ev.get("at", ""),
            }
        elif kind == "end" and rid in runs:
            runs[rid]["status"] = "ok" if data.get("ok") else "failed"
            runs[rid]["line"] = data.get("line", "")
    items = list(runs.values())
    if bot_filter:
        items = [r for r in items if r["bot"] == bot_filter]
    return items[-limit:]


def _emit(result: object, as_json: bool) -> int:
    if as_json:
        print(json.dumps({"ok": True, "result": result}, ensure_ascii=False, indent=2))
        return 0
    if isinstance(result, str):
        print(result)
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--url", default=argparse.SUPPRESS, help="ScienceFlow 服务地址（默认 http://127.0.0.1:8766）")
    common.add_argument("--as", dest="who", default=argparse.SUPPRESS, help="操作身份：jia / yi / pi 或数字学号")
    common.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="输出结构化 JSON")

    p = argparse.ArgumentParser(prog="science", description="ScienceFlow 命令行控制与全局技能入口", parents=[common])
    sub = p.add_subparsers(dest="cmd", required=True)

    # status
    sub.add_parser("status", parents=[common], help="查看本机服务、当前引擎与模型状态")

    # model
    mp = sub.add_parser("model", parents=[common], help="查看或切换模型")
    ms = mp.add_subparsers(dest="action", required=True)
    ml = ms.add_parser("list", parents=[common], help="列出引擎与可用模型")
    ml.add_argument("--provider", choices=keys.PROVIDERS, default="")
    mset = ms.add_parser("set", parents=[common], help="切换指定模型")
    mset.add_argument("model", help="目标模型 ID（如 Deepseek-v4.1-flash / qwen3.7-plus）")
    mset.add_argument("--provider", choices=keys.PROVIDERS, default="", help="指定引擎（默认当前激活引擎）")

    # engine
    ep = sub.add_parser("engine", parents=[common], help="查看或切换底层 Agent 引擎（codex / codebuddy）")
    es = ep.add_subparsers(dest="action", required=True)
    es.add_parser("status", parents=[common], help="查看当前引擎")
    eset = es.add_parser("set", parents=[common], help="切换引擎")
    eset.add_argument("provider", choices=keys.PROVIDERS)

    # key
    kp = sub.add_parser("key", parents=[common], help="管理网关请求地址与 API key")
    ks = kp.add_subparsers(dest="action", required=True)
    ks.add_parser("status", parents=[common], help="查看 key 与网关状态（不含明文密钥）")
    kset = ks.add_parser("set", parents=[common], help="设置请求地址、模型或 API key")
    kset.add_argument("--provider", choices=keys.PROVIDERS, default="")
    kset.add_argument("--base-url", default=None, help="OpenAI 兼容网关地址（不传保留旧值，传空字符串清空并恢复官方默认）")
    kset.add_argument("--model", default=None, help="可选模型名（留空自动识别）")
    kset.add_argument("--key", default="", help="API key（推荐改用 --key-stdin）")
    kset.add_argument("--key-stdin", action="store_true", help="从标准输入读取 API key")
    kdrop = ks.add_parser("drop", parents=[common], help="删除已存的 key 与自定义地址")
    kdrop.add_argument("--provider", choices=keys.PROVIDERS, default="codex")

    # bots
    bp = sub.add_parser("bots", parents=[common], help="查看或管理封装的科研 Bot（预置五席 + 自建席位）")
    bs = bp.add_subparsers(dest="action", required=True)
    bs.add_parser("list", parents=[common], help="列出预置 Bot 与自建 Bot 的完整模块封装配置")
    bc = bs.add_parser("create", parents=[common], help="新建自定义封装 Bot")
    bc.add_argument("--name", required=True)
    bc.add_argument("--job", required=True)
    bc.add_argument("--mark", default="")
    bc.add_argument("--color", default="")
    bc.add_argument("--modules", default=None, help="逗号分隔的模块 ID：memory,norms,notes,stats,tables,checks,messages")
    bc.add_argument("--write-draft", dest="write_draft", action="store_true", default=True)
    bc.add_argument("--no-write-draft", dest="write_draft", action="store_false")
    bc.add_argument("--save-table", dest="save_table", action="store_true", default=False)
    bc.add_argument("--no-save-table", dest="save_table", action="store_false")
    bu = bs.add_parser("set", parents=[common], help="修改预置或自建 Bot 的封装属性与模块权限")
    bu.add_argument("--id", required=True)
    bu.add_argument("--name", default=None)
    bu.add_argument("--mark", default=None)
    bu.add_argument("--job", default=None)
    bu.add_argument("--soul", default=None)
    bu.add_argument("--modules", default=None, help="逗号分隔的模块 ID：memory,norms,notes,stats,tables,checks,messages")
    bu.add_argument("--write-draft", dest="write_draft", action="store_true", default=None)
    bu.add_argument("--no-write-draft", dest="write_draft", action="store_false")
    bu.add_argument("--save-table", dest="save_table", action="store_true", default=None)
    bu.add_argument("--no-save-table", dest="save_table", action="store_false")
    bu.add_argument("--reset", action="store_true", help="将预置 Bot 恢复为出厂默认封装")
    bd = bs.add_parser("drop", parents=[common], help="删除自建 Bot")
    bd.add_argument("id")

    # chat
    cp = sub.add_parser("chat", parents=[common], help="跟 Bot 对话或派发科研工作流")
    cp.add_argument("--bot", default="main", help="Bot ID（main/write/stat/check/gate 或自建编号）")
    cp.add_argument("--text", required=True, help="发送的话或任务要求")
    cp.add_argument("--thread", default="", help="子对话编号（默认主对话）")
    cp.add_argument("--public", action="store_true", help="作为全组公开任务发送")
    cp.add_argument("--no-wait", action="store_true", help="仅投递后台执行，不等待完成")
    cp.add_argument("--timeout", type=float, default=300.0, help="等待完成的超时秒数")

    # runs
    rp = sub.add_parser("runs", parents=[common], help="查看最近的运行记录")
    rp.add_argument("--bot", default="", help="按 Bot 过滤")
    rp.add_argument("--limit", type=int, default=20)

    # steer
    sp = sub.add_parser("steer", parents=[common], help="打断、恢复或中途插话引导正在运行的任务")
    sp.add_argument("--run", required=True, help="运行编号（如 r12）")
    sp.add_argument("--how", required=True, choices=("stop", "go", "say"))
    sp.add_argument("--sub", type=int, default=0, help="子 Agent 序号（0 表示整趟/组长）")
    sp.add_argument("--words", default="", help="当 --how say 时插话的内容")

    # folder
    fp = sub.add_parser("folder", parents=[common], help="查看或设置 Bot 干活的本地文件夹")
    fs = fp.add_subparsers(dest="action", required=True)
    fl = fs.add_parser("list", parents=[common])
    fl.add_argument("--bot", default="main")
    fl.add_argument("--thread", default="")
    fset = fs.add_parser("set", parents=[common])
    fset.add_argument("paths", nargs="+")
    fset.add_argument("--bot", default="main")
    fset.add_argument("--thread", default="")
    fdrop = fs.add_parser("drop", parents=[common])
    fdrop.add_argument("path")
    fdrop.add_argument("--bot", default="main")
    fdrop.add_argument("--thread", default="")

    # files
    flp = sub.add_parser("files", parents=[common], help="管理全组共享资料文件")
    fls = flp.add_subparsers(dest="action", required=True)
    fls.add_parser("list", parents=[common])
    fup = fls.add_parser("upload", parents=[common])
    fup.add_argument("path", type=Path)
    fup.add_argument("--name", default="")
    fdel = fls.add_parser("drop", parents=[common])
    fdel.add_argument("id")

    # skills
    skp = sub.add_parser("skills", parents=[common], help="读取或安装 science-cli 全局技能")
    sks = skp.add_subparsers(dest="action", required=True)
    skg = sks.add_parser("get", parents=[common], help="打印版本匹配的 science-cli 完整技能文档")
    skg.add_argument("name", nargs="?", default="science-cli")
    sks.add_parser("install", parents=[common], help="自动安装 science 命令并注册为全局技能")

    return p


def run_cli(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    base_url = (getattr(args, "url", None) or _default_url()).rstrip("/")
    who = (getattr(args, "who", None) or os.environ.get("SCIENCE_AS") or "jia").strip()
    if who not in PEOPLE and not re.fullmatch(r"\d{4,20}", who):
        raise CliError(f"不认识的操作身份：{who}（请使用 jia / yi / pi 或数字学号）")
    as_json = bool(getattr(args, "json", False))

    try:
        if args.cmd == "skills":
            if args.action == "get":
                if args.name not in ("science-cli", "science"):
                    raise CliError(f"未知技能：{args.name}（可用：science-cli）")
                return _emit({"name": "science-cli", "content": SKILL_FULL} if as_json else SKILL_FULL, as_json)
            return _emit(install_global_skill(ROOT, host=True, force=True), as_json)

        hello = _online(base_url, who)

        if args.cmd == "status":
            panel = _http(base_url, "GET", f"/api/key?as={who}") if hello else keys.panel(who)
            active = panel.get("active", "codex")
            cur = panel.get(active) or {}
            return _emit({
                "running": hello is not None,
                "url": base_url,
                "as": who,
                "member": PEOPLE.get(who, who),
                "agentState": hello.get("agent") if hello else "offline",
                "activeEngine": active,
                "activeModel": cur.get("model") or "(default)",
                "availableModels": cur.get("models") or [],
                "baseUrl": cur.get("url") or "(official)",
                "panel": panel,
            }, as_json)

        if args.cmd == "model":
            panel = _http(base_url, "GET", f"/api/key?as={who}") if hello else keys.panel(who)
            if args.action == "list":
                prov = args.provider or panel.get("active", "codex")
                cur = panel.get(prov) or {}
                return _emit({
                    "activeEngine": panel.get("active"),
                    "provider": prov,
                    "currentModel": cur.get("model") or "",
                    "models": cur.get("models") or [],
                    "codex": {"model": panel["codex"].get("model", ""), "models": panel["codex"].get("models", []), "url": panel["codex"].get("url", "")},
                    "codebuddy": {"model": panel["codebuddy"].get("model", ""), "models": panel["codebuddy"].get("models", []), "url": panel["codebuddy"].get("url", "")},
                }, as_json)
            prov = args.provider or panel.get("active", "codex")
            cur_url = (panel.get(prov) or {}).get("url", "")
            if hello:
                updated = _http(base_url, "PUT", f"/api/key?as={who}", {"provider": prov, "key": "", "url": cur_url, "model": args.model})
                if prov != updated.get("active"):
                    updated = _http(base_url, "PUT", f"/api/key?as={who}", {"provider": prov, "useOnly": True})
            else:
                asyncio.run(keys.save(who, "", cur_url, prov, model=args.model))
                updated = keys.switch_agent(who, prov)
            return _emit({"activeEngine": updated.get("active"), "provider": prov, "model": (updated.get(prov) or {}).get("model", args.model)}, as_json)

        if args.cmd == "engine":
            if args.action == "status":
                panel = _http(base_url, "GET", f"/api/key?as={who}") if hello else keys.panel(who)
                return _emit({"activeEngine": panel.get("active"), "panel": panel}, as_json)
            if hello:
                updated = _http(base_url, "PUT", f"/api/key?as={who}", {"provider": args.provider, "useOnly": True})
            else:
                updated = keys.switch_agent(who, args.provider)
            cur = updated.get(args.provider) or {}
            return _emit({"activeEngine": updated.get("active"), "model": cur.get("model", ""), "url": cur.get("url", "")}, as_json)

        if args.cmd == "key":
            if args.action == "status":
                panel = _http(base_url, "GET", f"/api/key?as={who}") if hello else keys.panel(who)
                return _emit(panel, as_json)
            if args.action == "drop":
                res = _http(base_url, "DELETE", f"/api/key?as={who}", {"provider": args.provider}) if hello else keys.drop(who, args.provider)
                return _emit(res, as_json)
            panel = _http(base_url, "GET", f"/api/key?as={who}") if hello else keys.panel(who)
            prov = args.provider or panel.get("active", "codex")
            secret = sys.stdin.read().rstrip("\r\n") if args.key_stdin else args.key
            url_val = args.base_url if args.base_url is not None else (panel.get(prov) or {}).get("url", "")
            payload = {"provider": prov, "key": secret, "url": url_val, **({"model": args.model} if args.model is not None else {})}
            if hello:
                res = _http(base_url, "PUT", f"/api/key?as={who}", payload)
            else:
                asyncio.run(keys.save(who, secret, url_val, prov, model=args.model))
                res = keys.panel(who)
            return _emit(res, as_json)

        if args.cmd == "runs":
            events = _read_events(base_url, who)
            return _emit({"runs": _fold_runs(events, args.bot, args.limit)}, as_json)

        if not hello:
            raise CliError(f"本机 ScienceFlow 服务未启动（{base_url}）。请先运行 `python start.py` 或双击 `启动.command`。")

        if args.cmd == "bots":
            parse_mods = lambda raw: [m.strip() for m in raw.split(",") if m.strip()] if raw is not None else None  # noqa: E731
            if args.action == "list":
                all_data = _http(base_url, "GET", f"/api/bots?as={who}&all=1")
                return _emit({"core": all_data.get("presets", []), "custom": all_data.get("custom", [])}, as_json)
            if args.action == "create":
                mods = parse_mods(args.modules)
                body = {
                    "name": args.name,
                    "job": args.job,
                    "color": args.color,
                    **({"mark": args.mark} if args.mark else {}),
                    **({"modules": mods} if mods is not None else {}),
                    "canWriteDraft": bool(args.write_draft),
                    "canSaveTable": bool(args.save_table),
                }
                return _emit(_http(base_url, "POST", f"/api/bots?as={who}", body), as_json)
            if args.action == "set":
                mods = parse_mods(args.modules)
                body = {
                    "id": args.id,
                    **{k: v for k, v in (("name", args.name), ("mark", args.mark), ("job", args.job), ("soul", args.soul)) if v is not None},
                    **({"modules": mods} if mods is not None else {}),
                    **({"canWriteDraft": args.write_draft} if args.write_draft is not None else {}),
                    **({"canSaveTable": args.save_table} if args.save_table is not None else {}),
                    **({"reset": True} if args.reset else {}),
                }
                return _emit(_http(base_url, "POST", f"/api/bots/set?as={who}", body), as_json)
            return _emit(_http(base_url, "POST", f"/api/bots/drop?as={who}", {"id": args.id}), as_json)

        if args.cmd == "chat":
            endpoint = "/api/say" if args.public else "/api/chat"
            sent = _http(base_url, "POST", f"{endpoint}?as={who}", {"bot": args.bot, "thread": args.thread, "text": args.text})
            if args.no_wait:
                return _emit(sent, as_json)
            done = _wait_for_run(base_url, who, sent["run"], args.timeout)
            if not as_json:
                return _emit(done.get("line") or json.dumps(done, ensure_ascii=False), False)
            return _emit(done, True)

        if args.cmd == "steer":
            body = {"run": args.run, "n": args.sub, "how": args.how, **({"words": args.words} if args.how == "say" else {})}
            return _emit(_http(base_url, "POST", f"/api/steer?as={who}", body), as_json)

        if args.cmd == "folder":
            if args.action == "list":
                q = urllib.parse.urlencode({"as": who, "bot": args.bot, "thread": args.thread})
                return _emit(_http(base_url, "GET", f"/api/folder?{q}"), as_json)
            if args.action == "set":
                resolved = [str(Path(x).expanduser().resolve()) for x in args.paths]
                return _emit(_http(base_url, "POST", f"/api/folder?as={who}", {"bot": args.bot, "thread": args.thread, "paths": resolved}), as_json)
            resolved_one = str(Path(args.path).expanduser().resolve())
            return _emit(_http(base_url, "POST", f"/api/folder?as={who}", {"bot": args.bot, "thread": args.thread, "how": "drop", "path": resolved_one}), as_json)

        if args.cmd == "files":
            if args.action == "list":
                return _emit(_http(base_url, "GET", f"/api/files?as={who}"), as_json)
            if args.action == "upload":
                p_in: Path = args.path.expanduser().resolve()
                if not p_in.is_file():
                    raise CliError(f"找不到文件：{p_in}")
                q = urllib.parse.urlencode({"as": who, "name": args.name or p_in.name})
                return _emit(_http(base_url, "POST", f"/api/files?{q}", p_in.read_bytes()), as_json)
            return _emit(_http(base_url, "POST", f"/api/files/drop?as={who}", {"id": args.id}), as_json)

        raise CliError(f"未知命令：{args.cmd}")
    except CliError as exc:
        if as_json:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        else:
            print(f"错误：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(run_cli())
