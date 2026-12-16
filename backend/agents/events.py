"""一趟活里发生的每一步。副聊天、过程追溯、录制回放都从这里来。

字段对应后端需求第 22 条。序号只增不减，断线的人说出收到第几号，就能把后面的补齐。
"""
import asyncio
import json
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path

KINDS = frozenset((
    "start", "plan", "spawn",          # 开始、定下安排、派出
    "use", "step",                     # 开始用一个工具、用完了。两条的 data.id 相同
    "failed", "handin", "accept",      # 没做成、交活、验收
    "stop", "say", "go",               # 人打断、插话、让它接着做
    "end",                             # 结束。data.ok 说做成没有
))


@dataclass(frozen=True)
class Event:
    seq: int
    run: str
    kind: str
    at: str
    sub: int | None = None             # 第几个子 Agent。没有就是组长
    data: dict = field(default_factory=dict)


class Log:
    """path：存到哪个文件，一行一条。不给就只在内存里"""

    def __init__(self, path: Path | str | None = None):
        self.path = Path(path) if path else None
        self.events: list[Event] = []
        self._new = asyncio.Event()
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
        if self.path and self.path.exists():
            self.events = load(self.path)

    def add(self, run: str, kind: str, sub: int | None = None, **data) -> Event:
        if kind not in KINDS:
            raise ValueError(f"没有这种事件：{kind}")
        e = Event(self.events[-1].seq + 1 if self.events else 1, run, kind, datetime.now(timezone.utc).isoformat(), sub, data)
        if self.path:
            with self.path.open("a", encoding="utf8") as f:
                f.write(json.dumps(asdict(e), ensure_ascii=False) + "\n")
        self.events.append(e)
        new, self._new = self._new, asyncio.Event()
        new.set()
        return e

    def since(self, seq: int = 0) -> list[Event]:
        return [e for e in self.events if e.seq > seq]

    async def follow(self, seq: int = 0):
        """先补齐后面的，再一条一条等新的"""
        while True:
            new = self._new
            for e in self.since(seq):
                seq = e.seq
                yield e
            await new.wait()

    def of(self, run: str) -> list[Event]:
        return [e for e in self.events if e.run == run]

    def close_open_runs(self) -> list[str]:
        """后端重启后调一次：没做完的标成没做成，不能一直显示“正在做”"""
        open_ = {}
        for e in self.events:
            if e.kind == "start":
                open_[e.run] = True
            elif e.kind == "end":
                open_.pop(e.run, None)
        for run in open_:
            self.add(run, "end", ok=False, line="后端重启了，这趟活没做完")
        return list(open_)

    def save(self, run: str, path: Path | str) -> None:
        """把一趟活存成录制，给 replay.py 放。同一个编号跑过几次的，只存最后一次"""
        events = self.of(run)
        last = max((i for i, e in enumerate(events) if e.kind == "start"), default=0)
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text("".join(json.dumps(asdict(e), ensure_ascii=False) + "\n" for e in events[last:]), encoding="utf8")


def load(path: Path | str) -> list[Event]:
    return [Event(**json.loads(line)) for line in Path(path).read_text(encoding="utf8").splitlines() if line.strip()]
