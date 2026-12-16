"""本机服务，给前端用：python -m backend.agents.page

要真跑，前面加 SF_AGENT=codex；不加就只放录制。
这是临时的。PR #11 的后端接上以后，把这些接口搬进 server.py，然后删掉这个文件。
现在分不清谁是谁，只看 ?as=，所以只能自己在本机用。那边有登录以后，“谁”从登录里取，?as= 整个去掉。
读表、查文献这些工具，要等那边的数据接上才有。
"""
import json
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Route

from ..tools import Refused, Tools
from ..tools.catalog import BOTS, OWNER, PEOPLE
from . import keys, lock
from .crew import Failed, Order
from .desk import Desk
from .events import Log

PORT = 8766
LOCAL = {"127.0.0.1", "localhost"}


class _No(Exception):
    def __init__(self, status: int, why: str):
        self.status, self.why = status, why


def _no(_: Request, e: _No) -> Response:
    return JSONResponse({"error": e.why}, e.status)


def _local(r: Request) -> None:
    """每个接口都先过这里：只认这台电脑、同一个来源。别的网站打开着，也不能借浏览器来用"""
    origin = r.headers.get("origin")
    if r.url.hostname not in LOCAL or (origin and urlsplit(origin).hostname not in LOCAL) or r.headers.get("sec-fetch-site") == "cross-site":
        raise _No(403, "只能在这台电脑上用")
    if r.method not in ("GET", "HEAD") and r.headers.get("content-type", "").split(";")[0] != "application/json":
        raise _No(415, "要用 JSON")


def _who(r: Request) -> str:
    _local(r)
    who = r.query_params.getlist("as")
    if len(who) != 1 or who[0] not in PEOPLE:
        raise _No(403, "不认识你是谁")
    return who[0]


async def _body(r: Request, **want: type) -> dict:
    """want：必须有的几项，各是什么类型"""
    try:
        got = json.loads(await r.body())
        bad = [k for k, t in want.items() if not isinstance(got[k], t) or isinstance(got[k], bool) != (t is bool)]
    except (ValueError, KeyError, TypeError):
        raise _No(400, f"要有 {'、'.join(want)}") from None
    if bad:
        raise _No(400, f"{'、'.join(bad)} 不对")
    return got


# ---------- 派活、聊天、打断 ----------

async def _said(r: Request) -> dict:
    b = await _body(r, bot=str, text=str)
    if b["bot"] not in BOTS or not b["text"].strip():
        raise _No(400, "要写给哪个 Bot、说什么")
    return b


async def hello(r: Request) -> Response:
    _local(r)
    return JSONResponse({"agent": "codex" if await r.app.state.desk.ready() else "replay"})


async def say(r: Request) -> Response:
    """公共入口：派一趟活，过程大家都看得到。memory 只能放大家都能看的"""
    who, b = _who(r), await _said(r)
    desk: Desk = r.app.state.desk
    o = Order(desk.log.new_run(), b["bot"], who, who, b["text"], " ".join(b["text"].split())[:60], str(b.get("memory") or ""))
    return JSONResponse({"run": o.run, "ahead": desk.start(o)})


async def chat(r: Request) -> Response:
    """私下说一句，只有本人看得到。连不上时 text 是空的"""
    who, b = _who(r), await _said(r)
    return JSONResponse({"text": await r.app.state.desk.chat(b["bot"], who, b["text"])})


async def steer(r: Request) -> Response:
    """打断、接着做、插话。这个 Bot 的主人和派活的人能用；交给了别的 Bot 的那一件，那个 Bot 的主人也能用。n 是 0 就是整趟"""
    who, b = _who(r), await _body(r, run=str, n=int, how=str)
    desk: Desk = r.app.state.desk
    seen = desk.log.of(b["run"], who)
    start = next((e.data for e in seen if e.kind == "start"), None)
    if not start:
        raise _No(404, "没有这趟活")
    bots = {start["bot"], *(e.data.get("bot") for e in seen if e.kind == "spawn" and e.sub == b["n"])}
    if who not in (start["who"], start["by"], *(OWNER.get(bot) for bot in bots)):
        raise _No(403, "只有这个 Bot 的主人和派活的人能改")
    warn = ""
    try:
        if b["how"] == "say":
            warn = await desk.say(b["run"], b["n"], who, (await _body(r, words=str))["words"])
        elif b["how"] in ("stop", "go"):
            await getattr(desk, b["how"])(b["run"], b["n"], who)
        else:
            raise _No(400, "how 只能是 stop、go、say")
    except Failed as e:
        raise _No(409, str(e)) from None
    return JSONResponse({"warn": warn})


async def events(r: Request) -> Response:
    """一条一条推，只推这个人能看的。断线重连时，浏览器会带上最后收到的序号，从那里补齐"""
    who = _who(r)
    after = r.headers.get("last-event-id") or r.query_params.get("after") or "0"
    if not after.isdecimal():
        raise _No(400, "after 要写数字")

    async def pour():
        yield ": 连上了\n\n"
        async for e in r.app.state.desk.log.follow(int(after), who, quiet=15):
            yield f"id: {e.seq}\ndata: {json.dumps(asdict(e), ensure_ascii=False)}\n\n" if e else ": 还在\n\n"
    return StreamingResponse(pour(), media_type="text/event-stream", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


# ---------- 工具箱 ----------

async def library(r: Request) -> Response:
    return JSONResponse(r.app.state.desk.toolbox.library(_who(r)))


async def switch(r: Request) -> Response:
    """开关一个技能、MCP 或插件。only 照名单里的原样带回来：空的是全组的，不空就是自己的"""
    who, b = _who(r), await _body(r, what=str, name=str, on=bool)
    box = r.app.state.desk.toolbox
    if b["what"] not in ("skill", "mcp", "plugin"):
        raise _No(400, "what 只能是 skill、mcp、plugin")
    try:
        box.switch(who, b["what"], b["name"], b["on"], str(b.get("only") or ""))
    except Refused as e:
        raise _No(404, str(e)) from None
    return JSONResponse(box.library(who))


async def allow(r: Request) -> Response:
    """点那张条子。yes 是 false 就撤掉"""
    who, b = _who(r), await _body(r, id=str, yes=bool)
    box = r.app.state.desk.toolbox
    try:
        await box.allow(who, b["id"], b["yes"])
    except Refused as e:
        raise _No(409, str(e)) from None
    return JSONResponse(box.library(who))


# ---------- 填 key ----------

async def key(r: Request) -> Response:
    if _who(r) != "pi":
        raise _No(403, "只有张老师能管 key")
    if r.method == "GET":
        return JSONResponse(keys.status())
    if r.method == "DELETE":
        return JSONResponse(keys.drop())
    try:
        return JSONResponse(await keys.save((await _body(r, key=str))["key"]))
    except keys.BadKey as e:
        raise _No(422, str(e)) from None


def _desk() -> Desk:
    log = Log(lock.home().parent / "events.jsonl")
    log.close_open_runs()
    return Desk(Tools(log), log, Path(__file__).resolve().parents[1] / "recordings")


@asynccontextmanager
async def _life(app: Starlette):
    async with _desk() as app.state.desk:
        yield


app = Starlette(lifespan=_life, exception_handlers={_No: _no}, routes=[
    Route("/api/hello", hello), Route("/api/events", events), Route("/api/library", library), Route("/api/key", key, methods=["GET", "PUT", "DELETE"]),
    *(Route(f"/api/{path}", do, methods=["POST"]) for path, do in (
        ("say", say), ("chat", chat), ("steer", steer), ("library/switch", switch), ("library/allow", allow)))])


class _Server(uvicorn.Server):
    def handle_exit(self, *sign) -> None:
        if desk := getattr(app.state, "desk", None):
            desk.log.close()                 # 还开着的推送先结束，不然会报一长串错
        super().handle_exit(*sign)


if __name__ == "__main__":
    print(f"本机服务开了：http://127.0.0.1:{PORT}。关掉按 Ctrl+C")
    _Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning", access_log=False, timeout_graceful_shutdown=3)).run()
