"""放录制。不联网、不要登录，汇报和测试用它。

一份录制就是一趟真跑过的活的全部事件，用 Log.save 存下来。
"""
import asyncio
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from .crew import Failed, Order, begin, ended
from .events import Event, Log, load


@dataclass
class _Show:
    on: set[int] = field(default_factory=lambda: {0})    # 派出去了、还没交活的。0 是组长
    stopped: set[int] = field(default_factory=set)
    wake: asyncio.Event = field(default_factory=asyncio.Event)


class Replay:
    def __init__(self, folder: Path | str, log: Log, pace: float = 0.25, guard: Callable[[str], str | None] = lambda words: None):
        self.folder, self.log, self.pace, self.guard = Path(folder), log, pace, guard
        self._shows: dict[str, _Show] = {}

    async def run(self, o: Order, started: bool = False) -> dict:
        """started：外面已经记过“开始”，比如真跑失败换过来的"""
        self.log.only(o.run, o.only)
        if not started:
            begin(self.log, o, recorded=True)
        path = self.folder / f"{o.recording}.jsonl"
        if not o.recording or not path.is_file():
            out = ended(False, "没有录制过这一段，现在也连不上 Codex")
            self.log.add(o.run, "end", **out)
            return out
        show = self._shows[o.run] = _Show()
        try:
            return await self._play(o.run, show, load(path))
        except BaseException as e:
            self.log.add(o.run, "end", **ended(False, "没做完就停了" if isinstance(e, asyncio.CancelledError) else "后端出错了"))
            raise
        finally:
            del self._shows[o.run]

    async def _play(self, run: str, show: _Show, events: list[Event]) -> dict:
        held: list[Event] = []
        for e in events:
            if e.kind in ("start", "stop", "say", "go"):   # 录的时候谁插过话，不跟着放
                continue
            await asyncio.sleep(self.pace)
            lead = e.sub is None or e.kind == "accept"
            while 0 in show.stopped or (lead and show.stopped):     # 录好的没法改先后，组长要等停着的那个
                show.wake.clear()
                await show.wake.wait()
            if lead:
                ready, held = held, []
            elif e.sub in show.stopped:
                held.append(e)                             # 这一个停着，别的照做
                continue
            else:
                ready, held = [x for x in held if x.sub == e.sub], [x for x in held if x.sub != e.sub]
            for x in (*ready, e):
                self._emit(run, show, x)
            if e.kind == "end":
                return {**ended(False, ""), **e.data, "recorded": True}
        out = ended(False, "这份录制不完整")
        self.log.add(run, "end", **out)
        return out

    def _emit(self, run: str, show: _Show, e: Event) -> None:
        if e.kind == "spawn" or (e.kind == "accept" and not e.data.get("ok")):
            show.on.add(e.sub)
        elif e.kind in ("handin", "failed"):
            show.on.discard(e.sub)
        self.log.add(run, e.kind, e.sub, **{**e.data, "recorded": True})

    async def stop(self, run: str, n: int, who: str) -> None:
        show = self._live(run, n)
        if n not in show.stopped:
            show.stopped.add(n)
            self.log.add(run, "stop", n or None, who=who)

    async def go(self, run: str, n: int, who: str) -> None:
        show = self._live(run, n)
        if n in show.stopped:
            show.stopped.discard(n)
            self.log.add(run, "go", n or None, who=who)
            show.wake.set()

    async def say(self, run: str, n: int, who: str, words: str) -> str:
        """话会留下，但结果是录好的，不会变"""
        show = self._live(run, n)
        warn = self.guard(words) or ""
        self.log.add(run, "say", n or None, who=who, words=words, recorded=True, **({"warn": warn} if warn else {}))
        show.stopped.discard(n)
        show.wake.set()
        return warn

    def _live(self, run: str, n: int) -> _Show:
        if not (show := self._shows.get(run)):
            raise Failed("这趟活已经过去了，只能看")
        if n not in show.on:
            raise Failed("它已经交活了")
        return show
