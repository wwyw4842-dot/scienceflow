"""把 Codex 关好：只留我们给的工具。

Codex 是写代码用的，默认能跑命令、读写文件、上网、派子 Agent。下面每一项都用真的 Codex 试过，
升级版本后要重新试：python -m backend.agents.check
"""
import json
import os
from pathlib import Path

MODE = "read-only"
_OFF = """
    shell_tool unified_exec multi_agent multi_agent_v2 code_mode code_mode_host
    view_image image_generation sleep_tool goals hooks memories
    apps plugins remote_plugin tool_suggest skill_mcp_dependency_install workspace_dependencies
    browser_use browser_use_external in_app_browser computer_use
""".split()


class Unsafe(RuntimeError):
    """没关好，不能开工"""


def home() -> Path:
    """Codex 专用目录。不能用个人的 ~/.codex：里面的插件、MCP、规则文件会一起被带进来"""
    path = Path(os.environ.get("SF_CODEX_HOME") or "~/.scienceflow/codex").expanduser().resolve()
    mine = Path("~/.codex").expanduser().resolve()
    # macOS 上大小写不同也是同一个目录，所以不能只比名字
    if path == mine or (path.exists() and mine.exists() and path.samefile(mine)):
        raise Unsafe("SF_CODEX_HOME 不能是个人的 ~/.codex")
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.mkdir(exist_ok=True, mode=0o700)
    path.chmod(0o700)
    return path


def config(model: str | None = None) -> dict:
    return {
        **({"model": model} if model else {}),
        "web_search": "disabled",
        "project_doc_max_bytes": 0,
        "agents": {"enabled": False},
        "skills": {"include_instructions": False, "bundled": {"enabled": False}},
        "orchestrator": {"skills": {"enabled": False}},
        "features": {k: False for k in _OFF},
    }


def env(codex_home: Path, model: str | None = None, key: str | None = None) -> dict[str, str]:
    """给适配器的环境变量。只给用得到的，后端自己的密钥不往下传"""
    keep = {k: os.environ[k] for k in ("PATH", "HOME", "HTTPS_PROXY", "NO_PROXY") if os.environ.get(k)}
    if key:
        keep["CODEX_API_KEY"] = key
    return {**keep, "CODEX_HOME": str(codex_home), "CODEX_CONFIG": json.dumps(config(model)), "INITIAL_AGENT_MODE": MODE, "NO_BROWSER": "1"}


def check_mode(modes) -> None:
    """模式名写错时，适配器不报错，会悄悄换成能写文件的模式，所以开完会话一定要核对"""
    now = modes.current_mode_id if modes else None
    if now != MODE:
        raise Unsafe(f"Codex 现在是 {now} 模式，不是 {MODE}")
