"""每个人自己建的 Bot。存在工具箱里，不进仓库。

bots/<编号>/bot.json          名字、干什么、谁建的、哪天、颜色、收起来没有
bots/<编号>/SOUL.md           说明书。第一行就是“干什么”那句话，后面是怎么干活，能改
bots/<编号>/.agents/skills/   只给它用的技能

只有建它的人看得到、用得了。删掉只是收起来。
"""
import json
import re
import secrets
import unicodedata
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path

from ..tools import Refused
from ..tools.catalog import NAMES
from . import keys, lock

ID = re.compile(r"b[0-9a-f]{6}")
COLOR = re.compile(r"#[0-9a-fA-F]{6}")
COLORS = ("#c0394f", "#0f7c8a", "#7a5bd0", "#5b6b2f", "#b3541e", "#2f6db3")
LONG = 20000
SOUL = """
## 我怎么干活
- 先听懂你要什么，拿不准的先照最可能的做，做出来再改。
- 先用一句话说打算怎么干，马上动手。
- 几件事互不影响，就派几个子 Agent 同时做：有的找思路，有的列提纲，有的写。小活自己做。
- 写稿自己收口，前后口气才一致。写好一段交一段。
- 你说改哪里，就只改哪里。

## 我守住的事
- 照你的口气写。你要鲜明，就写鲜明。
- 不编数字，不编文献。没有出处的照写，在旁边标出来。
- 你跟我说的话，只有你看得到。
"""


class Bots:
    def __init__(self, path: Callable[[], Path]):
        self._path = path
        self.changed: Callable[[str, str, str], None] = lambda who, what, id: None      # 名单变了告诉页面

    # ---------- 查 ----------

    def folder(self, id: str) -> Path:
        if not ID.fullmatch(id):
            raise ValueError(f"不认识 {id}")
        return self._path() / "bots" / id

    def get(self, id: str) -> dict | None:
        """连收起来的也算，正在做的活还要用"""
        try:
            return json.loads((self.folder(id) / "bot.json").read_text(encoding="utf8"))
        except (OSError, ValueError):
            return None

    def of(self, who: str) -> list[dict]:
        """他自己建的，先建的在前"""
        found = [b for f in (self._path() / "bots").glob("*/bot.json") if (b := self.get(f.parent.name)) and b["who"] == who and not b["off"]]
        return sorted(found, key=lambda b: b["at"])

    def known(self, who: str) -> dict[str, str]:
        return {b["id"]: f"“{b['name']}”，{b['job']}" for b in self.of(who)}

    def soul(self, id: str) -> str:
        return (self.folder(id) / "SOUL.md").read_text(encoding="utf8")

    def show(self, who: str) -> list[dict]:
        """给页面看的"""
        return [{k: b[k] for k in ("id", "name", "job", "who", "at", "color")} | {"soul": self.soul(b["id"])} for b in self.of(who)]

    # ---------- 建、改、收起来 ----------

    def make(self, who: str, name: str, job: str, color: str = "") -> dict:
        name, job = self._name(who, name), _job(job)
        id = "b" + secrets.token_hex(3)
        while self.folder(id).exists():
            id = "b" + secrets.token_hex(3)
        (self.folder(id) / ".agents/skills").mkdir(parents=True, mode=0o700)
        color = color if COLOR.fullmatch(color) else COLORS[len(self.of(who)) % len(COLORS)]
        self._save({"id": id, "name": name, "job": job, "who": who, "at": datetime.now(timezone.utc).isoformat(), "color": color, "off": False}, f"{job}\n{SOUL}")
        self.changed(who, "add", id)
        return self.get(id)

    def set(self, who: str, id: str, name: str | None = None, job: str | None = None, soul: str | None = None) -> None:
        b = self._mine(who, id)
        if name is not None:
            b["name"] = self._name(who, name, id)
        first, _, rest = (self.soul(id) if soul is None else soul.replace("\r\n", "\n").strip()).partition("\n")
        b["job"] = _job(first if job is None else job)            # 第一行就是那句话，两边总是一样
        if len(rest) > LONG:
            raise Refused(f"说明书最多 {LONG} 字")
        keys.no_secret(rest)
        self._save(b, f"{b['job']}\n{rest.rstrip()}\n")
        self.changed(who, "set", id)

    def drop(self, who: str, id: str) -> None:
        self._save({**self._mine(who, id), "off": True})
        self.changed(who, "drop", id)

    def _mine(self, who: str, id: str) -> dict:
        if got := next((b for b in self.of(who) if b["id"] == id), None):
            return got
        raise LookupError("没有这个 Bot")

    def _name(self, who: str, name: str, me: str = "") -> str:
        name = " ".join(unicodedata.normalize("NFC", name).split())
        if not 1 <= len(name) <= 20:
            raise Refused("名字要 1 到 20 个字")
        if name.casefold() in [n.casefold() for n in (*NAMES.values(), *(b["name"] for b in self.of(who) if b["id"] != me))]:
            raise Refused(f"已经有一个叫“{name}”的了，换个名字")
        keys.no_secret(name)
        return name

    def _save(self, b: dict, soul: str | None = None) -> None:
        if soul is not None:
            lock.write(self.folder(b["id"]) / "SOUL.md", soul)
        lock.write(self.folder(b["id"]) / "bot.json", json.dumps(b, ensure_ascii=False, indent=1))


def _job(job: str) -> str:
    job = " ".join(job.split())
    if not 1 <= len(job) <= 200:
        raise Refused("用一句话写它干什么，1 到 200 个字")
    keys.no_secret(job)
    return job
