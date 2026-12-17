"""统一的 Bot 封装管理：涵盖 5 个出厂预置席位（可覆盖改名、改职责、改提示词、改挂载模块与写入权限、可恢复默认）与每个人自建的私有席位。

bots/<编号>/bot.json          自建 Bot：名字、角标、干什么、挂载模块、写权限、谁建的、哪天、颜色、收起来没有
bots/<编号>/SOUL.md           自建 Bot 说明书。第一行就是“干什么”那句话，后面是怎么干活，能改
bots/<编号>/.agents/skills/   只给它用的技能
presets/<预置ID>/bot.json     预置 Bot 的自定义覆盖（名字、角标、职责、挂载模块、写权限）
presets/<预置ID>/SOUL.md      预置 Bot 的自定义提示词覆盖（恢复默认时自动清除，回退到出厂档案）
"""
import json
import re
import secrets
import shutil
import unicodedata
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path

from ..tools import Refused
from ..tools.catalog import BOTS as CORE_BOTS, NAMES, default_spec, normalize_modules
from . import keys, lock

ID = re.compile(r"b[0-9a-f]{6}")
COLOR = re.compile(r"#[0-9a-fA-F]{6}")
COLORS = ("#c0394f", "#0f7c8a", "#7a5bd0", "#5b6b2f", "#b3541e", "#2f6db3")
LONG = 20000
DEFAULT_SOUL_DIR = Path(__file__).resolve().parents[2] / "frontend/src/bots"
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


def _factory_preset_soul(bot: str) -> str:
    soul_f = DEFAULT_SOUL_DIR / bot / "soul.md"
    return soul_f.read_text(encoding="utf8") if soul_f.is_file() else f"# {NAMES.get(bot, bot)}\n"


class Bots:
    def __init__(self, path: Callable[[], Path]):
        self._path = path
        self.changed: Callable[[str, str, str], None] = lambda who, what, id: None      # 名单变了告诉页面

    # ---------- 查 ----------

    def folder(self, id: str) -> Path:
        if not ID.fullmatch(id):
            raise ValueError(f"不认识 {id}")
        return self._path() / "bots" / id

    def _preset_folder(self, id: str) -> Path:
        if id not in CORE_BOTS:
            raise ValueError(f"不是预置 Bot：{id}")
        return self._path() / "presets" / id

    def get(self, id: str) -> dict | None:
        """连收起来的也算，正在做的活还要用"""
        try:
            return json.loads((self.folder(id) / "bot.json").read_text(encoding="utf8"))
        except (OSError, ValueError):
            return None

    def preset_override(self, id: str) -> dict | None:
        if id not in CORE_BOTS:
            return None
        folder = self._preset_folder(id)
        try:
            data = json.loads((folder / "bot.json").read_text(encoding="utf8"))
            if not isinstance(data, dict):
                return None
        except (OSError, ValueError):
            return None
        soul_file = folder / "SOUL.md"
        if soul_file.is_file():
            data["soul"] = soul_file.read_text(encoding="utf8")
        return data

    def preset_overrides(self) -> dict[str, dict]:
        out: dict[str, dict] = {}
        for bid in CORE_BOTS:
            if ov := self.preset_override(bid):
                out[bid] = ov
        return out

    def active_preset_names(self, except_id: str = "") -> list[str]:
        names: list[str] = []
        for bid, default_name in NAMES.items():
            if bid == except_id:
                continue
            ov = self.preset_override(bid)
            names.append(ov.get("name") if ov and ov.get("name") else default_name)
        return names

    def spec(self, id: str) -> dict:
        """统一获取任意 Bot（预置或自建）的完整运行时封装对象。"""
        if id in CORE_BOTS:
            base = default_spec(id)
            ov = self.preset_override(id) or {}
            merged = {**base, **ov, "id": id, "preset": True, "customized": bool(ov)}
            merged["modules"] = normalize_modules(merged.get("modules"), id)
            return merged
        base = default_spec("write")
        own = self.get(id) or {}
        merged = {**base, **own, "id": id, "preset": False}
        merged["modules"] = normalize_modules(merged.get("modules"), "write")
        if "mark" not in own and merged.get("name"):
            merged["mark"] = str(merged["name"])[:1].upper()
        return merged

    def all_specs(self, who: str) -> dict:
        """返回完整 5 个预置封装状态与当前成员的自建封装列表。"""
        presets = []
        for bid in CORE_BOTS:
            sp = self.spec(bid)
            if "soul" not in sp:
                sp["soul"] = _factory_preset_soul(bid)
            presets.append(sp)
        return {"presets": presets, "custom": self.show(who)}

    def of(self, who: str) -> list[dict]:
        """他自己建的，先建的在前"""
        found = [b for f in (self._path() / "bots").glob("*/bot.json") if (b := self.get(f.parent.name)) and b["who"] == who and not b["off"]]
        return sorted(found, key=lambda b: b["at"])

    def known(self, who: str) -> dict[str, str]:
        return {b["id"]: f"“{b['name']}”，{b['job']}" for b in self.of(who)}

    def soul(self, id: str) -> str:
        if id in CORE_BOTS:
            ov_file = self._preset_folder(id) / "SOUL.md"
            return ov_file.read_text(encoding="utf8") if ov_file.is_file() else _factory_preset_soul(id)
        return (self.folder(id) / "SOUL.md").read_text(encoding="utf8")

    def show(self, who: str) -> list[dict]:
        """给页面看的自建 Bot 列表（完整带模块与写权限字段）。"""
        rows = []
        for b in self.of(who):
            sp = self.spec(b["id"])
            row = {
                **{k: b[k] for k in ("id", "name", "job", "who", "at", "color")},
                "mark": sp["mark"],
                "modules": sp["modules"],
                "canWriteDraft": bool(sp["canWriteDraft"]),
                "canSaveTable": bool(sp["canSaveTable"]),
                "soul": self.soul(b["id"]),
            }
            rows.append(row)
        return rows

    # ---------- 建、改、收起来 ----------

    def make(
        self,
        who: str,
        name: str,
        job: str,
        color: str = "",
        *,
        mark: str = "",
        modules: list[str] | None = None,
        can_write_draft: bool = True,
        can_save_table: bool = False,
    ) -> dict:
        name, job = self._name(who, name), _job(job)
        id = "b" + secrets.token_hex(3)
        while self.folder(id).exists():
            id = "b" + secrets.token_hex(3)
        (self.folder(id) / ".agents/skills").mkdir(parents=True, mode=0o700)
        color = color if COLOR.fullmatch(color) else COLORS[len(self.of(who)) % len(COLORS)]
        clean_mark = _mark(mark) if mark else name[:1].upper()
        mods = normalize_modules(modules, "write")
        doc = {
            "id": id,
            "name": name,
            "mark": clean_mark,
            "job": job,
            "modules": mods,
            "canWriteDraft": bool(can_write_draft),
            "canSaveTable": bool(can_save_table),
            "who": who,
            "at": datetime.now(timezone.utc).isoformat(),
            "color": color,
            "off": False,
        }
        self._save(doc, f"{job}\n{SOUL}")
        self.changed(who, "add", id)
        return self.get(id)

    def set(
        self,
        who: str,
        id: str,
        name: str | None = None,
        job: str | None = None,
        soul: str | None = None,
        *,
        mark: str | None = None,
        modules: list[str] | None = None,
        can_write_draft: bool | None = None,
        can_save_table: bool | None = None,
        reset: bool = False,
    ) -> None:
        if id in CORE_BOTS:
            self._set_preset(
                who, id, name=name, job=job, soul=soul, mark=mark,
                modules=modules, can_write_draft=can_write_draft, can_save_table=can_save_table, reset=reset,
            )
            return
        b = self._mine(who, id)
        if name is not None:
            b["name"] = self._name(who, name, id)
            if mark is None and "mark" in b:
                b["mark"] = b["name"][:1].upper()
        if mark is not None:
            b["mark"] = _mark(mark) or b["name"][:1].upper()
        if modules is not None:
            b["modules"] = normalize_modules(modules, "write")
        if can_write_draft is not None:
            b["canWriteDraft"] = bool(can_write_draft)
        if can_save_table is not None:
            b["canSaveTable"] = bool(can_save_table)
        first, _, rest = (self.soul(id) if soul is None else soul.replace("\r\n", "\n").strip()).partition("\n")
        b["job"] = _job(first if job is None else job)            # 第一行就是那句话，两边总是一样
        if len(rest) > LONG:
            raise Refused(f"说明书最多 {LONG} 字")
        keys.no_secret(rest)
        self._save(b, f"{b['job']}\n{rest.rstrip()}\n")
        self.changed(who, "set", id)

    def _set_preset(
        self,
        who: str,
        id: str,
        *,
        name: str | None = None,
        job: str | None = None,
        soul: str | None = None,
        mark: str | None = None,
        modules: list[str] | None = None,
        can_write_draft: bool | None = None,
        can_save_table: bool | None = None,
        reset: bool = False,
    ) -> None:
        folder = self._preset_folder(id)
        if reset:
            shutil.rmtree(folder, ignore_errors=True)
            self.changed(who, "set", id)
            return
        cur = self.spec(id)
        doc = {
            "id": id,
            "name": cur["name"],
            "mark": cur["mark"],
            "job": cur["job"],
            "modules": cur["modules"],
            "canWriteDraft": bool(cur["canWriteDraft"]),
            "canSaveTable": bool(cur["canSaveTable"]),
        }
        if name is not None:
            doc["name"] = self._name(who, name, id)
            if mark is None:
                doc["mark"] = doc["name"][:1].upper()
        if mark is not None:
            doc["mark"] = _mark(mark) or doc["name"][:1].upper()
        if job is not None:
            doc["job"] = _job(job)
        if modules is not None:
            doc["modules"] = normalize_modules(modules, id)
        if can_write_draft is not None:
            doc["canWriteDraft"] = bool(can_write_draft)
        if can_save_table is not None:
            doc["canSaveTable"] = bool(can_save_table)
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        if soul is not None:
            cleaned = soul.replace("\r\n", "\n").strip()
            if not cleaned or len(cleaned) > LONG:
                raise Refused(f"说明书要 1 到 {LONG} 字")
            keys.no_secret(cleaned)
            lock.write(folder / "SOUL.md", cleaned + "\n")
        lock.write(folder / "bot.json", json.dumps(doc, ensure_ascii=False, indent=1))
        self.changed(who, "set", id)

    def drop(self, who: str, id: str) -> None:
        self._save({**self._mine(who, id), "off": True})
        self.changed(who, "drop", id)

    def _mine(self, who: str, id: str) -> dict:
        if not ID.fullmatch(id):
            raise LookupError("没有这个 Bot")
        if got := next((b for b in self.of(who) if b["id"] == id), None):
            return got
        raise LookupError("没有这个 Bot")

    def _name(self, who: str, name: str, me: str = "") -> str:
        name = " ".join(unicodedata.normalize("NFC", name).split())
        if not 1 <= len(name) <= 20:
            raise Refused("名字要 1 到 20 个字")
        taken = [*self.active_preset_names(except_id=me), *(b["name"] for b in self.of(who) if b["id"] != me)]
        if name.casefold() in [n.casefold() for n in taken]:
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


def _mark(mark: str) -> str:
    s = mark.strip()
    return s[:1].upper() if s else ""
