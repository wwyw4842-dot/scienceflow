"""一趟活怎么做：组长安排 → 子 Agent 同时做 → 组长验收 → 组长收尾。

派谁、派几个、能不能打断，都由这里管，不用 Codex 自带的多 Agent。
"""
import asyncio
import contextlib
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field

from ..tools import Answer, Pass, Refused, Tools
from ..tools.catalog import DISPATCH, MERGE, PARAGRAPH, for_lead, for_sub
from ..tools.paper import bare_number
from . import prompts
from .chats import Chats
from .codex import NotReady, Turn
from .events import Log

TRIES = 3     # 同一件事最多做几次。一趟最多同时派 4 个，写在 dispatch 的参数里


@dataclass(frozen=True)
class Order:
    """一趟活。过程大家都看得到，所以 task 和 memory 只能放大家都能看的"""
    run: str                 # 编号，每趟活一个新的
    bot: str
    who: str                 # 替谁干活
    by: str                  # 谁让它做的
    task: str                # 给 Agent 看的
    line: str = ""           # 给人看的一句话，比如“按甲的原话写初稿”
    memory: str = ""         # 这个 Bot 记得的、大家都能看的。没公开的想法、私下教的不能放
    paragraph: bool = False  # 要不要交正文
    recording: str = ""      # 连不上 Codex 时放哪份录制


class Failed(Exception):
    """这一步没做成，原因给人看"""


class _TooSlow(Failed):
    pass


class _Waiting(Failed):
    """要等人批准，这趟活先收住"""


@dataclass
class _Sub:
    n: int
    session: str = ""
    token: str = ""
    stopped: bool = False
    again: bool = False                                  # 点了“接着做”
    over: bool = False                                   # 已经交活
    words: list[str] = field(default_factory=list)       # 还没说给它听的插话
    told: list[str] = field(default_factory=list)        # 主人说过的全部，组长验收时要对照
    wake: asyncio.Event = field(default_factory=asyncio.Event)
    gate: asyncio.Lock = field(default_factory=asyncio.Lock)


def ended(ok: bool, line: str, segs: list | None = None, missing: list | None = None, waiting: str = "") -> dict:
    """一趟活的结果。run 返回它，“结束”事件里也是它"""
    return {"ok": ok, "line": line, "segs": segs, "missing": missing or [], "waiting": waiting}


class Crew:
    """agent：见 codex.Codex；测试里换成假的。

    guard(words)：人插的话越过锚点或红线，返回原因；没问题返回空。
    check(segs)：正文还有别的不合格，返回原因；没问题返回空。裸数字一定会查，不用写在这里。
    limit：每一轮最多几秒。first：组长第一轮最多几秒，超过就换录制。
    """

    def __init__(self, agent, tools: Tools, log: Log, *, limit: float = 300, first: float = 120, chats: Chats | None = None,
                 guard: Callable[[str], str | None] = lambda words: None,
                 check: Callable[[list], str | None] = lambda segs: None):
        self.agent, self.tools, self.log, self.limit, self.first = agent, tools, log, limit, first
        self.guard, self.check, self.chats = guard, check, chats or Chats()
        # (哪趟活, 第几个子 Agent) → 会话编号，组长是 None
        self.sessions: dict[tuple[str, int | None], str] = {}
        self._subs: dict[tuple[str, int], _Sub] = {}
        self._box: dict[tuple[str, str], dict] = {}        # 组长用工具交上来的东西
        self._expect: dict[str, dict[int, bool]] = {}      # 这次该验收哪几份，各自做成没有
        self._turns = defaultdict(asyncio.Lock)            # 一个小组一次只做一趟活，新来的排队
        self._open_chats: dict[tuple[str, str], tuple[str, str]] = {}   # (谁, 哪个 Bot) → 会话、通行证
        self._talking = defaultdict(asyncio.Lock)

    def close(self) -> None:
        """换掉这一套之前调：私下聊天的通行证收回"""
        for _, token in self._open_chats.values():
            self.tools.drop(token)
        self._open_chats.clear()

    # ---------- 一趟活 ----------

    async def run(self, o: Order) -> dict:
        """返回见 ended。没做成也正常返回，原因在 line。

        还没定下安排就连不上、超时，抛 NotReady，外面换成录制。
        """
        async with self._turns[o.bot]:
            self.log.add(o.run, "start", bot=o.bot, by=o.by, who=o.who, line=o.line or "接到一趟活")
            self.tools.receivers[o.run] = {DISPATCH: self._take_plan, MERGE: self._take_review, PARAGRAPH: self._take_paragraph}
            token = self.tools.issue(Pass(o.run, o.bot, o.who, for_lead(o.bot)))
            begun = False
            try:
                lead = self.sessions[o.run, None] = await self.agent.open(prompts.lead(o.bot, o.memory), token)
                plan, _ = await self._hand_in(o.run, lead, DISPATCH, prompts.plan(o.task), self.first)
                begun = True
                jobs = [{"n": n, **j} for n, j in enumerate(plan["jobs"], 1)]
                self.log.add(o.run, "plan", why=plan["why"], jobs=jobs)
                missing = await self._team(o, lead, jobs) if jobs else []
                words = prompts.finish(o.paragraph, missing)
                if o.paragraph:
                    paper, line = await self._hand_in(o.run, lead, PARAGRAPH, words)
                else:
                    paper, line = {}, (await self._lead_turn(lead, words)).text
                waiting = self.tools.waiting.get(o.run, "")
                out = ended(True, line or "做完了", paper.get("segs"), missing, waiting)
            except _Waiting as e:
                out = ended(False, f"等{e}批准", waiting=str(e))
            except (NotReady, _TooSlow) as e:
                if not begun:
                    raise e if isinstance(e, NotReady) else NotReady(str(e), broken=False) from e
                out = ended(False, f"做到一半停了：{e}")
            except Failed as e:
                out = ended(False, str(e))
            except BaseException as e:
                # 整趟被取消，或者代码出错：也要有个结束，不能一直显示“正在做”
                self.log.add(o.run, "end", **ended(False, "被取消了" if isinstance(e, asyncio.CancelledError) else "后端出错了"))
                raise
            finally:
                self.tools.drop(token)
                self._clean(o.run)
            self.log.add(o.run, "end", **out)
            return out

    async def _team(self, o: Order, lead: str, jobs: list[dict]) -> list[str]:
        """派出去、验收、退回重做。返回到最后也没做成的那几件"""
        subs = {j["n"]: _Sub(j["n"]) for j in jobs}
        todo = {j["n"]: prompts.job(j["do"], j["done"]) for j in jobs}
        for j in jobs:
            self._subs[o.run, j["n"]] = subs[j["n"]]
            self.log.add(o.run, "spawn", j["n"], name=j["name"], do=j["do"], done=j["done"])
        for left in range(TRIES - 1, -1, -1):
            done = await _together({n: self._work(o, subs[n], words) for n, words in todo.items()})
            self._expect[o.run] = {n: ok for n, (_, ok) in done.items()}
            review, _ = await self._hand_in(o.run, lead, MERGE, prompts.review(done, left, {n: subs[n].told for n in done}))
            todo = {}
            for r in sorted(review["results"], key=lambda r: r["n"]):
                self.log.add(o.run, "accept", r["n"], ok=r["ok"], why=r.get("why", ""))
                if not r["ok"]:
                    todo[r["n"]] = prompts.redo(r["why"])
            if not todo:
                break
        return [j["name"] for j in jobs if j["n"] in todo]

    async def _work(self, o: Order, x: _Sub, words: str) -> tuple[str, bool]:
        """一个子 Agent 做一次。返回它交的话，或没做成的原因"""
        x.over = False
        try:
            if not x.session:
                x.token = self.tools.issue(Pass(o.run, o.bot, o.who, for_sub(o.bot), x.n))
                try:
                    x.session = self.sessions[o.run, x.n] = await self.agent.open(prompts.sub(o.bot), x.token)
                except BaseException:
                    self.tools.drop(x.token)
                    raise
            turn = None
            while (words := await self._next(x, turn, words)) is not None:
                turn = await self._turn(x.session, words)
                words = None
            if turn.stop != "end_turn" or not turn.text:
                raise Failed(_why(turn))
        except (Failed, NotReady) as e:
            x.over = True
            self.log.add(o.run, "failed", x.n, why=str(e))
            return str(e), False
        self.log.add(o.run, "handin", x.n, text=turn.text)
        return turn.text, True

    async def _next(self, x: _Sub, turn: Turn | None, words: str | None) -> str | None:
        """接下来对它说什么。停着就等人开口；没话说了就返回空，算交活"""
        while True:
            async with x.gate:
                if not x.stopped:
                    if x.words:
                        said, x.words = prompts.said("\n".join(x.words)), []
                        return f"{words}\n\n{said}" if words else said
                    if words:
                        return words
                    if x.again and turn and turn.stop == "cancelled":
                        x.again = False
                        return prompts.GO
                    x.over = True
                    return None
                x.wake.clear()
            # 停着的时候 Codex 断了，要知道，不能一直等下去
            if not await _either(x.wake, self.agent.gone):
                raise NotReady("停着的时候，Codex 断开了")

    # ---------- 私下聊天 ----------

    async def chat(self, bot: str, who: str, words: str, memory: str = "") -> str:
        """跟 Bot 私下说一句。会话按人分开，不记进事件，Agent 只能查、不能写。

        memory 可以放这个人自己的私人内容。后端存聊天记录时也要按人分开。
        """
        async with self._talking[who, bot]:
            if (who, bot) not in self._open_chats:
                token = self.tools.issue(Pass(f"chat-{who}-{bot}", bot, who, for_sub(bot), private=True))
                try:
                    self._open_chats[who, bot] = await self._pick_up(bot, who, prompts.chat(bot, memory), token), token
                except BaseException:
                    self.tools.drop(token)
                    raise
            try:
                turn = await self._turn(self._open_chats[who, bot][0], words)
            except BaseException:
                # 上一句可能还没停干净，这个会话先放下，下一句重新接
                self.tools.drop(self._open_chats.pop((who, bot))[1])
                raise
            if turn.stop != "end_turn" or not turn.text:
                raise Failed(_why(turn))
            return turn.text

    async def _pick_up(self, bot: str, who: str, instructions: str, token: str) -> str:
        """接着上次的聊。接不上就开新的，旧的编号留着，“忘掉”时一起删"""
        if old := self.chats.of(who, bot):
            try:
                await self.agent.resume(old[-1], instructions, token)
                return old[-1]
            except NotReady as e:
                if e.broken:
                    raise
        session = await self.agent.open(instructions, token)
        self.chats.add(who, bot, session)
        return session

    async def forget_chat(self, bot: str, who: str) -> None:
        """忘掉这段聊天，连 Codex 存在本机的记录一起删。没删成会抛 Failed，编号留着，可以再试"""
        async with self._talking[who, bot]:
            for session in self.chats.of(who, bot):
                try:
                    await self.agent.forget(session)
                except NotReady as e:
                    raise Failed("还没删掉，过一会儿再试") from e
                self.chats.drop(who, bot, session)
            if got := self._open_chats.pop((who, bot), None):
                self.tools.drop(got[1])

    # ---------- 人来打断、插话。谁能点，由后端先查：只有这个 Bot 的主人 ----------

    async def stop(self, run: str, n: int, who: str) -> None:
        x = self._live(run, n)
        async with x.gate:
            self._still_on(x)
            if x.stopped:
                return
            x.stopped, x.again = True, False
            self.log.add(run, "stop", n, who=who)
        if x.session:
            with contextlib.suppress(NotReady):   # 断开了的话，_next 会知道
                await self.agent.stop(x.session)

    async def go(self, run: str, n: int, who: str) -> None:
        """不改什么，接着做"""
        x = self._live(run, n)
        async with x.gate:
            self._still_on(x)
            if not x.stopped:
                return
            x.stopped, x.again = False, True
            self.log.add(run, "go", n, who=who)
            x.wake.set()

    async def say(self, run: str, n: int, who: str, words: str) -> str | None:
        """插话。没照做就返回原因，照做了返回空。停着的，说完就接着做"""
        x = self._live(run, n)
        async with x.gate:
            self._still_on(x)
            why = self.guard(words)
            self.log.add(run, "say", n, who=who, words=words, **({"refused": why} if why else {}))
            if why:
                return why
            x.told.append(words)
            if x.stopped:
                x.stopped = False
                x.words.append(words)
                x.wake.set()
            elif not (x.session and await self._steer(x.session, words)):
                x.words.append(words)   # 它刚好做完这一轮，下一轮再说给它听
            return None

    async def _steer(self, session: str, words: str) -> bool:
        with contextlib.suppress(NotReady):
            return await self.agent.say(session, prompts.said(words))
        return False

    def _live(self, run: str, n: int) -> _Sub:
        if not (x := self._subs.get((run, n))):
            raise Failed("这趟活已经过去了，只能看")
        return x

    @staticmethod
    def _still_on(x: _Sub) -> None:
        if x.over:
            raise Failed("它已经交活了")

    # ---------- 说一轮 ----------

    async def _turn(self, session: str, words: str, limit: float | None = None) -> Turn:
        limit = limit or self.limit
        asking = asyncio.ensure_future(self.agent.ask(session, words))
        try:
            return await asyncio.wait_for(asyncio.shield(asking), limit)
        except BaseException as e:
            slow = isinstance(e, TimeoutError) and not asking.done()
            if not asking.done():
                with contextlib.suppress(Exception):
                    await self.agent.stop(session)
                with contextlib.suppress(Exception, asyncio.CancelledError):
                    await asyncio.wait_for(asking, 10)     # 打断没成功也要收掉，到时间会直接取消
            if slow:
                raise _TooSlow(f"超过 {limit:g} 秒没做完，停了") from e
            raise

    async def _lead_turn(self, session: str, words: str, limit: float | None = None) -> Turn:
        turn = await self._turn(session, words, limit)
        if turn.stop != "end_turn":
            raise Failed(f"组长没做完：{_why(turn)}")
        return turn

    async def _hand_in(self, run: str, session: str, tool: str, words: str, limit: float | None = None) -> tuple[dict, str]:
        """让组长用工具交东西。没交就再提醒一次；是在等人批准的，不催"""
        self._box.pop((run, tool), None)
        for say in (words, prompts.AGAIN[tool]):
            self.tools.waiting.pop(run, None)
            turn = await self._lead_turn(session, say, limit)
            if got := self._box.pop((run, tool), None):
                return got, turn.text
            if who := self.tools.waiting.get(run):
                raise _Waiting(who)
        raise Failed({DISPATCH: "组长没有交出安排", MERGE: "组长没有验收", PARAGRAPH: "组长没有交正文"}[tool])

    # ---------- 组长交东西的三个工具 ----------

    def _take_plan(self, p: Pass, why: str, jobs: list) -> Answer:
        for j in jobs:
            if not all(j[k].strip() for k in ("name", "do", "done")):
                raise Refused("每件活都要写名字、做什么、怎样算做好")
        self._box[p.run, DISPATCH] = {"why": why, "jobs": jobs}
        return Answer("收到安排。这一轮到此为止，等子 Agent 交活。" if jobs else "收到。这一轮到此为止。")

    def _take_review(self, p: Pass, results: list) -> Answer:
        want = self._expect.get(p.run, {})
        if sorted(r["n"] for r in results) != sorted(want):
            raise Refused(f"这次要验收第 {'、'.join(map(str, sorted(want)))} 份，每份一条")
        for r in results:
            if r["ok"] and not want[r["n"]]:
                raise Refused(f"第 {r['n']} 份没做成，不能收下。写清原因和怎么改")
            if not r["ok"] and not r.get("why", "").strip():
                raise Refused("退回的要写清原因和怎么改")
        self._box[p.run, MERGE] = {"results": results}
        return Answer("收到验收结果。这一轮到此为止。")

    def _take_paragraph(self, p: Pass, segs: list) -> Answer:
        if why := bare_number(segs) or self.check(segs):
            raise Refused(why)
        self._box[p.run, PARAGRAPH] = {"segs": segs}
        return Answer("收到正文。")

    def _clean(self, run: str) -> None:
        self.tools.receivers.pop(run, None)
        self.tools.waiting.pop(run, None)
        for (r, n), x in [*self._subs.items()]:
            if r == run:
                self.tools.drop(x.token)
                del self._subs[r, n]
        for key in [k for k in self._box if k[0] == run]:
            del self._box[key]
        self._expect.pop(run, None)


async def _together(work: dict) -> dict:
    """同时做。有一个出了意料之外的错，其余的先停下再报，不能外面都结束了它们还在跑"""
    try:
        async with asyncio.TaskGroup() as g:
            tasks = {n: g.create_task(w) for n, w in work.items()}
    except BaseExceptionGroup as e:
        raise e.exceptions[0] from None
    return {n: t.result() for n, t in tasks.items()}


async def _either(wake: asyncio.Event, gone: asyncio.Event) -> bool:
    """等人开口，或者 Codex 断开。人开口了返回 True"""
    tasks = [asyncio.create_task(e.wait()) for e in (wake, gone)]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        return wake.is_set()
    finally:
        for t in tasks:
            t.cancel()


def _why(turn: Turn) -> str:
    if turn.stop == "end_turn":
        return "什么都没交"
    return {"cancelled": "被中断了", "refusal": "它不肯做", "max_tokens": "内容太长，没写完", "max_turn_requests": "步数太多，停了"}.get(turn.stop, turn.stop)
