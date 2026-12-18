"""一趟活里发生的每一步。副聊天、过程追溯、录制回放都从这里来。

字段对应后端需求第 22 条。序号只增不减，断线的人说出收到第几号，就能把后面的补齐。
只有本人能看的活：查询和推送都要报是谁，不报就只给大家都能看的。
"""
import asyncio
import json
import os
import re
from dataclasses import asdict, dataclass, field, replace
from datetime import datetime, timezone
from pathlib import Path

from . import keys

KINDS = frozenset((
    "start", "plan", "spawn",          # 开始、定下安排、派出。安排能定多次，同一个子 Agent 也能派多次
    "thought",                         # 思考过程摘要（节流流式推给界面）
    "talk",                            # 组长边干边说的一句话，比如打算怎么干
    "use", "step",                     # 开始用一个工具、用完了。两条的 data.id 相同
    "run", "ran",                      # 开始跑一段代码、跑完了。两条的 data.id 相同
    "para",                            # 写了一段稿子，改了一段，或者在旁边贴了一句
    "failed", "handin", "accept",      # 没做成、交活、组长说收不收
    "stop", "say", "go",               # 人打断、插话、让它接着做
    "end",                             # 结束。data.ok 说做成没有
    "bots",                            # 自己建的 Bot 变了。不是一趟活
    "act",                             # 连了课题组服务器：页面上的一个动作，按服务器排的先后
    "placed",                          # 自己写的一段，服务器排好了：data.seq 那一条，先后算在这里
    "file",                            # 全组的资料多了一份，或者删了一份。不是一趟活
    "table",                           # 全组的实时结构化结果表（供跨机引用同步）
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
    thread: str = ""                   # 哪个对话。空着是第一个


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
        self._threads = {e.run: e.thread for e in self.events if e.thread}
        self._runs = max((int(e.run[1:]) for e in self.events if re.fullmatch(r"r\d+", e.run)), default=0)

    def new_run(self) -> str:
        """一个没用过的编号"""
        self._runs += 1
        return f"r{self._runs}"

    def only(self, run: str, who: str, thread: str = "") -> None:
        """这趟活只给 who 看，是哪个对话里的。要在记第一条之前说"""
        if who:
            self._only[run] = who
        if thread:
            self._threads[run] = thread

    def add(self, run: str, kind: str, sub: int | None = None, *, when: str = "", **data) -> Event:
        """when：别的电脑上发生的，那边写的是几点"""
        if kind not in KINDS:
            raise ValueError(f"没有这种事件：{kind}")
        e = Event(self.events[-1].seq + 1 if self.events else 1, run, kind, when or datetime.now(timezone.utc).isoformat(), sub, data, self._only.get(run, ""), self._threads.get(run, ""))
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

    def close_open_runs(self) -> list[str]:
        """后端重启后调一次：没做完的标成没做成，不能一直显示“正在做”"""
        open_ = {}
        for e in self.events:
            if e.kind == "start" and re.match(r"r\d", e.run):        # 别人电脑上的，这里关不了
                open_[e.run] = True
            elif e.kind == "end":
                open_.pop(e.run, None)
        for run in open_:
            self.add(run, "end", ok=False, line="后端重启了，这趟活没做完")
        return list(open_)

    def save(self, run: str, path: Path | str, who: str = "") -> None:
        """把一趟活连同它下面的存成录制，给 replay.py 放。同一个编号跑过几次的，只存最后一次。

        只给本人看的，要报是谁才存得了。本机路径、邮箱、密钥都去掉；原话还在，放进仓库前自己看一遍。
        """
        events = [e for e in self.since(0, who) if e.run == run or e.run.startswith(f"{run}/")]
        if not events:
            raise ValueError(f"没有 {run} 这趟活，或者它只给本人看，不能存成录制")
        last = max((i for i, e in enumerate(events) if e.kind == "start" and e.run == run), default=0)
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text("".join(_line(replace(e, data=_clean(e.data), to="", thread="")) for e in events[last:]), encoding="utf8")


_PATHS = re.compile(r"""(?:~|/(?:Users|home|private|var|tmp|opt))/[^\s"'`，。；、）)]+|\b[A-Za-z]:\\[^\s"'`，。；、）)]+""")
_MAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


def _clean(x):
    """本机路径、邮箱、账号名、密钥都去掉"""
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_clean(v) for v in x]
    if not isinstance(x, str):
        return x
    for own in keys.every():
        x = x.replace(own, "（密钥）")
    x = _MAIL.sub("（邮箱）", keys.SECRET.sub("（密钥）", _PATHS.sub("（本机路径）", x)))
    return re.sub(rf"(?<![A-Za-z0-9]){re.escape(Path.home().name)}(?![A-Za-z0-9])", "（账号）", x)


def _line(e: Event) -> str:
    return json.dumps(asdict(e), ensure_ascii=False) + "\n"


def load(path: Path | str) -> list[Event]:
    return [Event(**json.loads(line)) for line in Path(path).read_text(encoding="utf8").splitlines() if line.strip()]
