"""一趟活里发生的每一步。副聊天、过程追溯、录制回放都从这里来。

字段对应后端需求第 22 条。序号只增不减，断线的人说出收到第几号，就能把后面的补齐。
从私下聊天派出去的活只给本人看：查询和推送都要报是谁，不报就只给大家都能看的。
"""
import asyncio
import json
import os
import re
from dataclasses import asdict, dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path

from . import lock

KINDS = frozenset((
    "start", "plan", "spawn",          # 开始、定下安排、派出。安排能定多次，同一个子 Agent 也能派多次
    "use", "step",                     # 开始用一个工具、用完了。两条的 data.id 相同
    "failed", "handin", "accept",      # 没做成、交活、组长说收不收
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
    to: str = ""                       # 只给谁看。空着就是大家都能看


class Log:
    """path：存到哪个文件，一行一条。不给就只在内存里"""

    def __init__(self, path: Path | str | None = None):
        self.path = Path(path) if path else None
        self.events: list[Event] = []
        self._new = asyncio.Event()
        self._closed = False
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            os.close(os.open(self.path, os.O_WRONLY | os.O_CREAT, 0o600))     # 里面有私下的活，只有自己能读
            self.events = load(self.path)
        self._only = {e.run: e.to for e in self.events if e.to}
        self._runs = max((int(e.run[1:]) for e in self.events if re.fullmatch(r"r\d+", e.run)), default=0)

    def new_run(self) -> str:
        """一个没用过的编号"""
        self._runs += 1
        return f"r{self._runs}"

    def only(self, run: str, who: str) -> None:
        """这趟活只给 who 看。要在记第一条之前说"""
        if who:
            self._only[run] = who

    def add(self, run: str, kind: str, sub: int | None = None, **data) -> Event:
        if kind not in KINDS:
            raise ValueError(f"没有这种事件：{kind}")
        e = Event(self.events[-1].seq + 1 if self.events else 1, run, kind, datetime.now(timezone.utc).isoformat(), sub, data, self._only.get(run, ""))
        if self.path:
            with self.path.open("a", encoding="utf8") as f:
                f.write(_line(e))
        self.events.append(e)
        new, self._new = self._new, asyncio.Event()
        new.set()
        return e

    def since(self, seq: int = 0, who: str = "") -> list[Event]:
        """who 能看的。不写 who，就只有大家都能看的"""
        return [e for e in self.events if e.seq > seq and e.to in ("", who)]

    async def follow(self, seq: int = 0, who: str = "", quiet: float | None = None):
        """先补齐后面的，再一条一条等新的。安静了 quiet 秒就给一个 None，用来发心跳"""
        while not self._closed:
            new = self._new
            for e in self.since(seq, who):
                seq = e.seq
                yield e
            try:
                await asyncio.wait_for(new.wait(), quiet)
            except TimeoutError:
                yield None

    def close(self) -> None:
        """要关了：还在等新事件的都结束"""
        self._closed = True
        self._new.set()

    def of(self, run: str, who: str = "") -> list[Event]:
        return [e for e in self.since(0, who) if e.run == run]

    def forget(self, run: str) -> None:
        """抹掉里面的内容。空壳留着，序号才不会乱"""
        self.events = [replace(e, data={}) if e.run == run else e for e in self.events]
        if self.path:
            lock.write(self.path, "".join(_line(e) for e in self.events))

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
        """把一趟活存成录制，给 replay.py 放。同一个编号跑过几次的，只存最后一次。只给本人看的存不了"""
        if not (events := self.of(run)):
            raise ValueError(f"没有 {run} 这趟活，或者它只给本人看，不能存成录制")
        last = max((i for i, e in enumerate(events) if e.kind == "start"), default=0)
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text("".join(_line(e) for e in events[last:]), encoding="utf8")


def _line(e: Event) -> str:
    return json.dumps(asdict(e), ensure_ascii=False) + "\n"


def load(path: Path | str) -> list[Event]:
    return [Event(**json.loads(line)) for line in Path(path).read_text(encoding="utf8").splitlines() if line.strip()]
