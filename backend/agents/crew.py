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
from .codex import NotReady, Turn
from .events import Log

TRIES = 3     # 同一件事最多做几次。一趟最多同时派 4 个，写在 dispatch 的参数里


@dataclass(frozen=True)
class Order:
    """一趟活"""
    run: str
    bot: str
    who: str                 # 替谁干活。给什么内容按这个人能看的来
    by: str                  # 谁让它做的
    task: str                # 给 Agent 看的
    line: str = ""           # 给人看的一句话，比如“按甲的原话写初稿”
    memory: str = ""         # 这个 Bot 记得的、这个人能看的
    paragraph: bool = False  # 要不要交正文
    recording: str = ""      # 连不上 Codex 时放哪份录制


class Failed(Exception):
    """这一步没做成，原因给人看"""


@dataclass
class _Sub:
    n: int
    session: str = ""
    token: str = ""
    stopped: bool = False
    again: bool = False                                  # 点了“接着做”
    over: bool = False                                   # 已经交活
    words: list[str] = field(default_factory=list)       # 还没说给它听的插话
    wake: asyncio.Event = field(default_factory=asyncio.Event)
    gate: asyncio.Lock = field(default_factory=asyncio.Lock)


class Crew:
    """agent：有 open、ask、stop、say 四个动作的东西，见 codex.Codex；测试里换成假的。

    guard(words)：人插的话越过锚点或红线，返回原因；没问题返回空。
    check(segs)：正文不合格，返回原因；没问题返回空。默认只查裸数字，后端要换成再加上“引用存不存在”的。
    """

    def __init__(self, agent, tools: Tools, log: Log, *, limit: float = 300,
                 guard: Callable[[str], str | None] = lambda words: None,
                 check: Callable[[list], str | None] = bare_number):
        self.agent, self.tools, self.log, self.limit, self.guard, self.check = agent, tools, log, limit, guard, check
        # (哪趟活, 第几个子 Agent) → 会话编号，组长是 None。要存进数据库，重启后靠它 resume
        self.sessions: dict[tuple[str, int | None], str] = {}
        self._subs: dict[tuple[str, int], _Sub] = {}
        self._box: dict[tuple[str, str], dict] = {}      # 组长用工具交上来的东西
        self._expect: dict[str, set[int]] = {}           # 这次该验收哪几份
        self._turns = defaultdict(asyncio.Lock)          # 一个小组一次只做一趟活，新来的排队
        self._chats: dict[tuple[str, str], tuple[str, str]] = {}   # (谁, 哪个 Bot) → 会话、通行证
        self._talking = defaultdict(asyncio.Lock)
        tools.on(DISPATCH)(self._take_plan)
        tools.on(MERGE)(self._take_review)
        tools.on(PARAGRAPH)(self._take_paragraph)

    # ---------- 一趟活 ----------

    async def run(self, o: Order) -> dict:
        """返回 {"ok", "line", "segs"}。没做成也正常返回，原因在 line。

        一开始就连不上 Codex，抛 NotReady，外面可以换成录制。
        """
        async with self._turns[o.bot]:
            self.log.add(o.run, "start", bot=o.bot, by=o.by, who=o.who, line=o.line or o.task)
            token = self.tools.issue(Pass(o.run, o.bot, o.who, for_lead(o.bot)))
            begun = False
            try:
                lead = self.sessions[o.run, None] = await self.agent.open(prompts.lead(o.bot, o.memory), token)
                plan, _ = await self._hand_in(o.run, lead, DISPATCH, prompts.plan(o.task))
                begun = True
                jobs = [{"n": n, **j} for n, j in enumerate(plan["jobs"], 1)]
                self.log.add(o.run, "plan", why=plan["why"], jobs=jobs)
                missing = await self._team(o, lead, jobs) if jobs else []
                words = prompts.finish(o.paragraph, missing)
                if o.paragraph:
                    paper, line = await self._hand_in(o.run, lead, PARAGRAPH, words)
                else:
                    paper, line = {}, (await self._lead_turn(lead, words)).text
                out = {"ok": True, "line": line or "做完了", "segs": paper.get("segs"), "missing": missing}
            except NotReady as e:
                if not begun:
                    raise
                out = {"ok": False, "line": f"做到一半断开了。{e}"}
            except Failed as e:
                out = {"ok": False, "line": str(e)}
            except BaseException as e:
                # 整趟被取消，或者代码出错：也要有个结束，不能一直显示“正在做”
                self.log.add(o.run, "end", ok=False, line="被取消了" if isinstance(e, asyncio.CancelledError) else "后端出错了")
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
            done = await asyncio.gather(*(self._work(o, subs[n], words) for n, words in todo.items()))
            self._expect[o.run] = set(todo)
            review, _ = await self._hand_in(o.run, lead, MERGE, prompts.review(dict(zip(todo, done)), left))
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
                x.session = self.sessions[o.run, x.n] = await self.agent.open(prompts.sub(o.bot), x.token)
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
            await x.wake.wait()

    # ---------- 私下聊天 ----------

    async def chat(self, bot: str, who: str, words: str, memory: str = "") -> str:
        """跟 Bot 私下说一句。会话按人分开，不记进事件，Agent 只能查、不能写。

        memory 只放这个人能看的。后端存聊天记录时也要按人分开。
        """
        async with self._talking[who, bot]:
            if (who, bot) not in self._chats:
                token = self.tools.issue(Pass(f"chat-{who}-{bot}", bot, who, for_sub(bot), private=True))
                try:
                    self._chats[who, bot] = await self.agent.open(prompts.chat(bot, memory), token), token
                except BaseException:
                    self.tools.drop(token)
                    raise
            turn = await self._turn(self._chats[who, bot][0], words)
            if turn.stop != "end_turn" or not turn.text:
                raise Failed(_why(turn))
            return turn.text

    async def forget_chat(self, bot: str, who: str) -> None:
        """忘掉这段聊天，连 Codex 存在本机的记录一起删"""
        async with self._talking[who, bot]:
            if got := self._chats.pop((who, bot), None):
                self.tools.drop(got[1])
                await self.agent.forget(got[0])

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
        """插话。没照做就返回原因。停着的，说完就接着做"""
        x = self._live(run, n)
        async with x.gate:
            self._still_on(x)
            why = self.guard(words)
            self.log.add(run, "say", n, who=who, words=words, **({"refused": why} if why else {}))
            if why:
                return why
            if x.stopped:
                x.stopped = False
                x.words.append(words)
                x.wake.set()
            elif not (x.session and await self._steer(x.session, words)):
                x.words.append(words)   # 它刚好做完这一轮，下一轮再说给它听
            return None

    async def _steer(self, session: str, words: str) -> bool:
        with contextlib.suppress(Exception):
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

    async def _turn(self, session: str, words: str) -> Turn:
        asking = asyncio.ensure_future(self.agent.ask(session, words))
        try:
            return await asyncio.wait_for(asyncio.shield(asking), self.limit)
        except BaseException as e:
            if not asking.done():
                with contextlib.suppress(Exception):
                    await self.agent.stop(session)
                    await asyncio.wait_for(asking, 10)
            if isinstance(e, TimeoutError):
                raise Failed(f"超过 {self.limit:g} 秒没做完，停了") from e
            raise

    async def _lead_turn(self, session: str, words: str) -> Turn:
        turn = await self._turn(session, words)
        if turn.stop != "end_turn":
            raise Failed(f"组长没做完：{_why(turn)}")
        return turn

    async def _hand_in(self, run: str, session: str, tool: str, words: str) -> tuple[dict, str]:
        """让组长用工具交东西。没交就再提醒一次"""
        self._box.pop((run, tool), None)
        for say in (words, prompts.AGAIN[tool]):
            turn = await self._lead_turn(session, say)
            if got := self._box.pop((run, tool), None):
                return got, turn.text
        raise Failed({DISPATCH: "组长没有交出安排", MERGE: "组长没有验收", PARAGRAPH: "组长没有交正文"}[tool])

    # ---------- 组长交东西的三个工具 ----------

    def _take_plan(self, p: Pass, why: str, jobs: list) -> Answer:
        for j in jobs:
            if not all(j[k].strip() for k in ("name", "do", "done")):
                raise Refused("每件活都要写名字、做什么、怎样算做好")
        self._box[p.run, DISPATCH] = {"why": why, "jobs": jobs}
        return Answer("收到安排。这一轮到此为止，等子 Agent 交活。" if jobs else "收到。这一轮到此为止。")

    def _take_review(self, p: Pass, results: list) -> Answer:
        want, got = self._expect.get(p.run, set()), [r["n"] for r in results]
        if sorted(got) != sorted(want):
            raise Refused(f"这次要验收第 {'、'.join(map(str, sorted(want)))} 份，每份一条")
        if any(not r["ok"] and not r.get("why", "").strip() for r in results):
            raise Refused("退回的要写清原因和怎么改")
        self._box[p.run, MERGE] = {"results": results}
        return Answer("收到验收结果。这一轮到此为止。")

    def _take_paragraph(self, p: Pass, segs: list) -> Answer:
        if why := self.check(segs):
            raise Refused(why)
        self._box[p.run, PARAGRAPH] = {"segs": segs}
        return Answer("收到正文。")

    def _clean(self, run: str) -> None:
        for (r, n), x in [*self._subs.items()]:
            if r == run:
                self.tools.drop(x.token)
                del self._subs[r, n]
        for key in [k for k in self._box if k[0] == run]:
            del self._box[key]
        self._expect.pop(run, None)


def _why(turn: Turn) -> str:
    if turn.stop == "end_turn":
        return "什么都没交"
    return {"cancelled": "被中断了", "refusal": "它不肯做", "max_tokens": "内容太长，没写完", "max_turn_requests": "步数太多，停了"}.get(turn.stop, turn.stop)
