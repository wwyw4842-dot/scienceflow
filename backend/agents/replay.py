"""放录制。不联网、不要登录，汇报和测试用它。

一份录制就是一趟真跑过的活的全部事件，连同它下面的，用 Log.save 存下来。
哪句话放哪份，写在 recordings/index.json：said 每一条都要在人说的话里找得到，draft 每一条都要在稿子里找得到，从上往下第一个合适的。
"""
import asyncio
import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path

from ..tools.paper import Draft
from .crew import Failed, Order, begin, ended
from .events import Event, Log, load


@dataclass
class _Show:
    draft: Draft
    on: set[int] = field(default_factory=lambda: {0})    # 派出去了、还没交活的。0 是组长
    stopped: set[int] = field(default_factory=set)
    wake: asyncio.Event = field(default_factory=asyncio.Event)
    paras: dict[int, dict] = field(default_factory=dict)      # 录的时候的段号 → 现在这份稿子里的


class Replay:
    def __init__(self, folder: Path | str, log: Log, pace: float = 0.25, guard: Callable[[str], str | None] = lambda words: None):
        self.folder, self.log, self.pace, self.guard = Path(folder), log, pace, guard
        self._shows: dict[str, _Show] = {}

    async def run(self, o: Order, started: bool = False) -> dict:
        """started：外面已经记过“开始”，比如真跑失败换过来的"""
        if not started:
            begin(self.log, o, recorded=True)
        name = o.recording or self._pick(o)
        path = self.folder / f"{name}.jsonl"
        if not name or not path.is_file():
            out = ended(False, "没有录制过这一段，现在也连不上 Codex")
            self.log.add(o.run, "end", **out)
            return out
        show = self._shows[o.run] = _Show(o.draft)
        try:
            return await self._play(o, show, load(path))
        except BaseException as e:
            self.log.add(o.run, "end", **ended(False, "没做完就停了" if isinstance(e, asyncio.CancelledError) else "后端出错了"))
            raise
        finally:
            del self._shows[o.run]

    def _pick(self, o: Order) -> str:
        """人说的这句话，有没有录过"""
        index = self.folder / "index.json"
        if not o.talk or not index.is_file():
            return ""
        draft = "\n".join(x["text"] for x in o.draft.rows)
        return next((r["file"] for r in json.loads(index.read_text(encoding="utf8"))
                     if all(re.search(w, o.task) for w in r["said"]) and all(re.search(w, draft) for w in r.get("draft", []))), "")

    async def _play(self, o: Order, show: _Show, events: list[Event]) -> dict:
        held: list[Event] = []
        root = events[0].run if events else ""
        for e in events:
            if e.kind in ("stop", "say", "go") or (e.kind == "start" and e.run == root):   # 录的时候谁插过话，不跟着放
                continue
            if below := e.run != root:                     # 交给别的 Bot 的那一趟，算在派出去的那一个头上
                e = replace(e, sub=int(e.run.removeprefix(f"{root}/").split(".")[0]), data={**e.data, "_as": (e.run, e.sub)})
            await asyncio.sleep(self.pace)
            lead = not below and (e.sub is None or e.kind == "accept")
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
                last = self._emit(o, root, show, x)
            if e.kind == "end" and not below:
                return {**ended(False, ""), **last}
        out = ended(False, "这份录制不完整")
        self.log.add(o.run, "end", **out)
        return out

    def _emit(self, o: Order, root: str, show: _Show, e: Event) -> dict:
        """放一条。编号换成现在这趟的，段号换成现在这份稿子的"""
        data = {**e.data, "recorded": True}
        run, sub = data.pop("_as", (root, e.sub))
        if run == root and (e.kind == "spawn" or (e.kind == "accept" and not e.data.get("ok"))):
            show.on.add(sub)
        elif run == root and e.kind in ("handin", "failed"):
            show.on.discard(sub)
        if "child" in data:
            data["child"] = o.run + data["child"].removeprefix(root)
        if e.kind == "para" and data["how"] == "add":
            data.pop("after", None)
            data |= show.draft.write(data["segs"], None, data["part"])[0]
            show.paras[e.data["n"]] = {"n": data["n"], "part": data["part"]}
        elif e.kind == "para":                             # 录的时候只有这一个小节，所以段号就是小节里的第几段
            here = [x["n"] for x in show.draft.rows if x["part"] == data["part"]]
            n = here[data["n"] - 1] if data["n"] <= len(here) else data["n"]
            data["n"] = show.paras.setdefault(data["n"], {"n": n, "part": data["part"]})["n"]
        elif e.kind == "end":
            data["paras"] = [show.paras[p["n"]] for p in data.get("paras", []) if p["n"] in show.paras]
        run = o.run + run.removeprefix(root)
        self.log.only(run, o.only, o.thread)
        self.log.add(run, e.kind, sub, **data)
        return data

    async def stop(self, run: str, n: int, who: str) -> None:
        run, n, show = self._live(run, n)
        if n not in show.stopped:
            show.stopped.add(n)
            self.log.add(run, "stop", n or None, who=who)

    async def go(self, run: str, n: int, who: str) -> None:
        run, n, show = self._live(run, n)
        if n in show.stopped:
            show.stopped.discard(n)
            self.log.add(run, "go", n or None, who=who)
            show.wake.set()

    async def say(self, run: str, n: int, who: str, words: str) -> str:
        """话会留下，但结果是录好的，不会变"""
        run, n, show = self._live(run, n)
        warn = self.guard(words) or ""
        self.log.add(run, "say", n or None, who=who, words=words, recorded=True, **({"warn": warn} if warn else {}))
        show.stopped.discard(n)
        show.wake.set()
        return warn

    def _live(self, run: str, n: int) -> tuple[str, int, _Show]:
        run, _, rest = run.partition("/")
        n = int(rest.split(".")[0]) if rest else n            # 交给别的 Bot 的那一趟，停的是派出去的那一个
        if not (show := self._shows.get(run)):
            raise Failed("这趟活已经过去了，只能看")
        if n not in show.on:
            raise Failed("它已经交活了")
        return run, n, show
