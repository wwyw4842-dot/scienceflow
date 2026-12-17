"""把 Codex 关好：只留我们给的工具、技能，和登记过的 MCP、插件。

Codex 是写代码用的，默认能跑命令、读写文件、上网、派子 Agent。下面每一项都用真的 Codex 试过，
升级版本后要重新试：python -m backend.agents.check
"""
import contextlib
from contextvars import ContextVar
import json
import os
import signal
import subprocess
from pathlib import Path

# 后台任务和工作线程沿用发起请求时的课题组目录。
workspace: ContextVar[Path | None] = ContextVar("workspace", default=None)
MODE = "read-only"
_OFF = """
    shell_tool unified_exec multi_agent multi_agent_v2 code_mode code_mode_host
    view_image image_generation sleep_tool goals hooks memories
    apps remote_plugin tool_suggest skill_mcp_dependency_install workspace_dependencies
    browser_use browser_use_external in_app_browser computer_use
    omit_skill_descriptions
""".split()


class Unsafe(RuntimeError):
    """没关好，不能开工"""


def home(who: str = "") -> Path:
    """Codex 专用目录。who：用自己的 key 的人，各用各的，会话和登录都不混。空着是这台电脑上登录的账号。不能用个人的 ~/.codex：里面的插件、MCP、规则文件会一起被带进来"""
    path = workspace.get() or Path(os.environ.get("SF_CODEX_HOME") or "~/.scienceflow/codex").expanduser().resolve()
    mine = Path("~/.codex").expanduser().resolve()
    # macOS 上大小写不同也是同一个目录，所以不能只比名字
    if path == mine or (path.exists() and mine.exists() and path.samefile(mine)):
        raise Unsafe("SF_CODEX_HOME 不能是个人的 ~/.codex")
    for p in (path, path.parent / "people" / who / "codex") if who else (path,):
        p.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        p.mkdir(exist_ok=True, mode=0o700)
        p.chmod(0o700)
    if who:                                                    # 插件装在共用的那份里，大家一起用
        for name in ("plugins", "config.toml"):
            if (path / name).exists() and not (p / name).exists():
                with contextlib.suppress(OSError):             # Windows 上可能不让建，那就没有插件
                    (p / name).symlink_to(path / name)
    return p


def write(path: Path, text: str) -> None:
    """先写到旁边再换过去，中途断电也不会留下半个文件。从一开始就只有自己能读"""
    tmp = path.with_name(path.name + ".tmp")
    tmp.unlink(missing_ok=True)
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf8") as f:
        f.write(text)
    os.replace(tmp, path)


def config(model: str | None = None, plugins: dict[str, bool] | None = None) -> dict:
    """plugins：装了哪些插件，各自开着没有。一个都没开，就整个关掉"""
    plugins = plugins or {}
    return {
        **({"model": model} if model else {}),
        "web_search": "disabled",
        "project_doc_max_bytes": 0,
        "agents": {"enabled": False},
        # 技能只认工具箱里的，说明也给它看，它才知道什么时候用
        "skills": {"include_instructions": True, "bundled": {"enabled": False}},
        "orchestrator": {"skills": {"enabled": False}},
        "features": {**{k: False for k in _OFF}, "plugins": any(plugins.values())},
        **({"plugins": {k: {"enabled": on} for k, on in plugins.items()}} if plugins else {}),
    }


def some(*names: str) -> dict[str, str]:
    """只挑这几个环境变量往下传。Windows 上少了后面那几个，程序起不来"""
    system = ("SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP") if os.name == "nt" else ()
    return {k: os.environ[k] for k in ("PATH", *names, *system) if os.environ.get(k)}


def kill(pid: int) -> None:
    """停掉它，连同它起的别的程序。开的时候要写 start_new_session=True"""
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        return
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(pid, signal.SIGKILL)


def base(codex_home: Path) -> dict[str, str]:
    """起 Codex、跑它的命令都用这几个。只给用得到的，后端自己的密钥不往下传。

    HOME 也换成专用的：不换的话，这台电脑主人的几十个私人技能（~/.agents/skills）会全部带进来。
    """
    own = codex_home.parent / "home"
    own.mkdir(parents=True, exist_ok=True, mode=0o700)
    keep = some("HTTPS_PROXY", "NO_PROXY", "CODEX_PATH")
    if os.name == "nt":
        keep |= {"USERPROFILE": str(own), "APPDATA": str(own / "AppData/Roaming"), "LOCALAPPDATA": str(own / "AppData/Local")}
    # 下载过的适配器还放在原来的地方，不用再下一遍
    return {**keep, "HOME": str(own), "CODEX_HOME": str(codex_home), "npm_config_cache": os.environ.get("npm_config_cache") or str(Path.home() / ".npm")}


def env(codex_home: Path, model: str | None = None, key: str | None = None, plugins: dict[str, bool] | None = None) -> dict[str, str]:
    """给适配器的环境变量"""
    return {**base(codex_home), **({"CODEX_API_KEY": key} if key else {}),
            "CODEX_CONFIG": json.dumps(config(model, plugins)), "INITIAL_AGENT_MODE": MODE, "NO_BROWSER": "1"}


def check_mode(modes) -> None:
    """模式名写错时，适配器不报错，会悄悄换成能写文件的模式，所以开完会话一定要核对"""
    now = modes.current_mode_id if modes else None
    if now != MODE:
        raise Unsafe(f"Codex 现在是 {now} 模式，不是 {MODE}")
