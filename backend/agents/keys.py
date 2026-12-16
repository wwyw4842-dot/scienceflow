"""每个人自己的 API key：存、验、删。可以都从同一个 OpenAI 账户里开，一起付钱；OpenAI 不许几个人共用一个。

只存在后端这台电脑上，文件只有自己能读。给前端的永远只有最后四位。
key 不进日志、不进报错、不进事件。谁能填谁的，由后端先查：只能管自己的。
"""
import asyncio
import json
import os
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from ..tools import Refused
from . import lock

SECRET = re.compile(r"""(?ix)
    \bsk-[\w-]{16,} | \bgh[pousr]_\w{20,} | \bgithub_pat_\w{20,} | \bxox[a-z]-[\w-]{10,} | \bAKIA[0-9A-Z]{16}\b | \bAIza[\w-]{30,}
  | -----BEGIN[ ][A-Z ]*PRIVATE[ ]KEY | \beyJ[\w-]{10,}\.[\w-]{10,}\.
  | (?:password|passwd|secret|token|api[_-]?key|密码|口令|密钥)["']?\s*(?:[:=：]|是|为)\s*["']?(?!SF_MCP_)[!-~]{8,}
  | ://[^/\s:@]+:[^/\s@]+@
""")
URL = "https://api.openai.com/v1/models"   # 只问“有哪些模型”，不花钱


class BadKey(ValueError):
    """这个 key 不能存，原因给人看"""


def _file(who: str) -> Path:
    return lock.home(who).parent / "api_key.json"


def _saved(who: str) -> dict:
    try:
        got = json.loads(_file(who).read_text(encoding="utf8"))
        return got if isinstance(got, dict) and isinstance(got.get("key"), str) else {}
    except (OSError, ValueError):
        return {}


def current(who: str = "") -> str | None:
    """他用哪个。环境变量优先，那是给这台机器上所有人的"""
    return os.environ.get("CODEX_API_KEY") or (_saved(who).get("key") if who else None) or None


def mark(who: str = "") -> tuple:
    """他现在用什么登录：哪个 key、登录文件哪一刻写的。两样都没有就是没登录，变了就值得再试。不看登录文件里面"""
    try:
        at = (lock.home() / "auth.json").stat().st_mtime_ns
    except OSError:
        at = None
    return current(who), at


def no_secret(*words: str) -> None:
    """要存下来的话里，不能有像密钥的内容"""
    if any(SECRET.search(w) or any(k in w for k in every()) for w in words):
        raise Refused("里面有像密钥、密码的内容，去掉再存。要用密钥，只写引用名")


def every() -> list[str]:
    """存着的全部，用来从别处去掉"""
    return [k for k in {current(), *(_saved(x.name).get("key") for x in (lock.home().parent / "people").glob("*"))} if k]


def give(who: str, key: str | None) -> None:
    """张老师从课题组服务器发来的。自己填过的不盖掉；收走时也只删发来的"""
    got = _saved(who)
    if got and not got.get("team"):
        return
    if key and key != got.get("key"):
        lock.write(_file(who), json.dumps({"key": key, "at": datetime.now(timezone.utc).isoformat(), "team": True}))
    elif not key and got:
        drop(who)


def status(who: str) -> dict:
    """给前端看的。不含 key 本身"""
    if env := os.environ.get("CODEX_API_KEY"):
        return {"set": True, "tail": env[-4:], "env": True}
    if got := _saved(who):
        return {"set": True, "tail": got["key"][-4:], "at": got.get("at"), "env": False, **({"team": True} if got.get("team") else {})}
    return {"set": False, "env": False}


async def save(who: str, key: str) -> dict:
    """先验再存。确定不对的不存；没法确认的先存下，checked 是 False"""
    if os.environ.get("CODEX_API_KEY"):
        raise BadKey("现在用的是环境变量里的 key，要先去掉它才能在这里填")
    key = key.strip()
    if not 20 <= len(key) <= 300 or not key.isascii() or not key.isprintable() or " " in key:
        raise BadKey("这不像一个完整的 key，检查一下有没有漏复制")
    ok = await asyncio.to_thread(_try, key)
    if ok is False:
        raise BadKey("OpenAI 说这个 key 不对，或者已经停用")
    lock.write(_file(who), json.dumps({"key": key, "at": datetime.now(timezone.utc).isoformat()}))
    return {**status(who), "checked": ok is True}


def drop(who: str) -> dict:
    _file(who).unlink(missing_ok=True)
    # 用 key 登录时，Codex 会自己再存一份，一起删。用账号登录的不动
    auth = lock.home(who) / "auth.json"
    try:
        if json.loads(auth.read_text(encoding="utf8")).get("OPENAI_API_KEY"):
            auth.unlink()
    except (OSError, ValueError, AttributeError):
        pass
    return status(who)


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
