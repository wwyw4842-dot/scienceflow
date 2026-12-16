"""私下聊天的会话编号，存在后端这台电脑上。

后端重启、换 key、Codex 重新起以后，靠它接着聊；“忘掉”时也靠它找到要删的。
"""
import json
import os
from pathlib import Path

from . import lock


class Chats:
    """每个人、每个 Bot 一串编号，最后一个是正在用的，前面的是没能接上、还没删掉的"""

    def __init__(self, path: Path | None = None):
        self._path = path

    @property
    def path(self) -> Path:
        return self._path or lock.home().parent / "chats.json"

    def _all(self) -> dict[str, list[str]]:
        try:
            return json.loads(self.path.read_text(encoding="utf8"))
        except (OSError, ValueError):
            return {}

    def of(self, who: str, bot: str) -> list[str]:
        return self._all().get(f"{who}/{bot}", [])

    def add(self, who: str, bot: str, session: str) -> None:
        self._save(who, bot, [*self.of(who, bot), session])

    def drop(self, who: str, bot: str, session: str) -> None:
        self._save(who, bot, [s for s in self.of(who, bot) if s != session])

    def _save(self, who: str, bot: str, sessions: list[str]) -> None:
        data = self._all()
        data[f"{who}/{bot}"] = sessions
        if not sessions:
            del data[f"{who}/{bot}"]
        tmp = self.path.with_suffix(".tmp")
        tmp.unlink(missing_ok=True)
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf8") as f:
            json.dump(data, f)
        os.replace(tmp, self.path)
