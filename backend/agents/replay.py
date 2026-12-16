"""放录制。不联网、不要登录，汇报和测试用它。

一份录制就是一趟真跑过的活的全部事件，用 Log.save 存下来。
"""
import asyncio
from pathlib import Path

from .crew import Failed, Order
from .events import Event, Log, load


class Replay:
    def __init__(self, folder: Path | str, log: Log, pace: float = 0.25):
        self.folder, self.log, self.pace = Path(folder), log, pace
        self._stopped: dict[str, set[int]] = {}
        self._wake = asyncio.Event()

    async def run(self, o: Order, started: bool = False) -> dict:
        """started：外面已经记过“开始”，比如真跑失败换过来的"""
        if not started:
            self.log.add(o.run, "start", bot=o.bot, by=o.by, who=o.who, line=o.line or o.task, recorded=True)
        path = self.folder / f"{o.recording}.jsonl"
        if not o.recording or not path.is_file():
            out = {"ok": False, "line": "没有录制过这一段，现在也连不上 Codex"}
            self.log.add(o.run, "end", **out)
            return out
        self._stopped[o.run] = set()
        held: list[Event] = []
        out: dict = {}
        try:
            for e in load(path):
                if e.kind in ("start", "stop", "say", "go"):   # 录的时候谁插过话，不跟着放
                    continue
                await asyncio.sleep(self.pace)
                if e.sub is None or e.kind == "accept":
                    while self._stopped[o.run]:                # 组长要等停着的那个
                        await self._woken()
                    held = [x for x in held if not self._emit(o.run, x)]
                elif e.sub in self._stopped[o.run]:
                    held.append(e)                             # 这一个停着，别的照做
                    continue
                else:
                    held = [x for x in held if x.sub != e.sub or not self._emit(o.run, x)]
                self._emit(o.run, e)
                if e.kind == "end":
                    out = e.data
        finally:
            del self._stopped[o.run]
        return out

    def _emit(self, run: str, e: Event) -> bool:
        self.log.add(run, e.kind, e.sub, **{**e.data, "recorded": True})
        return True

    async def _woken(self) -> None:
        self._wake.clear()
        await self._wake.wait()

    async def stop(self, run: str, n: int, who: str) -> None:
        self._live(run).add(n)
        self.log.add(run, "stop", n, who=who)

    async def go(self, run: str, n: int, who: str) -> None:
        self._live(run).discard(n)
        self.log.add(run, "go", n, who=who)
        self._wake.set()

    async def say(self, run: str, n: int, who: str, words: str) -> str | None:
        """话会留下，但结果是录好的，不会变"""
        self._live(run).discard(n)
        self.log.add(run, "say", n, who=who, words=words, recorded=True)
        self._wake.set()
        return None

    def _live(self, run: str) -> set[int]:
        if run not in self._stopped:
            raise Failed("这趟活已经过去了，只能看")
        return self._stopped[run]
