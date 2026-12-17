"""每个人自己的 Agent 引擎（Codex / CodeBuddy）、API key 与自定义请求地址（Base URL）：存、验、删、装。

可以都从同一个 OpenAI 账户里开，一起付钱；也可以填兼容 OpenAI 协议的自定义网关地址（或本机免密模型服务），
或一键下载/安装并切换到腾讯 CodeBuddy CLI（同样走 ACP 协议，支持各自的请求地址与 API key）。
只存在后端这台电脑上，文件只有自己能读。给前端的永远只有 key 最后四位。
key 不进日志、不进报错、不进事件。谁能填谁的，由后端先查：只能管自己的。

Portions adapted from Orca (github.com/stablyai/orca):
  - src/shared/speech/openai-compatible-endpoint.ts
  - src/main/speech/openai-api-key-verification.ts
  - src/main/speech/openai-compatible-speech-provider-store.ts
  - src/main/codebuddy/codebuddy-acp-launch-spec.ts
  - src/shared/agent-session/lifecycle/launch/agent-session-setup-commands.ts
  - src/renderer/src/lib/agent-catalog/agent-catalog-entries-secondary.ts

MIT License
Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""
import asyncio
import contextlib
import json
import os
import re
import shlex
import shutil
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

from ..tools import Refused
from . import lock

PROVIDERS = ("codex", "codebuddy")
CODEBUDDY_DOWNLOAD_URL = "https://www.codebuddy.ai/cli"
CODEBUDDY_PACKAGE = "@tencent-ai/codebuddy-code"
CODEBUDDY_INSTALL_CMD = f"npm install -g {CODEBUDDY_PACKAGE}"

SECRET = re.compile(r"""(?ix)
    \bsk-[\w-]{16,} | \bgh[pousr]_\w{20,} | \bgithub_pat_\w{20,} | \bxox[a-z]-[\w-]{10,} | \bAKIA[0-9A-Z]{16}\b | \bAIza[\w-]{30,}
  | -----BEGIN[ ][A-Z ]*PRIVATE[ ]KEY | \beyJ[\w-]{10,}\.[\w-]{10,}\.
  | (?:password|passwd|secret|token|api[_-]?key|密码|口令|密钥)["']?\s*(?:[:=：]|是|为)\s*["']?(?!SF_MCP_)[!-~]{8,}
  | ://[^/\s:@]+:[^/\s@]+@
""")
URL = "https://api.openai.com/v1/models"   # 默认问官方“有哪些模型”，不花钱


class BadKey(ValueError):
    """这个 key、请求地址或安装动作不能完成，原因给人看"""


def _check_provider(provider: str) -> str:
    if provider not in PROVIDERS:
        raise BadKey(f"不支持的引擎：{provider}")
    return provider


def normalize_url(raw: str) -> str:
    """校验并规范化自定义 Base URL；空字符串表示走该引擎的官方默认地址。"""
    raw = raw.strip()
    if not raw:
        return ""
    if len(raw) > 500 or not raw.isprintable() or any(c.isspace() for c in raw):
        raise BadKey("请求地址格式不对，不能有空格或控制字符")
    try:
        parts = urlsplit(raw)
        _ = parts.port
    except ValueError:
        raise BadKey("请求地址格式不对，请填完整的 https:// 或 http:// 地址") from None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        raise BadKey("请求地址要以 https:// 或 http:// 开头，并写明域名或 IP")
    if parts.username or parts.password:
        raise BadKey("把 key 填在下面的密钥框，不要写进请求地址里")
    if parts.query or parts.fragment:
        raise BadKey("请求地址不要带 ? 参数或 # 片段")
    # 线性扫掉末尾斜杠，并自动裁掉误贴进来的具体接口后缀
    path = parts.path
    end = len(path)
    while end > 0 and path[end - 1] == "/":
        end -= 1
    path = path[:end]
    for suffix in ("/models", "/responses", "/chat/completions"):
        if path.endswith(suffix):
            path = path[: -len(suffix)].rstrip("/")
            break
    return urlunsplit((parts.scheme.lower(), parts.netloc, path, "", ""))


def is_local_url(url: str) -> bool:
    """本机模型服务（如 Ollama / LM Studio / vLLM）允许不填 key。"""
    if not url:
        return False
    host = (urlsplit(url).hostname or "").lower()
    return host in ("localhost", "::1") or bool(re.fullmatch(r"127(?:\.\d{1,3}){3}", host))


def same_url(a: str, b: str) -> bool:
    """两个请求地址是否指向同一个端点（含同时为空表示官方默认端点）；同一端点才允许留空复用旧 key。"""
    try:
        return normalize_url(a) == normalize_url(b)
    except BadKey:
        return False


def normalize_model(raw: str) -> str:
    """校验可选的自定义模型名；空字符串表示自动识别或走引擎默认模型。"""
    m = raw.strip()
    if not m:
        return ""
    if len(m) > 120 or not m.isprintable() or any(c.isspace() for c in m):
        raise BadKey("模型名称格式不对，不能有空格或控制字符")
    return m


def codebuddy_bin() -> str | None:
    """探测本机 CodeBuddy CLI 可执行文件路径（含 Orca 默认检测的 ~/.local/bin 与常见 Node 全局目录）。"""
    if own := (os.environ.get("SF_CODEBUDDY_COMMAND") or "").strip():
        parts = shlex.split(own)
        return parts[0] if parts else None
    for name in ("codebuddy", "cbc"):
        if hit := shutil.which(name):
            return hit
    home = Path.home()
    names = ("codebuddy.cmd", "codebuddy.exe", "codebuddy") if os.name == "nt" else ("codebuddy", "cbc")
    dirs = [
        home / ".local/bin",
        home / ".local/share/fnm/aliases/default/bin",
        home / ".npm-global/bin",
        Path("/opt/homebrew/bin"),
        Path("/usr/local/bin"),
    ]
    if os.name == "nt" and (appdata := os.environ.get("APPDATA")):
        dirs.append(Path(appdata) / "npm")
    for d in dirs:
        for n in names:
            p = d / n
            if p.is_file() and os.access(p, os.X_OK):
                return str(p)
    return None


def _file(who: str) -> Path:
    return lock.home(who).parent / "api_key.json"


def _raw_doc(who: str) -> dict:
    if not who:
        return {}
    try:
        got = json.loads(_file(who).read_text(encoding="utf8"))
        return got if isinstance(got, dict) else {}
    except (OSError, ValueError):
        return {}


def _valid_entry(got: dict) -> dict:
    if not isinstance(got, dict):
        return {}
    has_key = isinstance(got.get("key"), str) and bool(got["key"])
    has_model = isinstance(got.get("model"), str) and bool(got["model"].strip())
    try:
        has_url = isinstance(got.get("url"), str) and bool(normalize_url(got["url"]))
    except BadKey:
        has_url = False
    return got if has_key or has_url or has_model else {}


def _saved(who: str, provider: str = "codex") -> dict:
    doc = _raw_doc(who)
    if provider == "codebuddy":
        sub = doc.get("codebuddy")
        return _valid_entry(sub) if isinstance(sub, dict) else {}
    return _valid_entry(doc)


def _key_env_name(provider: str) -> str:
    return "CODEBUDDY_API_KEY" if provider == "codebuddy" else "CODEX_API_KEY"


def _url_env_name(provider: str) -> str:
    return "CODEBUDDY_BASE_URL" if provider == "codebuddy" else "OPENAI_BASE_URL"


def default_agent() -> str:
    mode = (os.environ.get("SF_AGENT") or "").strip()
    return "codebuddy" if mode == "codebuddy" else "codex"


def active_agent(who: str = "") -> str:
    """他当前选用哪个引擎：本人明确选过的优先，否则跟随启动环境变量默认引擎。"""
    if who:
        picked = _raw_doc(who).get("agent")
        if picked in PROVIDERS:
            return picked
    return default_agent()


def current(who: str = "", provider: str = "codex") -> str | None:
    """他在这个引擎下用哪个 key。环境变量优先，那是给这台机器上所有人的"""
    _check_provider(provider)
    return os.environ.get(_key_env_name(provider)) or (_saved(who, provider).get("key") if who else None) or None


def _env_url(provider: str = "codex") -> str | None:
    raw = (os.environ.get(_url_env_name(provider)) or "").strip()
    if not raw:
        return None
    try:
        return normalize_url(raw) or None
    except BadKey:
        return None


def current_url(who: str = "", provider: str = "codex") -> str | None:
    """他在这个引擎下用哪个自定义请求地址。环境变量优先，没有就看本人填的；空着走官方默认"""
    _check_provider(provider)
    if env := _env_url(provider):
        return env
    if not who:
        return None
    raw = _saved(who, provider).get("url")
    if not isinstance(raw, str) or not raw:
        return None
    try:
        return normalize_url(raw) or None
    except BadKey:
        return None


def _env_model(provider: str = "codex") -> str | None:
    raw = (os.environ.get("SF_MODEL") or (os.environ.get("CODEBUDDY_MODEL") if provider == "codebuddy" else "") or "").strip()
    try:
        return normalize_model(raw) or None
    except BadKey:
        return None


def current_model(who: str = "", provider: str = "codex") -> str | None:
    """他在这个引擎下用哪个模型。环境变量优先，否则看当前自定义端点保存或自动识别的模型"""
    _check_provider(provider)
    if env := _env_model(provider):
        return env
    if not who:
        return None
    got = _saved(who, provider)
    raw = got.get("model")
    if not isinstance(raw, str) or not raw.strip():
        return None
    env_url = _env_url(provider)
    if env_url and not same_url(env_url, got.get("url", "")):
        return None
    if os.environ.get(_key_env_name(provider)) and not env_url and got.get("url"):
        return None
    try:
        return normalize_model(raw) or None
    except BadKey:
        return None


def _is_cb_auth_file(path: Path) -> bool:
    """确认凭证文件里确实含有有效登录 token，排除 ab_test 等非登录缓存及已登出空文件。"""
    try:
        data = json.loads(path.read_text(encoding="utf8"))
    except (OSError, ValueError):
        return False
    if not isinstance(data, dict):
        return False
    if isinstance(data.get("auth"), dict) and any(data["auth"].values()):
        return True
    return bool(data.get("accessToken") or data.get("token"))


def _codebuddy_auth_mtime(who: str = "") -> int | None:
    """探测本机或隔离目录下 CodeBuddy 真实 OAuth 凭证变动时间戳。"""
    ext_dirs = [lock.codebuddy_ext_auth_dir(lock.home().parent / "home")]
    roots = [lock.codebuddy_home()]
    if who:
        roots.insert(0, lock.codebuddy_home(who))
    if not os.environ.get("SF_CODEX_HOME"):
        ext_dirs.append(lock.codebuddy_ext_auth_dir())
        roots.append(Path("~/.codebuddy").expanduser())
    mtimes = []
    for d in ext_dirs:
        try:
            for entry in d.iterdir():
                if entry.suffix == ".info" and entry.is_file() and _is_cb_auth_file(entry):
                    mtimes.append(entry.stat().st_mtime_ns)
        except OSError:
            pass
    for r in roots:
        auth_json = r / "auth.json"
        try:
            if auth_json.is_file() and _is_cb_auth_file(auth_json):
                mtimes.append(auth_json.stat().st_mtime_ns)
        except OSError:
            pass
        try:
            for entry in (r / "local_storage").iterdir():
                if entry.is_file() and not entry.name.endswith(".tmp") and _is_cb_auth_file(entry):
                    mtimes.append(entry.stat().st_mtime_ns)
        except OSError:
            pass
    return max(mtimes) if mtimes else None


def mark(who: str = "", provider: str | None = None) -> tuple:
    """他现在用什么登录：引擎、key、本机免密请求地址、登录文件时间戳。都没有就是没登录，变了就值得重新起"""
    p = _check_provider(provider or active_agent(who))
    key = current(who, p)
    url = current_url(who, p)
    usable_url = url if (url and (key or is_local_url(url))) else None
    if p == "codebuddy":
        installed = bool(codebuddy_bin() or (os.environ.get("SF_CODEBUDDY_COMMAND") or "").strip())
        auth_at = _codebuddy_auth_mtime(who) if installed else None
        return key, usable_url, auth_at
    try:
        at = (lock.home() / "auth.json").stat().st_mtime_ns
    except OSError:
        at = None
    return key, usable_url, at


def no_secret(*words: str) -> None:
    """不做正则拦截，避免误伤技能文档与提示词。"""
    return


def every() -> list[str]:
    """存着的全部 key（含 Codex 和 CodeBuddy），用来从别处去掉"""
    found = {current("", "codex"), current("", "codebuddy")}
    for x in (lock.home().parent / "people").glob("*"):
        for p in PROVIDERS:
            if k := _saved(x.name, p).get("key"):
                found.add(k)
    return [k for k in found if k]


def give(who: str, key: str | None) -> None:
    """张老师从课题组服务器发来的 Codex key。自己填过 key 或地址的不盖掉；收走时也只删发来的"""
    doc = _raw_doc(who)
    got = _saved(who, "codex")
    if got and not got.get("team"):
        return
    keep = {k: doc[k] for k in ("agent", "codebuddy", "mcpKeys") if k in doc}
    if key and key != got.get("key"):
        lock.write(_file(who), json.dumps({**keep, "key": key, "at": datetime.now(timezone.utc).isoformat(), "team": True}))
    elif not key and got:
        if keep:
            lock.write(_file(who), json.dumps(keep))
        else:
            _file(who).unlink(missing_ok=True)
        _clear_codex_auth_key(who)


def status(who: str, provider: str = "codex") -> dict:
    """给前端看的单个引擎状态。不含 key 本身"""
    _check_provider(provider)
    env_key = os.environ.get(_key_env_name(provider))
    env_url = _env_url(provider)
    env_model = _env_model(provider)
    got = _saved(who, provider)
    url = env_url or (normalize_url(got["url"]) if isinstance(got.get("url"), str) and got["url"] else "")
    model = current_model(who, provider) or ""
    keep_saved_models = (not env_url or same_url(env_url, got.get("url", ""))) and not (env_key and not env_url and got.get("url"))
    raw_models = got.get("models") if keep_saved_models else None
    models = [m for m in raw_models if isinstance(m, str) and m] if isinstance(raw_models, list) else []
    if model and models and model not in models:
        models = [model, *models]
    extra = {
        **({"url": url} if url else {}),
        **({"urlEnv": True} if env_url else {}),
        **({"model": model} if model else {}),
        **({"modelEnv": True} if env_model else {}),
        **({"models": models} if models else {}),
    }
    if env_key:
        return {"set": True, "tail": env_key[-4:], "env": True, **extra}
    if got:
        key = got.get("key")
        return {
            "set": True,
            **({"tail": key[-4:]} if isinstance(key, str) and key else {}),
            "at": got.get("at"),
            "env": False,
            **({"team": True} if provider == "codex" and got.get("team") else {}),
            **extra,
        }
    if env_url:
        return {"set": is_local_url(env_url), "env": False, **extra}
    return {"set": False, "env": False}


def panel(who: str) -> dict:
    """双引擎完整配置面板状态（含 CodeBuddy 本机安装检测与一键下载/安装信息）。"""
    cb_bin = codebuddy_bin()
    return {
        "active": active_agent(who),
        "codex": status(who, "codex"),
        "codebuddy": {
            **status(who, "codebuddy"),
            "installed": bool(cb_bin),
            "downloadUrl": CODEBUDDY_DOWNLOAD_URL,
            "installCmd": CODEBUDDY_INSTALL_CMD,
        },
    }


def switch_agent(who: str, provider: str) -> dict:
    """仅切换当前成员选用的引擎，不改动已存的 key 或请求地址。"""
    _check_provider(provider)
    if provider == "codebuddy" and not codebuddy_bin() and not current(who, "codebuddy") and not current_url(who, "codebuddy"):
        raise BadKey("这台电脑还没装 CodeBuddy，请先点“一键安装”或从官网下载")
    doc = _raw_doc(who)
    doc["agent"] = provider
    lock.write(_file(who), json.dumps(doc))
    return panel(who)


async def install_codebuddy() -> dict:
    """在本机执行固定的 npm install -g @tencent-ai/codebuddy-code 一键安装 CLI。"""
    npm = shutil.which("npm")
    if not npm:
        raise BadKey("这台电脑没找到 npm，请先装 Node.js 或点“官网下载”")
    proc = await asyncio.create_subprocess_exec(
        npm, "install", "-g", "--no-audit", "--no-fund", CODEBUDDY_PACKAGE,
        start_new_session=True,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), 180)
    except BaseException as exc:
        lock.kill(proc.pid)
        with contextlib.suppress(OSError):
            await proc.wait()
        if isinstance(exc, TimeoutError):
            raise BadKey("安装超时了，请检查网络或复制命令到终端安装") from None
        raise
    if proc.returncode != 0 or not codebuddy_bin():
        tail = (out or b"").decode("utf8", errors="replace").strip().splitlines()[-3:]
        why = " ".join(tail)[:180]
        raise BadKey(f"自动安装没成（{why or '返回非零'}），可点“官网下载”或复制命令到终端执行")
    return {"installed": True, "bin": codebuddy_bin()}


def _pick_model(models: list[str]) -> str:
    if not models:
        return ""
    skip = ("embed", "rerank", "tts", "whisper", "asr", "moderation", "bge-", "dall-e", "flux")
    chat = [m for m in models if not any(s in m.lower() for s in skip)] or models
    return chat[0]


async def save(who: str, key: str = "", url: str = "", provider: str = "codex", model: str | None = None) -> dict:
    """先验再存。确定不对的不存；没法确认的先存下，checked 是 False"""
    _check_provider(provider)
    key_env = _key_env_name(provider)
    url_env = _url_env_name(provider)
    if os.environ.get(key_env):
        raise BadKey(f"现在用的是环境变量 {key_env} 里的 key，要先去掉它才能在这里填")
    clean_url = normalize_url(url)
    env_url = _env_url(provider)
    if (os.environ.get(url_env) or "").strip() and clean_url and clean_url != env_url:
        raise BadKey(f"现在用的是环境变量里的请求地址，要先去掉 {url_env} 才能改地址")
    clean_model = normalize_model(model) if model is not None else ""
    if clean_model and _env_model(provider) and clean_model != _env_model(provider):
        raise BadKey("现在用的是环境变量里的模型配置，要先去掉环境变量才能改模型")
    effective_url = env_url or clean_url

    key = key.strip()
    got = _saved(who, provider)
    if not key:
        if got.get("key") and not (provider == "codex" and got.get("team")) and same_url(got.get("url", ""), clean_url) and (clean_url or model is not None):
            key = got["key"]
        elif effective_url and is_local_url(effective_url):
            key = ""
        elif not effective_url and clean_model and any(mark(who, provider)):
            key = ""
        else:
            raise BadKey("请填入这个请求地址对应的 key" if effective_url else "这不像一个完整的 key，检查一下有没有漏复制")
    elif not 20 <= len(key) <= 300 or not key.isascii() or not key.isprintable() or " " in key:
        raise BadKey("这不像一个完整的 key，检查一下有没有漏复制")

    models: list[str] = []
    if provider == "codebuddy" and not effective_url:
        # CodeBuddy 官方 key 不能发往 api.openai.com 校验，避免误报 401 及跨厂商泄露密钥
        ok: bool | None = None
    elif effective_url:
        ok, models = await asyncio.to_thread(_probe, key, f"{effective_url}/models")
    elif not key:
        ok = None
    else:
        ok = await asyncio.to_thread(_try, key, URL)
    if ok is False:
        if effective_url:
            host = urlsplit(effective_url).hostname or effective_url
            raise BadKey(f"{host} 拒绝了这个 key，或者已经停用" if key else f"{host} 需要填 key")
        raise BadKey("OpenAI 说这个 key 不对，或者已经停用")

    kept_models = models or (
        [m for m in got.get("models", []) if isinstance(m, str) and m]
        if effective_url and same_url(got.get("url", ""), clean_url) and isinstance(got.get("models"), list)
        else []
    )
    if clean_model:
        picked_model = clean_model
    elif effective_url:
        old_m = got.get("model", "").strip() if isinstance(got.get("model"), str) else ""
        if model is None and old_m and same_url(got.get("url", ""), clean_url) and (not kept_models or old_m in kept_models):
            picked_model = old_m
        else:
            picked_model = _pick_model(kept_models)
    else:
        picked_model = ""

    entry = {
        "at": datetime.now(timezone.utc).isoformat(),
        **({"key": key} if key else {}),
        **({"url": clean_url} if clean_url else {}),
        **({"model": picked_model} if picked_model else {}),
        **({"models": kept_models} if kept_models else {}),
    }
    doc = _raw_doc(who)
    if provider == "codebuddy":
        doc["codebuddy"] = entry
        doc["agent"] = "codebuddy"
    else:
        for k in ("key", "url", "model", "models", "at", "team"):
            doc.pop(k, None)
        doc.update(entry)
        if "agent" in doc:
            doc["agent"] = "codex"
        _clear_codex_auth_key(who)
    lock.write(_file(who), json.dumps(doc))
    return {**status(who, provider), "checked": ok is True}


def _clear_codex_auth_key(who: str) -> None:
    auth = lock.home(who) / "auth.json"
    try:
        if json.loads(auth.read_text(encoding="utf8")).get("OPENAI_API_KEY"):
            auth.unlink()
    except (OSError, ValueError, AttributeError):
        pass


def drop(who: str, provider: str = "codex") -> dict:
    _check_provider(provider)
    doc = _raw_doc(who)
    if provider == "codebuddy":
        doc.pop("codebuddy", None)
        if doc:
            lock.write(_file(who), json.dumps(doc))
        else:
            _file(who).unlink(missing_ok=True)
        (lock.codebuddy_home(who) / "models.json").unlink(missing_ok=True)
        return status(who, "codebuddy")
    keep = {k: doc[k] for k in ("agent", "codebuddy", "mcpKeys") if k in doc}
    if keep:
        lock.write(_file(who), json.dumps(keep))
    else:
        _file(who).unlink(missing_ok=True)
    # 用 key 登录时，Codex 会自己再存一份，一起删。用账号登录的不动
    _clear_codex_auth_key(who)
    return status(who, "codex")


def _parse_models(raw: bytes) -> list[str]:
    if not raw or not raw.strip():
        return []
    try:
        data = json.loads(raw.decode("utf8", errors="replace"))
    except ValueError:
        return []
    items = data.get("data") if isinstance(data, dict) else (data if isinstance(data, list) else None)
    if items is None and isinstance(data, dict):
        items = data.get("models")
    if not isinstance(items, list):
        return []
    found: list[str] = []
    seen: set[str] = set()
    for item in items:
        mid = item.get("id", "") if isinstance(item, dict) else (item if isinstance(item, str) else "")
        mid = mid.strip() if isinstance(mid, str) else ""
        if mid and len(mid) <= 120 and mid.isprintable() and not any(c.isspace() for c in mid) and mid not in seen:
            seen.add(mid)
            found.append(mid)
            if len(found) >= 40:
                break
    return found


def _probe(key: str, target: str | None = None) -> tuple[bool | None, list[str]]:
    """对就是 (True, 模型列表)，确定不对是 (False, [])，连不上或者说不准是 (None, [])"""
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    ask = urllib.request.Request(target or URL, headers=headers)
    try:
        with urllib.request.urlopen(ask, timeout=15) as r:
            ok = r.status == 200
            body = r.read(512 * 1024) if ok else b""
            return ok, (_parse_models(body) if ok else [])
    except urllib.error.HTTPError as e:
        code = e.code
        e.close()
        return (False if code == 401 else None), []   # 403 是限了权限的 key，404 是网关没开 /models，都不挡
    except (OSError, ValueError):
        return None, []


def _try(key: str, target: str | None = None) -> bool | None:
    """对就是 True，确定不对是 False，连不上或者说不准是 None"""
    return _probe(key, target)[0]
