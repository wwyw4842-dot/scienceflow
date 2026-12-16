"""全组的资料：人传的，和 Bot 跑出来的，都自动存在服务器上，大家都看得到是谁的。

files/<编号>/<文件名>    内容
名单不另存，就是事件里的 file 那几条，所以谁那边有了新的，别人的页面马上看得到。
同名的不盖掉，算下一版。对话还是只有本人看得到，这里只有文件。
"""
import os
import re
import secrets
import shutil
import unicodedata
from pathlib import Path

from ..tools import Refused
from . import lock
from .events import Log

ID = re.compile(r"f[0-9a-f]{12}")
MOST = 200 * 1024 * 1024
RUN = "files"                       # 记在哪趟活名下。不是真的一趟活


def clean(name: str) -> str:
    """只留文件名本身：不带路径，不以点开头，Windows 上也能存"""
    name = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", unicodedata.normalize("NFC", re.split(r"[/\\]", name)[-1])).strip(" .")
    stem, dot, ext = name.rpartition(".")
    name = f"{stem[:80]}.{ext[:10]}" if dot else name[:80]
    if not name.strip("._"):
        raise Refused("文件要有名字")
    return name


class Files:
    def __init__(self, log: Log, path: Path | None = None):
        self.log, self._path = log, path

    @property
    def path(self) -> Path:
        return self._path or lock.home().parent / "files"

    def all(self) -> list[dict]:
        """全部，旧的在前"""
        rows: dict[str, dict] = {}
        for e in self.log.events:
            if e.kind == "file":
                rows.pop(e.data["id"], None) if e.data.get("off") else rows.update({e.data["id"]: {**e.data, "at": e.at}})
        return list(rows.values())

    def latest(self) -> dict[str, dict]:
        """每个名字最新的一版"""
        return {x["name"]: x for x in self.all()}

    def at(self, id: str) -> Path | None:
        row = next((x for x in self.all() if x["id"] == id), None) if ID.fullmatch(id) else None
        file = self.path / id / clean(row["name"]) if row else None      # 名字可能是别的电脑传来的
        return file if file and file.is_file() else None

    def new(self) -> Path:
        """先写到这里，写完了再 keep"""
        self.path.mkdir(parents=True, exist_ok=True, mode=0o700)
        return self.path / f"tmp-{secrets.token_hex(6)}"

    def keep(self, tmp: Path, name: str, who: str, bot: str = "") -> dict:
        """收下一份，告诉大家。tmp 会被移走。要在事件循环那个线程里调：它会记事件"""
        name, id = clean(name), f"f{secrets.token_hex(6)}"
        (self.path / id).mkdir(mode=0o700)
        os.replace(tmp, self.path / id / name)
        row = {"id": id, "name": name, "who": who, "bot": bot, "size": (self.path / id / name).stat().st_size, "v": sum(x["name"] == name for x in self.all()) + 1}
        self.log.add(RUN, "file", **row)
        return row

    def drop(self, who: str, id: str) -> None:
        """谁传的谁能删"""
        row = next((x for x in self.all() if x["id"] == id), None)
        if not row or row["who"] != who:
            raise Refused("只能删自己的")
        self.log.add(RUN, "file", id=id, off=True)
        shutil.rmtree(self.path / id, ignore_errors=True)
