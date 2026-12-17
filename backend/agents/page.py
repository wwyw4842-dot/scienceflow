"""本机服务，给前端用：python start.py 会装好、打包好再开它。只开后端：python -m backend.agents.page

要真跑，前面加 SF_AGENT=codex；不加就只放录制。SF_PORT 换端口，SF_RECORD=1 把真跑的每一趟存成录制。
这是临时的。队员的后端接上以后，把这些接口搬进 server.py，然后删掉这个文件。
现在分不清谁是谁，只看 ?as=，所以只能自己在本机用。那边有登录以后，“谁”从登录里取，?as= 整个去掉。
读表、查文献这些工具，要等那边的数据接上才有。
"""
import asyncio
import json
import os
import re
import shutil
import sys
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from ..tools import Refused, Tools
from ..tools.catalog import BOTS, OWNER, PEOPLE
from ..tools.paper import Draft
from ..team import Link
from ..team import web as team
from . import keys, lock
from .crew import Failed
from .desk import Desk
from .chats import place
from .events import Log
from .files import MOST

PORT = int(os.environ.get("SF_PORT") or 8766)
THREAD = re.compile(r"[A-Za-z0-9-]{0,40}")
LOCAL = {"127.0.0.1", "localhost"}
WEB = Path(__file__).resolve().parents[2] / "frontend/dist"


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
    # 这两种，别的网站不先问一声就发不过来
    if r.method not in ("GET", "HEAD") and r.headers.get("content-type", "").split(";")[0] not in ("application/json", "application/octet-stream"):
        raise _No(415, "要用 JSON")


def _who(r: Request) -> str:
    _local(r)
    who = r.query_params.getlist("as")
    link = getattr(r.app.state, "link", None)
    mine = link.who if link else ""
    if len(who) != 1 or (who[0] not in PEOPLE and not (mine and who[0] == mine)):
        raise _No(403, "不认识你是谁")
    if mine and who[0] != mine:
        raise _No(403, f"这台电脑上登录的是{PEOPLE.get(mine, mine)}")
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


def _opt(b: dict, name: str, type_: type = str):
    """可以不带的几项，带了类型要对"""
    got = b.get(name)
    if got is not None and not isinstance(got, type_):
        raise _No(400, f"{name} 不对")
    return type_() if got is None else got


# ---------- 说话、打断 ----------

async def hello(r: Request) -> Response:
    _local(r)
    who = r.query_params.get("as", "")
    return JSONResponse({"agent": await r.app.state.desk.state(who if who in PEOPLE or who == r.app.state.link.who else "")})


async def login(r: Request) -> Response:
    """在这台电脑上弹出登录页"""
    _who(r)
    await r.app.state.desk.login()
    return JSONResponse({})


def _talk(r: Request, who: str, b: dict) -> tuple[str, str]:
    """哪个 Bot、哪个对话。别人建的和没有的，说法一样，不让人试出来"""
    if b["bot"] not in BOTS and b["bot"] not in r.app.state.desk.toolbox.bots.known(who):
        raise _No(404, "没有这个 Bot")
    if not THREAD.fullmatch(thread := _opt(b, "thread")):
        raise _No(400, "thread 只能用字母、数字和连字符，最长 40")
    return b["bot"], thread


async def _tell(r: Request, private: bool) -> Response:
    who, b = _who(r), await _body(r, bot=str, text=str)
    bot, thread = _talk(r, who, b)
    if not b["text"].strip():
        raise _No(400, "还没写要说什么")
    try:
        draft = Draft.of(_opt(b, "draft", list), _opt(b, "part"))
    except ValueError as e:
        raise _No(400, str(e)) from None
    out = await r.app.state.desk.tell(bot, who, b["text"], private, thread, draft, _opt(b, "memory"))
    return JSONResponse({**out, **({"warn": draft.cut} if draft.cut else {})})


async def say(r: Request) -> Response:
    """过程大家都看得到。memory 只能放大家都能看的"""
    return await _tell(r, private=False)


async def chat(r: Request) -> Response:
    """只有本人看得到"""
    return await _tell(r, private=True)


async def drop_thread(r: Request) -> Response:
    """删对话：会话删掉，过程记录还在"""
    who, b = _who(r), await _body(r, bot=str, thread=str)
    bot, thread = _talk(r, who, b)
    try:
        await r.app.state.desk.forget(bot, who, thread)
    except Failed as e:
        raise _No(409, str(e)) from None
    return JSONResponse({})


# ---------- 自己建的 Bot ----------

async def bots(r: Request) -> Response:
    """看名单、建一个"""
    who, box = _who(r), r.app.state.desk.toolbox.bots
    if r.method == "GET":
        return JSONResponse({"bots": box.show(who)})
    b = await _body(r, name=str, job=str)
    try:
        id = box.make(who, b["name"], b["job"], _opt(b, "color"))["id"]
    except Refused as e:
        raise _No(422, str(e)) from None
    return JSONResponse({"id": id, "bots": box.show(who)})


async def change_bot(r: Request) -> Response:
    """改名字、改那句话、改说明书；或者收起来"""
    who, b, box = _who(r), await _body(r, id=str), r.app.state.desk.toolbox.bots
    try:
        if r.url.path.endswith("/drop"):
            box.drop(who, b["id"])
        else:
            box.set(who, b["id"], **{k: _opt(b, k) for k in ("name", "job", "soul") if b.get(k) is not None})
    except Refused as e:
        raise _No(422, str(e)) from None
    except LookupError as e:
        raise _No(404, str(e)) from None
    return JSONResponse({"id": b["id"], "bots": box.show(who)})


async def steer(r: Request) -> Response:
    """打断、接着做、插话。这个 Bot 的主人和派活的人能用；交给了别的 Bot 的那一件，那个 Bot 的主人也能用。n 是 0 就是整趟"""
    who, b = _who(r), await _body(r, run=str, n=int, how=str)
    desk: Desk = r.app.state.desk
    seen = desk.log.of(b["run"], who)
    if not re.match(r"r\d", b["run"]):
        raise _No(409, "这趟活在别人的电脑上，这里停不了，也插不上话")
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


# ---------- 在哪个文件夹里干活 ----------

async def folder(r: Request) -> Response:
    """这个对话选了哪几个文件夹。how：ask 弹出系统的选择窗口，加一个；drop 去掉一个。paths：直接写路径"""
    who, lab = _who(r), r.app.state.desk.lab
    b = {k: r.query_params.get(k, "") for k in ("bot", "thread")} if r.method == "GET" else await _body(r, bot=str)
    bot, thread = _talk(r, who, b)
    where = place(bot, thread)
    now = lab.folders(who, where)
    if r.method == "POST":
        paths = [str(x) for x in now]
        if b.get("how") == "ask":
            if not (got := await _choose()):
                return JSONResponse({"folders": paths})
            paths = [got, *paths] if not paths else [*paths, got]
        elif b.get("how") == "drop":
            paths = [x for x in paths if x != _opt(b, "path")]
        else:
            paths = [str(x) for x in _opt(b, "paths", list)]
        try:
            now = lab.pick(who, where, paths)
        except Refused as e:
            raise _No(422, str(e)) from None
    return JSONResponse({"folders": [str(x) for x in now]})


async def _choose() -> str:
    """弹出系统自己的“选文件夹”窗口。没选就是空"""
    if sys.platform == "darwin":
        cmd = ["osascript", "-e", 'tell application "System Events" to activate', "-e", 'tell application "System Events" to POSIX path of (choose folder with prompt "Bot 在哪个文件夹里干活？")']
    elif sys.platform == "win32":
        cmd = ["powershell", "-NoProfile", "-STA", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog() -eq 'OK'){$d.SelectedPath}"]
    elif shutil.which("zenity"):
        cmd = ["zenity", "--file-selection", "--directory"]
    else:
        raise _No(422, "这台电脑弹不出选择窗口，把文件夹的路径贴进来")
    p = await asyncio.create_subprocess_exec(*cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    out, _ = await p.communicate()
    return out.decode(errors="replace").strip()


# ---------- 全组的资料 ----------

async def files(r: Request) -> Response:
    """看名单、传一个。传的时候，名字写在地址里，内容直接放在后面"""
    who, box = _who(r), r.app.state.desk.files
    if r.method == "GET":
        return JSONResponse({"files": box.all()})
    tmp, size = box.new(), 0
    try:
        with tmp.open("wb") as f:
            async for chunk in r.stream():
                size += len(chunk)
                if size > MOST:
                    raise _No(413, f"太大了，最多 {MOST // 1024 // 1024} MB")
                f.write(chunk)
        return JSONResponse(box.keep(tmp, r.query_params.get("name", ""), who))
    except Refused as e:
        raise _No(422, str(e)) from None
    finally:
        tmp.unlink(missing_ok=True)


async def drop_file(r: Request) -> Response:
    who, b = _who(r), await _body(r, id=str)
    try:
        r.app.state.desk.files.drop(who, b["id"])
    except Refused as e:
        raise _No(403, str(e)) from None
    return JSONResponse({})


async def file(r: Request) -> Response:
    """一份资料的内容。大家都能看。里面要是有网页脚本，不让它跑"""
    _local(r)
    id, link = r.path_params["id"], getattr(r.app.state, "link", None)
    if not (at := await link.need(id) if link else r.app.state.desk.files.at(id)):
        raise _No(404, "没有这个文件")
    return FileResponse(at, filename=at.name, headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox", "Cache-Control": "private, max-age=31536000, immutable"})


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
    """各管各的"""
    who = _who(r)
    if r.method == "GET":
        return JSONResponse(keys.status(who))
    if r.method == "DELETE":
        return JSONResponse(keys.drop(who))
    try:
        return JSONResponse(await keys.save(who, (await _body(r, key=str))["key"]))
    except keys.BadKey as e:
        raise _No(422, str(e)) from None


def _desk() -> Desk:
    log = Log(lock.home().parent / "events.jsonl")
    log.close_open_runs()
    return Desk(Tools(log), log, Path(__file__).resolve().parents[1] / "recordings")


@asynccontextmanager
async def _life(app: Starlette):
    path = lock.home().parent / "team.json"
    note = Link.load(path)
    stack = AsyncExitStack()

    async def select_workspace(group, base):
        nonlocal stack
        # 用十六进制区分大小写并避免 Windows 保留文件名。只有登录状态跨组共享。
        home = None if group == base else path.parent / "groups" / group.encode().hex() / "codex"
        if getattr(app.state, "workspace", None) == home and getattr(app.state, "desk", None):
            return
        previous = lock.workspace.set(home)
        try:
            next_stack = AsyncExitStack()
            desk = await next_stack.enter_async_context(_desk())
        finally:
            lock.workspace.reset(previous)
        if old := getattr(app.state, "desk", None):
            old.log.close()
            await stack.aclose()
            app.state.link.log, app.state.link.files = desk.log, desk.files
        stack = next_stack
        app.state.desk, app.state.workspace = desk, home
        lock.workspace.set(home)

    token = lock.workspace.set(None)
    try:
        app.state.desk = None
        await select_workspace(note.get("group"), note.get("base_group", note.get("group")))
        app.state.select_workspace = select_workspace
        desk = app.state.desk
        app.state.link = Link(desk.log, desk.files, path)
        await app.state.link.start()
        try:
            yield
        finally:
            await app.state.link.stop()
    finally:
        lock.workspace.set(getattr(app.state, "workspace", None))
        await stack.aclose()
        lock.workspace.reset(token)


app = Starlette(lifespan=_life, exception_handlers={_No: _no}, routes=[
    Route("/api/hello", hello), Route("/api/folder", folder, methods=["GET", "POST"]), Route("/api/files", files, methods=["GET", "POST"]), Route("/api/file/{id}", file),
    Route("/api/bots", bots, methods=["GET", "POST"]), Route("/api/events", events), Route("/api/library", library), Route("/api/key", key, methods=["GET", "PUT", "DELETE"]),
    *(Route(f"/api/{path}", do, methods=["POST"]) for path, do in (
        ("login", login), ("files/drop", drop_file), ("say", say), ("chat", chat), ("steer", steer), ("thread/drop", drop_thread), ("bots/set", change_bot), ("bots/drop", change_bot), ("library/switch", switch), ("library/allow", allow))),
    *team.routes(_local, _who, _body, _opt, _No),
    # 打包好的页面。没打包过，就只有上面这些接口
    *([Mount("/", StaticFiles(directory=WEB, html=True))] if WEB.is_dir() else [])])


class _Workspace:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        token = lock.workspace.set(getattr(scope["app"].state, "workspace", None))
        try:
            await self.app(scope, receive, send)
        finally:
            lock.workspace.reset(token)


app.add_middleware(_Workspace)


class _Server(uvicorn.Server):
    def handle_exit(self, *sign) -> None:
        if desk := getattr(app.state, "desk", None):
            desk.log.close()                 # 还开着的推送先结束，不然会报一长串错
        super().handle_exit(*sign)


if __name__ == "__main__":
    print(f"本机服务开了：http://127.0.0.1:{PORT} 。关掉按 Ctrl+C")
    _Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning", access_log=False, timeout_graceful_shutdown=3)).run()
