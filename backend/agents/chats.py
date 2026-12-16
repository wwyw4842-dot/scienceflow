"""每个对话的 Codex 会话编号，存在后端这台电脑上。

后端重启、换 key、Codex 重新起以后，靠它接着聊；删对话时也靠它找到要删的。
"""
import asyncio
import json
from collections import defaultdict
from pathlib import Path

from . import lock


def place(bot: str, thread: str = "", private: bool = True) -> str:
    """一个对话放在哪。大家看得到的和只有本人看得到的分开：私下说过的话，不能带进大家看得到的活"""
    return bot + (f"/{thread}" if thread else "") + ("" if private else "=")


def below(where: str) -> str:
    """这个对话派出去的子 Agent、交给别的 Bot 的，会话编号另外记一串，删对话时一起删"""
    return f"{where}+"


class Chats:
    """每个人、每个对话一串编号，最后一个是正在用的，前面的是没能接上、还没删掉的"""

    def __init__(self, path: Path | None = None):
        self._path = path
        self.talking = defaultdict(asyncio.Lock)     # 一个对话一次只说一句。换了一套 Codex 也还是这把锁

    @property
    def path(self) -> Path:
        return self._path or lock.home().parent / "chats.json"

    def _all(self) -> dict[str, list[str]]:
        try:
            return json.loads(self.path.read_text(encoding="utf8"))
        except (OSError, ValueError):
            return {}

    def of(self, who: str, where: str) -> list[str]:
        return self._all().get(f"{who}/{where}", [])

    def add(self, who: str, where: str, session: str) -> None:
        self._save(who, where, [*self.of(who, where), session])

    def drop(self, who: str, where: str, session: str) -> None:
        self._save(who, where, [s for s in self.of(who, where) if s != session])

    def _save(self, who: str, where: str, sessions: list[str]) -> None:
        data = self._all()
        data[f"{who}/{where}"] = sessions
        if not sessions:
            del data[f"{who}/{where}"]
        lock.write(self.path, json.dumps(data))
