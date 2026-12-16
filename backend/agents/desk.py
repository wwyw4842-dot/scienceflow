"""后端只用这一个：派活、打断、插话、接着做、私下聊天、工具箱。

SF_AGENT=replay（默认）放录制；SF_AGENT=codex 真跑，一开始就连不上、一点动静都没有，才换录制。
"""
import asyncio
import json
import logging
import os
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path

from ..tools import Tools, serve
from . import keys
from .chats import Chats
from .codex import Codex, NotReady
from .crew import Crew, Failed, Order
from .events import Log
from .replay import Replay
from .toolbox import Toolbox

log_ = logging.getLogger(__name__)


class _Engine:
    """一套正在跑的 Codex：适配器进程、工具服务、Crew"""

    def __init__(self, crew: Crew, stack: AsyncExitStack):
        self.crew, self._stack, self.uses, self.bad, self.closed = crew, stack, 0, False, False

    @property
    def fresh(self) -> bool:
        """还能接新活。断开了、没登录、换过 key、插件变了，都要重新起一套"""
        agent = self.crew.agent
        return not self.bad and not agent.gone.is_set() and agent.key == keys.current() and agent.plugins == self.crew.toolbox.plugins()

    async def close(self) -> None:
        self.crew.close()
        await self._stack.aclose()


class Desk:
    """用法：async with Desk(tools, log, 录制放哪, guard=..., check=...) as desk

    整个后端只开一个，一直开着。guard、check、limit、at_once、per_bot 见 crew.Crew。
    """

    def __init__(self, tools: Tools, log: Log, recordings: Path | str, *, mode: str | None = None, pace: float = 0.25, **crew):
        self.mode = mode or os.environ.get("SF_AGENT") or "replay"
        if self.mode not in ("replay", "codex"):
            raise ValueError(f"SF_AGENT 只能是 replay 或 codex，现在是 {self.mode}")
        self.tools, self.log = tools, log
        self.toolbox = Toolbox()
        self.toolbox.plug_into(tools)
        self._crew_args = {"chats": Chats(), "toolbox": self.toolbox, "start": self.start, **crew}
        self.replay = Replay(recordings, log, pace, **({"guard": crew["guard"]} if "guard" in crew else {}))
        self._now: _Engine | None = None
        self._gate = asyncio.Lock()                  # 同一时间只起一套
        self._where: dict[str, Crew | Replay] = {}   # 哪趟活在哪里做
        self._closing: set[asyncio.Task] = set()
        self._jobs: set[asyncio.Task] = set()        # 在后台做的

    async def __aenter__(self):
        if self.mode == "codex":
            await self._engine()                     # 先起好，第一趟活不用等
        return self

    async def __aexit__(self, *_):
        for job in self._jobs:
            job.cancel()
        await asyncio.gather(*self._jobs, return_exceptions=True)
        if self._now:
            self._put_away(self._now)
            self._now = None
        await asyncio.gather(*self._closing, return_exceptions=True)

    # ---------- 起 Codex、换 Codex ----------

    async def _engine(self) -> _Engine | None:
        """现在能用的那一套。起不来返回空，下一次再试"""
        async with self._gate:
            if self._now and self._now.fresh:
                return self._now
            old, self._now = self._now, None
            if old and (not old.uses or old.crew.agent.gone.is_set()):
                self._put_away(old)                  # 还有人在用的，等用完再关，见 _using
            stack = AsyncExitStack()
            try:
                url = await stack.enter_async_context(serve(self.tools))
                agent = await stack.enter_async_context(Codex(url, plugins=self.toolbox.plugins(), outside=self.tools.outside))
            except BaseException as e:
                await stack.aclose()
                if isinstance(e, NotReady):
                    log_.warning("%s", e)
                    return None
                raise
            self._now = _Engine(Crew(agent, self.tools, self.log, **self._crew_args), stack)
            return self._now

    def _put_away(self, e: _Engine) -> None:
        """在后台关，不挡着别人"""
        if e.closed:
            return
        e.closed = True
        task = asyncio.create_task(e.close())
        self._closing.add(task)
        task.add_done_callback(self._closing.discard)

    @asynccontextmanager
    async def _using(self, e: _Engine):
        e.uses += 1
        try:
            yield e.crew
        except NotReady as bad:
            e.bad |= bad.broken
            raise
        finally:
            e.uses -= 1
            if not e.uses and e is not self._now:
                self._put_away(e)

    async def ready(self) -> bool:
        """现在能不能真跑。上次说没登录的，换了 key 才算能"""
        if self.mode != "codex" or (self._now and self._now.bad and self._now.crew.agent.key == keys.current()):
            return False
        return bool(await self._engine())

    # ---------- 派活 ----------

    def start(self, o: Order) -> int:
        """放到后台做，马上返回前面还有几趟。过程和结果都在事件里"""
        ahead = self._now.crew.ahead(o.bot) if self._now else 0
        job = asyncio.create_task(self._behind(o))
        self._jobs.add(job)
        job.add_done_callback(self._jobs.discard)
        return ahead

    async def _behind(self, o: Order) -> None:
        try:
            out = await self.run(o)
        except Exception:
            log_.exception("%s 出错了", o.run)
            return
        if o.chat:     # 结果写回那段聊天：人在“结束”事件里看到，Bot 在下一句之前听到
            told = {k: v for k, v in out.items() if v and k != "ok"}
            self._crew_args["chats"].news[o.only, o.chat].append(f"{o.run}（{o.line}）{'做完了' if out['ok'] else '没做成'}：{json.dumps(told, ensure_ascii=False)}")

    async def run(self, o: Order) -> dict:
        """做一趟活，做完返回 crew.ended 里那几项"""
        if o.run in self._where:
            raise ValueError(f"{o.run} 正在做，每趟活要用新编号")
        self._where[o.run] = self.replay             # 先占住编号，再去等 Codex 起来
        started = False
        try:
            if self.mode == "codex" and (e := await self._engine()):
                self._where[o.run] = e.crew
                try:
                    async with self._using(e) as crew:
                        return await crew.run(o)
                except NotReady as bad:
                    log_.warning("%s，换成录制", bad)
                    started = True
            self._where[o.run] = self.replay
            return await self.replay.run(o, started)
        finally:
            self._where.pop(o.run, None)

    async def stop(self, run: str, n: int, who: str) -> None:
        """打断第 n 个子 Agent，0 是组长。已经交活、已经结束的抛 Failed，原因可以直接给人看。go、say 一样"""
        await self._at(run).stop(run, n, who)

    async def go(self, run: str, n: int, who: str) -> None:
        await self._at(run).go(run, n, who)

    async def say(self, run: str, n: int, who: str, words: str) -> str:
        """插话，一定照转。有要提醒的就返回一句，没有返回空"""
        return await self._at(run).say(run, n, who, words)

    def _at(self, run: str) -> Crew | Replay:
        return self._where.get(run.split("/")[0]) or self.replay     # 总管交给别的 Bot 的，斜杠前面是总管那趟的编号

    # ---------- 私下聊天 ----------

    async def chat(self, bot: str, who: str, words: str, memory: str = "") -> str | None:
        """跟 Bot 私下说一句。它能直接开工，见 start。放录制时、连不上、太慢时返回空，后端改用原来按关键词的回答"""
        if self.mode != "codex" or not (e := await self._engine()):
            return None
        try:
            async with self._using(e) as crew:
                return await crew.chat(bot, who, words, memory)
        except (NotReady, Failed) as bad:
            log_.warning("私下聊天没成：%s", bad)
            return None

    async def forget_chat(self, bot: str, who: str) -> None:
        """忘掉这段聊天，连 Codex 存在本机的一起删。没删成抛 Failed"""
        if not self._crew_args["chats"].of(who, bot):
            return
        if self.mode != "codex" or not (e := await self._engine()):
            raise Failed("现在连不上 Codex，还没删掉")
        async with self._using(e) as crew:
            await crew.forget_chat(bot, who)
