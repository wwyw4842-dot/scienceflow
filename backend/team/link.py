"""在后台一直同步。断网先攒着，连上再补，不会重、不会丢。

往上送：自己大家都看得到的记录、公开的动作、写出来的稿子、文件。私下的对话、没公开的想法不出这台电脑。
取下来：所有人的动作，和别人 Bot 的记录，按服务器排的先后接到本机的记录后面。大家照同一个先后算，看到的就一样。

一趟活在自己电脑上叫 r5，在别人那里叫 jia-3f2a-r5（谁、哪台电脑、第几趟），收发时在这里换。
"""
import asyncio
import contextlib
import json
import logging
import os
import re
import secrets
import uuid
from collections import OrderedDict
from dataclasses import asdict
from pathlib import Path

from ..agents import keys, lock
from ..agents.events import _clean
from ..agents.files import ID, RUN, Files, clean
from ..tools import Refused
from ..tools.catalog import BOTS, PEOPLE
from .client import Client, Down, Said

log_ = logging.getLogger(__name__)
WAIT = 25                  # 没有新消息时，一次最多等几秒
MOST = 200_000             # 一条最多多长，服务器收 256 KB
FAR = re.compile(r"(pi|jia|yi|[0-9]{1,32})-[0-9a-f]{4}-r\d")


def _given() -> str:
    """安装包指定的默认网关"""
    try:
        return (Path(__file__).resolve().parents[2] / "server.txt").read_text(encoding="utf8").strip()
    except OSError:
        return ""


def gateway(group: str) -> str:
    """只查本机配置，绝不把页面输入拼进 URL。"""
    try:
        groups = json.loads(os.environ["SF_GROUPS"]) if "SF_GROUPS" in os.environ else {
            "local": _given() or "http://127.0.0.1:8800"}
    except ValueError:
        raise Said(422, "课题组配置格式不对") from None
    if not isinstance(groups, dict) or not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", group) or not isinstance(groups.get(group), str):
        raise Said(404, "未知课题组，请核对 ID 或联系管理员")
    return groups[group]


def member(id):
    return isinstance(id, str) and (id in PEOPLE or re.fullmatch(r"[0-9]{1,32}", id) is not None)


class Link:
    """link = Link(log, files)；start() 以后一直在后台跑。没登录过就什么都不做"""

    def __init__(self, log, files: Files, path: Path | None = None, on_table=None):
        self.log, self.files, self._path, self.on_table = log, files, path, on_table
        self.client: Client | None = None
        self.online, self.why = False, ""
        self._tasks: list[asyncio.Task] = []
        self._fetching: dict[str, asyncio.Task] = {}
        self._new = asyncio.Event()
        self._loop: asyncio.AbstractEventLoop | None = None
        self.note = self.load(self.path)
        self.session = asyncio.Lock()

    # ---------- 记在本机的 ----------

    @property
    def path(self) -> Path:
        return self._path or lock.home().parent / "team.json"

    @staticmethod
    def load(path: Path) -> dict:
        try:
            got = json.loads(path.read_text(encoding="utf8"))
            return got if isinstance(got, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save(self, **more) -> None:
        self.note = {**self.note, **more}
        lock.write(self.path, json.dumps(self.note, ensure_ascii=False))

    @property
    def who(self) -> str:
        """在这台电脑上登录的是谁。空着就是没连服务器"""
        return self.note.get("person", {}).get("id", "") if self.note.get("refresh") else ""

    def status(self) -> dict:
        """给页面看的。不含凭证"""
        if not self.who:
            return {"on": False, "group": self.note.get("group", ""), "why": self.why}
        return {"on": True, "group": self.note.get("group", ""), "person": self.note["person"], "online": self.online, "why": self.why, "from": self.note["from"],
                "waiting": [{"id": x["id"], "act": self._in(x["data"])} for x in self.note.get("out", [])]}

    # ---------- 编号 ----------

    @property
    def _tag(self) -> str:
        return f"{self.who}-{self.note['machine']}-"

    def _out(self, x):
        """自己的 r5 换成大家认得的"""
        return self._swap(x, lambda t: re.sub(r"^(?=r\d)", self._tag, t))

    def _in(self, x):
        return self._swap(x, lambda t: t.removeprefix(self._tag))

    @staticmethod
    def _swap(x: dict, do) -> dict:
        """动作和记录里，哪几项写的是编号"""
        return {k: do(v) if k in ("run", "slot", "child") and isinstance(v, str) else [do(y) if isinstance(y, str) else y for y in v] if k == "ids" and isinstance(v, list)
                else do(v) if k == "to" and x.get("type") == "back" and isinstance(v, str) else v for k, v in x.items()}

    # ---------- 登录、退出 ----------

    async def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        if self.who and not self._tasks:
            if not self.client:
                self.client = Client(self.note["url"], self.note["refresh"], self._renewed)
            self._tasks = [asyncio.create_task(self._always(x)) for x in (self._push, self._pull, self._claim)]
            for x in self.files.all():                            # 上次没取完的接着取
                if x.get("from") and not self.files.at(x["id"]):
                    self._fetch(x["id"])

    def _renewed(self, refresh: str) -> None:
        # 在线程里叫的，回到主线程再存
        self._loop.call_soon_threadsafe(lambda: self._save(refresh=refresh) if self.client and self.client.refresh == refresh else None)

    async def login(self, group: str, person: str, password: str, invite: str | None, select_workspace, name: str | None = None) -> dict:
        if self.who:
            raise Said(409, "请先退出当前账号")
        client = Client(gateway(group), "", self._renewed)
        self._loop = asyncio.get_running_loop()
        got = await asyncio.to_thread(client.login, person, password, group, invite, name)
        who = got["person"]
        if who.get("id") != person or not member(person):
            raise Refused("服务器给的人不认识")
        await self.stop()
        # 原目录属于首次连接的组。旧版本只保存了 URL，换地址时也要隔离。
        base = self.note.get("base_group", self.note.get("group"))
        if base is None:
            base = group if self.note.get("url", client.url) == client.url else ""
        await select_workspace(group, base)
        here = self.log.events[-1].seq if self.log.events else 0
        # 过期了再登录的，接着来。不然从头取一遍，登录以前做的不往上送
        same = self.note.get("group", group) == group and self.note.get("url") == client.url and self.note.get("person", {}).get("id") == who["id"]
        fresh = {} if same else {"pulled": 0, "pushed": here, "from": here, "out": [], "machine": secrets.token_hex(2)}
        self._save(base_group=base, group=group, url=client.url, refresh=client.refresh, person=who, **fresh)
        self.client, self.online, self.why = client, True, ""
        await self.start()
        return {**self.status(), "must_change": bool(got.get("must_change"))}

    async def logout(self) -> None:
        client, who = self.client, self.who
        await self.stop()
        if client:
            with contextlib.suppress(Down, Said):
                await asyncio.to_thread(client.logout)
        self.client = None
        self._save(refresh="", person={})
        if who:
            keys.give(who, None)                                  # 张老师发的 key 一起收走，自己填的不动

    async def stop(self) -> None:
        tasks, self._tasks = [*self._tasks, *self._fetching.values()], []
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._fetching.clear()
        self.online = False

    async def _always(self, once) -> None:
        """一遍一遍做。断了隔一会儿再来；登录失效了就停下，等人再登录"""
        pause = 1
        while True:
            try:
                await once()
                self.online, self.why, pause = True, "", 1
            except Down as e:
                self.online, self.why = False, str(e)
                await asyncio.sleep(pause)
                pause = min(pause * 2, 20)
            except Said as e:
                if e.status == 401:
                    self.online, self.why = False, "登录过期了，再登录一次"
                    self._save(refresh="")
                    return
                log_.warning("同步没成：%s", e)
                await asyncio.sleep(10)
            except asyncio.CancelledError:
                raise
            except Exception:
                log_.exception("同步出错了")
                await asyncio.sleep(10)

    # ---------- 页面上的动作 ----------

    def act(self, who: str, id: str, act: dict, private: bool, to: str = "") -> None:
        """private：只留在这台电脑上。不然排队送给大家；to 写了谁，就只有那个人看得到内容"""
        if private:
            return self._note_act({"id": id, "who": who, "act": {**act, "as": who}, "own": True}, who)
        self._save(out=[*self.note.get("out", []), {"id": id, "kind": "act", "data": {**self._out(act), "as": who}, **({"to": to} if to else {})}])
        self._new.set()

    def _note_act(self, data: dict, only: str = "", when: str = "") -> None:
        run = f"act-{only or 'all'}"
        self.log.only(run, only)
        self.log.add(run, "act", when=when, **data)

    # ---------- 往上送 ----------

    async def _push(self) -> None:
        self._new.clear()
        new = self.log._new
        # 先送记录，再送动作：改的是哪一段，别人那里要先有那一段
        items, upto = await self._todo()
        if items:
            await self._send(items)
        if upto != self.note["pushed"]:
            return self._save(pushed=upto)
        if out := list(self.note.get("out", []))[:100]:
            await self._send(out)
            sent = {x["id"] for x in out}
            return self._save(out=[x for x in self.note["out"] if x["id"] not in sent])
        waits = [asyncio.create_task(x.wait()) for x in (new, self._new)]
        try:
            await asyncio.wait(waits, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for w in waits:
                w.cancel()

    async def _todo(self) -> tuple[list[dict], int]:
        """还没送的记录，和送到第几号。一次不送太多"""
        items, upto, size = [], self.note["pushed"], 0
        for e in self.log.since(upto, self.who):
            if len(items) >= 100 or size > 1_500_000:
                break
            upto = e.seq
            if e.kind in ("act", "bots", "placed", "thought") or e.data.get("from") or FAR.match(e.run):
                continue
            more = {}
            if e.to:
                # 对话是私下的，写出来的稿子是全组的。只送稿子，不送是怎么说的
                if e.kind != "para":
                    continue
                more = self._wrote(e.run)
            if e.kind == "file" and not await self._carry(e.data):
                continue
            data = self._out({**_clean({"run": e.run, "kind": e.kind, "at": e.at, "sub": e.sub}), "data": self._out({**_clean(e.data), **more})}) | {"from": self.note["machine"], "seq": e.seq}
            long = len(json.dumps(data, ensure_ascii=False).encode())
            if long > MOST:
                data["data"] = {k: (v[:4000] if isinstance(v, str) else v) for k, v in data["data"].items() if v is None or isinstance(v, (str, int, float))}
            size += min(long, MOST)
            # 编号照内容定，断网重送不会变成两条
            items.append({"id": str(uuid.uuid5(uuid.NAMESPACE_OID, f"{self._tag}{e.seq}/{e.at}")), "kind": "event", "data": data})
        return items, upto

    def _wrote(self, run: str) -> dict:
        """私下那趟活写的段落：是哪个 Bot 写的，当时的第几段是页面上哪一段"""
        starts = {e.run: e.data for e in self.log.events if e.kind == "start" and e.run in (run, run.split("/")[0])}
        bot = starts.get(run, {}).get("bot", "")
        ids = starts.get(run.split("/")[0], {}).get("ids")
        return {"bot": bot if bot in BOTS else "", **({"ids": ids} if ids else {})}      # 自己建的 Bot，别人不知道有它

    async def _send(self, items: list[dict]) -> None:
        got = await asyncio.to_thread(self.client.ask, "POST", "/relay", {"items": items})
        for x in got.get("refused", []):
            if next((i for i in items if i["id"] == x["id"] and i["kind"] == "act"), None):
                self._note_act({"id": x["id"], "who": self.who, "refused": str(x["error"])}, self.who)
            else:
                log_.warning("有一条没送上去：%s", x["error"])

    async def _carry(self, row: dict) -> bool:
        """文件先传上去，再告诉大家。返回要不要告诉"""
        if row.get("off"):
            with contextlib.suppress(Said):
                await asyncio.to_thread(self.client.ask, "DELETE", f"/files/{row['id']}")
            return True
        if row["who"] != self.who or not (at := self.files.at(row["id"])):
            return False
        try:
            await asyncio.to_thread(self.client.put, row["id"], row["name"], at)
        except Said as e:
            if e.status == 401:
                raise
            log_.warning("文件没传上去：%s", e)
            return False
        return True

    # ---------- 取下来 ----------

    async def _pull(self) -> None:
        after = self.note["pulled"]
        wait = WAIT if self.online else 0                         # 刚开或者刚断过，先问一声通没通
        got = await asyncio.to_thread(self.client.ask, "GET", f"/relay?after={after}&wait={wait}", None, WAIT + 15)
        if got["last"] < after:                                   # 服务器重装过，当成新的：从头取，以前做的不往上送
            here = self.log.events[-1].seq if self.log.events else 0
            return self._save(**{"pulled": 0, "pushed": here, "from": here})
        for x in got["items"]:
            try:
                self._take(x)
            except (KeyError, TypeError, ValueError, Refused) as e:
                log_.warning("第 %s 条看不懂，跳过：%s", x.get("seq"), type(e).__name__)
            self.note["pulled"] = x["seq"]
        if self.note["pulled"] != after:
            self._save()

    def _take(self, x: dict) -> None:
        who, d = x["who"], x["data"]
        if not member(who) or not isinstance(d, dict):
            raise ValueError("不认识")
        if x["kind"] == "act":
            return self._note_act({"id": x["id"], "who": who, "act": self._in(d)}, self.who if x.get("to") else "", x["at"])
        if who == self.who and d["from"] == self.note["machine"]:
            # 自己这台电脑做的，本来就有。只有稿子要记一笔排在哪：同时有别人在改，大家才按同一个先后算
            if d["kind"] == "para" and isinstance(d.get("seq"), int):
                self.log.add(self._in({"run": d["run"]})["run"], "placed", seq=d["seq"])
            return
        kind, data = d["kind"], {**d["data"], "from": who}
        if kind in ("act", "bots", "placed"):
            raise ValueError("不该有这种")
        if d["run"] == RUN:
            if kind != "file" or not ID.fullmatch(str(data.get("id"))):
                raise ValueError("文件编号不对")
            row = next((f for f in self.files.all() if f["id"] == data["id"]), None)
            if data.get("off"):
                if row and row["who"] == who:
                    self.log.add(RUN, "file", when=d["at"], id=data["id"], off=True, **{"from": who})
            elif not row or row["who"] == who:
                self.log.add(RUN, "file", when=d["at"], **{**data, "name": clean(str(data["name"])), "who": who})
                self._fetch(data["id"])
            return
        if d["run"] == "tables":
            if kind != "table" or not isinstance(data.get("table"), dict):
                raise ValueError("表记录不对")
            table = {**data["table"], "by": data["table"].get("by") or who, "private": False}
            if self.on_table:
                self.on_table(table)
            self.log.add("tables", "table", when=d["at"], table=table, **{"from": who})
            return
        if not re.match(rf"{who}-[0-9a-f]{{4}}-r\d", d["run"]):
            raise ValueError("活的编号不对")                        # 只能说自己的活
        if kind == "start":
            data["who"] = who
        self.log.add(self._in({"run": d["run"]})["run"], kind, d.get("sub"), when=d["at"], **self._in(data))

    def _fetch(self, id: str) -> asyncio.Task:
        """别人的文件在后台取下来。同一个只取一次"""
        if (t := self._fetching.get(id)) and not t.done():
            return t
        t = self._fetching[id] = asyncio.create_task(self._get(id))
        t.add_done_callback(lambda t: (self._fetching.pop(id, None), t.cancelled() or t.exception()))
        return t

    async def _get(self, id: str) -> None:
        row = next((x for x in self.files.all() if x["id"] == id), None)
        if not row or self.files.at(id) or not self.client:
            return
        tmp = self.files.new()
        try:
            await asyncio.to_thread(self.client.get, id, tmp)
            (self.files.path / id).mkdir(exist_ok=True, mode=0o700)
            os.replace(tmp, self.files.path / id / clean(row["name"]))
        finally:
            tmp.unlink(missing_ok=True)

    async def need(self, id: str) -> Path | None:
        """要用这个文件：本机没有就现在去取"""
        if not (at := self.files.at(id)) and ID.fullmatch(id) and self.who:
            with contextlib.suppress(Down, Said, OSError):
                await self._fetch(id)
            at = self.files.at(id)
        return at

    async def ask(self, method: str, path: str, data: dict | None = None) -> dict:
        return await asyncio.to_thread(self.client.ask, method, path, data)

    # ---------- key ----------

    async def _claim(self) -> None:
        """张老师发给我的 key。换了、收走了，十几秒内跟上"""
        who = self.who
        try:
            got = await asyncio.to_thread(self.client.ask, "POST", "/keys/claim", {})
            keys.give(who, got["key"])
        except Said as e:
            if e.status != 404:
                raise
            keys.give(who, None)
        await asyncio.sleep(15)
