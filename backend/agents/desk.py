"""后端只用这一个：跟 Bot 说话、派活、打断、插话、接着做、删对话、工具箱。

SF_AGENT=replay（默认）放录制；SF_AGENT=codex 真跑，一开始就连不上、一点动静都没有，才换录制。
"""
import asyncio
import contextlib
import logging
import os
from collections import defaultdict
from contextlib import AsyncExitStack, asynccontextmanager
from pathlib import Path

from ..tools import Tools, serve
from ..tools.paper import Draft
from . import keys, lock
from .chats import Chats, below, place
from .codex import Codex, NotReady, authenticate_codebuddy, cli
from .crew import Crew, Failed, Order, said
from .events import Log
from .files import Files
from .lab import Lab
from .replay import Replay
from .toolbox import Toolbox

log_ = logging.getLogger(__name__)


def _split_slot(slot: str) -> tuple[str, str]:
    """实例槽位编码：Codex 保持 "" / "<who>"，CodeBuddy 用 "codebuddy" / "codebuddy:<who>"。"""
    if slot == "codebuddy":
        return "codebuddy", ""
    if slot.startswith("codebuddy:"):
        return "codebuddy", slot.split(":", 1)[1]
    return "codex", slot


class _Engine:
    """一套正在跑的 Agent：适配器进程、工具服务、Crew。whose：实例槽位"""

    def __init__(self, crew: Crew, stack: AsyncExitStack, whose: str):
        self.crew, self._stack, self.whose, self.uses, self.bad, self.closed = crew, stack, whose, 0, False, False
        self.provider, self.owner = _split_slot(whose)
        self._login = any(keys.mark(self.owner, self.provider))

    @property
    def fresh(self) -> bool:
        """还能接新活。断开了、没登录、刚登录、换过 key 或请求地址、插件变了，都要重新起一套"""
        agent = self.crew.agent
        return (not self.bad and self._login == any(keys.mark(self.owner, self.provider)) and not agent.gone.is_set()
                and agent.key == keys.current(self.owner, self.provider)
                and getattr(agent, "url", None) == keys.current_url(self.owner, self.provider)
                and getattr(agent, "model", None) == keys.current_model(self.owner, self.provider)
                and (self.provider == "codebuddy" or agent.plugins == self.crew.toolbox.plugins()))

    async def close(self) -> None:
        await self._stack.aclose()


class Desk:
    """用法：async with Desk(tools, log, 录制放哪, guard=..., check=...) as desk

    整个后端只开一个，一直开着。guard、check、limit、at_once、per_bot 见 crew.Crew。
    """

    def __init__(self, tools: Tools, log: Log, recordings: Path | str, *, mode: str | None = None, pace: float = 0.25, **crew):
        self.mode = mode or os.environ.get("SF_AGENT") or "replay"
        if self.mode not in ("replay", "codex", "codebuddy"):
            raise ValueError(f"SF_AGENT 只能是 replay、codex 或 codebuddy，现在是 {self.mode}")
        self.tools, self.log = tools, log
        self.toolbox = Toolbox()
        self.toolbox.plug_into(tools)
        self.files = Files(log)
        self.lab = Lab(tools, self.files)
        self.lab.plug_into(tools)
        self._crew_args = {"toolbox": self.toolbox, "lab": self.lab, **crew}
        self._chats: dict[str, Chats] = {}           # 会话存在各自的 Codex 里，编号也各记各的
        self.replay = Replay(recordings, log, pace, **({"guard": crew["guard"]} if "guard" in crew else {}))
        self._now: dict[str, _Engine] = {}           # 每个人一套。没填自己的 key 的，用这台电脑上登录的那一套
        self._gates = defaultdict(asyncio.Lock)      # 一个人同一时间只起一套
        self._where: dict[str, Crew | Replay] = {}   # 哪趟活在哪里做
        self._closing: set[asyncio.Task] = set()
        self._jobs: dict[asyncio.Task, Order] = {}   # 在后台做的
        self._refused: dict[str, tuple] = {}         # 用这个登录试过，Codex 说没登录
        self._login: asyncio.subprocess.Process | None = None
        self._login_task: asyncio.Task | None = None

    async def __aenter__(self):
        if self.mode in ("codex", "codebuddy"):
            await self._engine("codebuddy" if self.mode == "codebuddy" else "")   # 先起好默认那套，第一趟活不用等
        return self

    async def __aexit__(self, *_):
        for job in self._jobs:
            job.cancel()
        await asyncio.gather(*self._jobs, return_exceptions=True)
        for e in self._now.values():
            self._put_away(e)
        self._now = {}
        await self._stop_login()
        await asyncio.gather(*self._closing, return_exceptions=True)

    # ---------- 起 Agent、换 Agent ----------

    def engine_of(self, who: str = "") -> str:
        """这个人当前用哪个引擎（codex 或 codebuddy）"""
        if self.mode == "codebuddy" and not (who and keys._raw_doc(who).get("agent") in keys.PROVIDERS):
            return "codebuddy"
        return keys.active_agent(who)

    def _whose(self, who: str) -> str:
        """他说话用哪一套槽位：Codex 保持 "" / "<who>"，CodeBuddy 按成员隔离为 "codebuddy:<who>"（无名时 "codebuddy"）"""
        provider = self.engine_of(who)
        if provider == "codebuddy":
            return f"codebuddy:{who}" if who else "codebuddy"
        own = bool(who and (keys.current(who, provider) or keys.current_url(who, provider) or keys.current_model(who, provider)))
        return who if own else ""

    def chats(self, whose: str) -> Chats:
        if "chats" in self._crew_args:
            return self._crew_args["chats"]
        if whose not in self._chats:
            provider, owner = _split_slot(whose)
            name = "chats-codebuddy.json" if provider == "codebuddy" else "chats.json"
            self._chats[whose] = Chats(lock.home(owner).parent / name)
        return self._chats[whose]

    async def _engine(self, whose: str = "") -> _Engine | None:
        """现在能用的那一套。起不来返回空，下一次再试"""
        async with self._gates[whose]:
            if (now := self._now.get(whose)) and now.fresh:
                return now
            old = self._now.pop(whose, None)
            if old and (not old.uses or old.crew.agent.gone.is_set()):
                self._put_away(old)                  # 还有人在用的，等用完再关，见 _using
            provider, owner = _split_slot(whose)
            stack = AsyncExitStack()
            try:
                url = await stack.enter_async_context(serve(self.tools))
                agent = await stack.enter_async_context(Codex(url, who=owner, plugins=self.toolbox.plugins(), outside=self.tools.outside, provider=provider))
            except BaseException as e:
                await stack.aclose()
                if isinstance(e, NotReady):
                    if e.login:
                        self._refused[whose] = keys.mark(owner, provider)
                    log_.warning("%s", e)
                    return None
                raise
            e = self._now[whose] = _Engine(Crew(agent, self.tools, self.log, **{"chats": self.chats(whose), **self._crew_args}), stack, whose)
            return e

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
            if bad.login:
                self._refused[e.whose] = keys.mark(e.owner, e.provider)
            raise
        finally:
            e.uses -= 1
            if not e.uses and e is not self._now.get(e.whose):
                self._put_away(e)

    async def state(self, who: str = "") -> str:
        """他现在是什么样：codex 能真跑（含 CodeBuddy），login 没登录，replay 只放录制或者引擎起不来。每次现查"""
        if self.mode not in ("codex", "codebuddy"):
            return "replay"
        whose = self._whose(who)
        provider, owner = _split_slot(whose)
        if provider == "codebuddy" and not (keys.codebuddy_bin() or (os.environ.get("SF_CODEBUDDY_COMMAND") or "").strip()):
            return "replay"
        now = keys.mark(owner, provider)
        if not any(now) or now == self._refused.get(whose):
            return "login"
        if await self._engine(whose):
            return "codex"
        return "login" if now == self._refused.get(whose) else "replay"

    async def login(self, who: str = "") -> None:
        """在这台电脑上打开登录流程（Codex 走 CLI 浏览器登录；CodeBuddy 走 ACP authenticate("internal") 拉起浏览器 OAuth）"""
        await self._stop_login()
        if self.engine_of(who) == "codebuddy":
            if not (keys.codebuddy_bin() or (os.environ.get("SF_CODEBUDDY_COMMAND") or "").strip()):
                return
            cb_home = lock.codebuddy_home()
            use_host = not os.environ.get("SF_CODEX_HOME")

            async def _run_cb_login() -> None:
                try:
                    await authenticate_codebuddy(cb_home, use_host_login=use_host)
                    for k in [k for k in self._refused if _split_slot(k)[0] == "codebuddy"]:
                        self._refused.pop(k, None)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    log_.warning("CodeBuddy 登录没完成：%s", exc)

            self._login_task = asyncio.create_task(_run_cb_login())
            return
        home = lock.home()
        self._login = await asyncio.create_subprocess_exec(*cli(), "login", env=lock.base(home), cwd=home, start_new_session=True,
                                                           stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)

    async def _stop_login(self) -> None:
        """没登完又点一次，或者要关了"""
        t, self._login_task = self._login_task, None
        if t and not t.done():
            t.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await t
        p, self._login = self._login, None
        if p and p.returncode is None:
            lock.kill(p.pid)
            await p.wait()

    # ---------- 说话、派活 ----------

    async def tell(self, bot: str, who: str, words: str, private: bool, thread: str = "", draft: Draft | None = None, memory: str = "") -> dict:
        """人跟 Bot 说一句，放到后台做，马上返回编号和前面还有几趟。它自己判断是答一句，还是派活、写稿；都在事件里。

        private：只有本人看得到。memory 这时能放他自己的私人内容，不然只能放大家都能看的。
        """
        o = said(self.log.new_run(), bot, who, words, private=private, thread=thread, draft=draft, memory=memory)
        return {"run": o.run, "ahead": self.start(o)}

    def start(self, o: Order) -> int:
        """放到后台做，马上返回前面还有几趟。过程和结果都在事件里"""
        e = self._now.get(self._whose(o.who))
        ahead = e.crew.ahead(o) if e else 0
        job = asyncio.create_task(self._behind(o))
        self._jobs[job] = o
        job.add_done_callback(lambda job: self._jobs.pop(job, None))
        return ahead

    async def _behind(self, o: Order) -> None:
        try:
            await self.run(o)
        except Exception:
            log_.exception("%s 出错了", o.run)

    async def run(self, o: Order) -> dict:
        """做一趟活，做完返回 crew.ended 里那几项"""
        if o.run in self._where:
            raise ValueError(f"{o.run} 正在做，每趟活要用新编号")
        self._where[o.run] = self.replay             # 先占住编号，再去等 Codex 起来
        started = False
        try:
            if self.mode in ("codex", "codebuddy") and (e := await self._engine(self._whose(o.who))):
                self._where[o.run] = e.crew
                try:
                    async with self._using(e) as crew:
                        out = await crew.run(o)
                    self._refused.pop(e.whose, None)
                    if os.environ.get("SF_RECORD") == "1" and out["ok"]:
                        self.log.save(o.run, lock.home().parent / "recordings" / f"{o.run}.jsonl", o.who)
                    return out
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

    # ---------- 删对话 ----------

    async def forget(self, bot: str, who: str, thread: str = "") -> None:
        """删掉一个对话：还在干的停掉，Codex 存在本机的会话一起删。过程记录还在。没删成抛 Failed，可以再试"""
        mine = [job for job, o in self._jobs.items() if o.talk and (o.who, o.bot, o.thread) == (who, bot, thread)]
        for job in mine:
            job.cancel()
        await asyncio.gather(*mine, return_exceptions=True)
        places = [place(bot, thread), place(bot, thread, private=False)]
        slots = ("", who, "codebuddy", *(f"codebuddy:{who}" for _ in (1,) if who))
        for whose in dict.fromkeys(slots):                   # 后来换过 key 或切过引擎的，几套里都可能有
            if not any(self.chats(whose).of(who, p) for where in places for p in (where, below(where))):
                continue
            if self.mode not in ("codex", "codebuddy") or not (e := await self._engine(whose)):
                raise Failed("现在连不上 Agent，还没删掉")
            async with self._using(e) as crew:
                await crew.forget(bot, who, thread)
