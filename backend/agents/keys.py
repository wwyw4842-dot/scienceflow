"""全组共用的 API key：存、验、删。

只存在后端这台电脑上，文件只有自己能读。给前端的永远只有最后四位。
key 不进日志、不进报错、不进事件。谁能填，由后端先查：只有张老师。
"""
import asyncio
import json
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from . import lock

URL = "https://api.openai.com/v1/models"   # 只问“有哪些模型”，不花钱


class BadKey(ValueError):
    """这个 key 不能存，原因给人看"""


def _file() -> Path:
    return lock.home().parent / "api_key.json"


def _saved() -> dict:
    try:
        got = json.loads(_file().read_text(encoding="utf8"))
        return got if isinstance(got, dict) and isinstance(got.get("key"), str) else {}
    except (OSError, ValueError):
        return {}


def current() -> str | None:
    """现在用哪个。环境变量优先"""
    return os.environ.get("CODEX_API_KEY") or _saved().get("key") or None


def status() -> dict:
    """给前端看的。不含 key 本身"""
    if env := os.environ.get("CODEX_API_KEY"):
        return {"set": True, "tail": env[-4:], "env": True}
    if got := _saved():
        return {"set": True, "tail": got["key"][-4:], "at": got.get("at"), "env": False}
    return {"set": False, "env": False}


async def save(key: str) -> dict:
    """先验再存。确定不对的不存；没法确认的先存下，checked 是 False"""
    if os.environ.get("CODEX_API_KEY"):
        raise BadKey("现在用的是环境变量里的 key，要先去掉它才能在这里填")
    key = key.strip()
    if not 20 <= len(key) <= 300 or not key.isascii() or not key.isprintable() or " " in key:
        raise BadKey("这不像一个完整的 key，检查一下有没有漏复制")
    ok = await asyncio.to_thread(_try, key)
    if ok is False:
        raise BadKey("OpenAI 说这个 key 不对，或者已经停用")
    _write({"key": key, "at": datetime.now(timezone.utc).isoformat()})
    return {**status(), "checked": ok is True}


def drop() -> dict:
    _file().unlink(missing_ok=True)
    # 用 key 登录时，Codex 会自己再存一份，一起删。用账号登录的不动
    auth = lock.home() / "auth.json"
    try:
        if json.loads(auth.read_text(encoding="utf8")).get("OPENAI_API_KEY"):
            auth.unlink()
    except (OSError, ValueError, AttributeError):
        pass
    return status()


def _write(data: dict) -> None:
    """先写到旁边再换过去，中途断电也不会留下半个文件。从一开始就只有自己能读"""
    path = _file()
    tmp = path.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf8") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def _try(key: str) -> bool | None:
    """对就是 True，确定不对是 False，连不上或者说不准是 None"""
    ask = urllib.request.Request(URL, headers={"Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(ask, timeout=15) as r:
            return r.status == 200
    except urllib.error.HTTPError as e:
        return False if e.code == 401 else None   # 403 是限了权限的 key，不一定不能用
    except (OSError, ValueError):
        return None
