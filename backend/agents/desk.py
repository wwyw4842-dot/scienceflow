"""后端只用这一个：派活、打断、插话、接着做。

SF_AGENT=replay（默认）放录制；SF_AGENT=codex 真跑，一开始连不上就自动换录制。
"""
import logging
import os
from contextlib import AsyncExitStack
from pathlib import Path

from ..tools import Tools, serve
from .codex import Codex, NotReady
from .crew import Crew, Order
from .events import Log
from .replay import Replay

log_ = logging.getLogger(__name__)


class Desk:
    """用法：async with Desk(tools, log, recordings) as desk: await desk.run(Order(...))"""

    def __init__(self, tools: Tools, log: Log, recordings: Path | str, *, mode: str | None = None, pace: float = 0.25, **crew):
        self.mode = mode or os.environ.get("SF_AGENT") or "replay"
        if self.mode not in ("replay", "codex"):
            raise ValueError(f"SF_AGENT 只能是 replay 或 codex，现在是 {self.mode}")
        self.tools, self.log, self._crew_args = tools, log, crew
        self.replay = Replay(recordings, log, pace)
        self.crew: Crew | None = None
        self._stack = AsyncExitStack()
        self._where: dict[str, Crew | Replay] = {}

    async def __aenter__(self):
        if self.mode == "codex":
            await self._start()
        return self

    async def __aexit__(self, *_):
        await self._stack.aclose()

    async def _start(self) -> None:
        """Codex 没起来不算错，先放录制，下一趟活再试"""
        stack = AsyncExitStack()
        try:
            url = await stack.enter_async_context(serve(self.tools))
            agent = await stack.enter_async_context(Codex(url))
        except NotReady as e:
            await stack.aclose()
            log_.warning("%s", e)
            return
        self._stack, self.crew = stack, Crew(agent, self.tools, self.log, **self._crew_args)

    async def run(self, o: Order) -> dict:
        started = False
        if self.mode == "codex":
            if not self.crew:
                await self._start()
            if crew := self.crew:
                self._where[o.run] = crew
                try:
                    return await crew.run(o)
                except NotReady as e:
                    log_.warning("%s", e)
                    started = True
                finally:
                    self._where.pop(o.run, None)
                await self._retire(crew)
        self._where[o.run] = self.replay
        try:
            return await self.replay.run(o, started)
        finally:
            self._where.pop(o.run, None)

    async def _retire(self, crew: Crew) -> None:
        """进程坏了就关掉，下一趟重新起。别的活还在用就先不关"""
        if self.crew is crew and crew not in self._where.values():
            self.crew = None
            await self._stack.aclose()

    async def chat(self, bot: str, who: str, words: str, memory: str = "") -> str | None:
        """跟 Bot 私下说一句。放录制时、连不上时返回空，后端改用原来按关键词的回答"""
        if self.mode != "codex":
            return None
        if not self.crew:
            await self._start()
        if not (crew := self.crew):
            return None
        try:
            return await crew.chat(bot, who, words, memory)
        except NotReady as e:
            log_.warning("%s", e)
            await self._retire(crew)
            return None

    async def forget_chat(self, bot: str, who: str) -> None:
        if self.crew:
            await self.crew.forget_chat(bot, who)

    async def stop(self, run: str, n: int, who: str) -> None:
        await self._at(run).stop(run, n, who)

    async def go(self, run: str, n: int, who: str) -> None:
        await self._at(run).go(run, n, who)

    async def say(self, run: str, n: int, who: str, words: str) -> str | None:
        return await self._at(run).say(run, n, who, words)

    def _at(self, run: str) -> Crew | Replay:
        return self._where.get(run) or self.replay
