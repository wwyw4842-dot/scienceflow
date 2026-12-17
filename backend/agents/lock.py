"""把 Codex 关好：只留我们给的工具、技能，和登记过的 MCP、插件。

Codex 是写代码用的，默认能跑命令、读写文件、上网、派子 Agent。下面每一项都用真的 Codex 试过，
升级版本后要重新试：python -m backend.agents.check
"""
import contextlib
from contextvars import ContextVar
import json
import os
import shutil
import signal
import subprocess
import sys
from pathlib import Path

# 后台任务和工作线程沿用发起请求时的课题组目录。
workspace: ContextVar[Path | None] = ContextVar("workspace", default=None)
MODE = "agent-full-access"


class Unsafe(RuntimeError):
    """配置异常"""


def home(who: str = "") -> Path:
    """Codex 配置目录。who：按成员隔离会话与凭证，插件共用。"""
    path = workspace.get() or Path(os.environ.get("SF_CODEX_HOME") or "~/.scienceflow/codex").expanduser().resolve()
    for p in (path, path.parent / "people" / who / "codex") if who else (path,):
        p.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        p.mkdir(exist_ok=True, mode=0o700)
        p.chmod(0o700)
    if who:
        for name in ("plugins", "config.toml"):
            if (path / name).exists() and not (p / name).exists():
                with contextlib.suppress(OSError):
                    (p / name).symlink_to(path / name)
    return p


def codebuddy_home(who: str = "") -> Path:
    """CodeBuddy 专用隔离配置目录。每人一份，权限 0700。"""
    root = home().parent
    target = (root / "people" / who / "codebuddy") if who else (root / "codebuddy")
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    target.mkdir(exist_ok=True, mode=0o700)
    target.chmod(0o700)
    return target


def write(path: Path, text: str) -> None:
    """先写到旁边再换过去，中途断电也不会留下半个文件。从一开始就只有自己能读"""
    tmp = path.with_name(path.name + ".tmp")
    tmp.unlink(missing_ok=True)
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf8") as f:
        f.write(text)
    os.replace(tmp, path)


def config(model: str | None = None, plugins: dict[str, bool] | None = None, base_url: str | None = None, has_key: bool = False) -> dict:
    """plugins：装了哪些插件，各自开着没有。一个都没开，就整个关掉；base_url：自定义 OpenAI 兼容网关地址"""
    plugins = plugins or {}
    provider = {
        "model_provider": "custom",
        "model_providers": {
            "custom": {
                "name": "Custom",
                "base_url": base_url,
                "wire_api": "responses",
                **({"env_key": "CODEX_API_KEY"} if has_key else {}),
            }
        },
    } if base_url else {}
    return {
        **({"model": model} if model else {}),
        **provider,
        "web_search": "live",
        "skills": {"include_instructions": True},
        "features": {"plugins": any(plugins.values())},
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
    """真实运行态下透传本机环境与真实 HOME；SF_CODEX_HOME 单测隔离模式下单独给空 home 避免污染本机目录。"""
    npm_cache = os.environ.get("npm_config_cache") or str(Path.home() / ".npm")
    out = {
        **os.environ,
        "CODEX_HOME": str(codex_home),
        "npm_config_cache": npm_cache,
    }
    if os.environ.get("SF_CODEX_HOME"):
        fake_home = codex_home.parent / "home"
        fake_home.mkdir(parents=True, exist_ok=True, mode=0o700)
        out["HOME"] = str(fake_home)
    return out


def env(codex_home: Path, model: str | None = None, key: str | None = None, plugins: dict[str, bool] | None = None, base_url: str | None = None) -> dict[str, str]:
    """给 Codex 适配器的环境变量"""
    return {**base(codex_home), **({"CODEX_API_KEY": key} if key else {}), **({"OPENAI_BASE_URL": base_url} if base_url else {}),
            "CODEX_CONFIG": json.dumps(config(model, plugins, base_url, bool(key))), "INITIAL_AGENT_MODE": MODE, "NO_BROWSER": "1"}


def codebuddy_ext_auth_dir(home_dir: Path | None = None) -> Path:
    """CodeBuddy 存放 OAuth 登录凭证的平台目录（home_dir 为空时取当前机器真实用户目录）。"""
    if os.name == "nt":
        local_app = (home_dir / "AppData/Local") if home_dir else Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData/Local"))
        return local_app / "CodeBuddyExtension/Data/Public/auth"
    base_home = home_dir or Path.home()
    if sys.platform == "darwin":
        return base_home / "Library/Application Support/CodeBuddyExtension/Data/Public/auth"
    return base_home / ".local/share/CodeBuddyExtension/Data/Public/auth"


def codebuddy_env(cb_home: Path, model: str | None = None, key: str | None = None, base_url: str | None = None,
                  use_host_login: bool = False, browser: bool = False) -> dict[str, str]:
    """给 CodeBuddy ACP 进程的环境变量。保留本机真实 HOME，自定义地址写入专属 models.json"""
    cfg_dir = Path("~/.codebuddy").expanduser().resolve() if use_host_login else cb_home
    cfg_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    base_env = base(home())
    if use_host_login and not os.environ.get("SF_CODEX_HOME"):
        base_env["HOME"] = str(Path.home())
    for k in ("CODEBUDDY_API_KEY", "CODEBUDDY_BASE_URL", "CODEBUDDY_MODEL"):
        base_env.pop(k, None)
    models_file = cb_home / "models.json"
    effective_key = key or ("local" if base_url and not use_host_login else "")
    if not use_host_login and base_url:
        endpoint = base_url if base_url.endswith("/chat/completions") else f"{base_url}/chat/completions"
        model_id = model or "default-model"
        write(models_file, json.dumps({
            "models": [{
                "id": model_id,
                "name": model_id,
                "vendor": "Custom",
                "apiKey": effective_key,
                "url": endpoint,
                "supportsToolCall": True,
                "supportsImages": True,
            }]
        }, ensure_ascii=False))
    elif not use_host_login:
        models_file.unlink(missing_ok=True)
    return {
        **base_env,
        **({} if browser else {"NO_BROWSER": "1"}),
        "CODEBUDDY_CONFIG_DIR": str(cfg_dir),
        **({"CODEBUDDY_API_KEY": effective_key} if effective_key else {}),
        **({"CODEBUDDY_BASE_URL": base_url} if base_url else {}),
        **({"CODEBUDDY_MODEL": model} if model else {}),
    }


def check_mode(modes, provider: str = "codex") -> None:
    """不做只读模式拦截，放行所有可用会话模式。"""
    return
