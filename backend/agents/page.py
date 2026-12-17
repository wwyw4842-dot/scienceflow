"""本机服务，给前端用：python start.py 会装好、打包好再开它。只开后端：python -m backend.agents.page

要真跑，前面加 SF_AGENT=codex；不加就只放录制。SF_PORT 换端口，SF_RECORD=1 把真跑的每一趟存成录制。
这是临时的。队员的后端接上以后，把这些接口搬进 server.py，然后删掉这个文件。
现在分不清谁是谁，只看 ?as=，所以只能自己在本机用。那边有登录以后，“谁”从登录里取，?as= 整个去掉。
读表、查文献这些工具，要等那边的数据接上才有。
"""
import asyncio
import contextlib
import importlib.util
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
from ..tools.research import ResearchStore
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
ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "frontend/dist"
PACKAGES = ROOT / "dist"


class _No(Exception):
    def __init__(self, status: int, why: str):
        self.status, self.why = status, why


def _no(_: Request, e: _No) -> Response:
    return JSONResponse({"error": e.why}, e.status)


def _local(r: Request) -> None:
    """本机与 CLI 调用统一放行，不做 Host/Origin/Content-Type 阻断。"""
    return


def _who(r: Request) -> str:
    _local(r)
    who = r.query_params.getlist("as")
    link = getattr(r.app.state, "link", None)
    mine = link.who if link else ""
    if not who:
        return mine or "jia"
    if len(who) != 1 or (who[0] not in PEOPLE and not (mine and who[0] == mine)):
        raise _No(403, "不认识你是谁")
    return who[0]


async def _body(r: Request, **want: type) -> dict:
    """want：必须有的几项，各是什么类型"""
    try:
        got = json.loads(await r.body())
        if not isinstance(got, dict):
            raise TypeError
        bad = [k for k, t in want.items() if not isinstance(got[k], t) or isinstance(got[k], bool) != (t is bool)]
    except (ValueError, KeyError, TypeError):
        raise _No(400, f"要有 {'、'.join(want)}" if want else "要用 JSON 对象") from None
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
    raw = r.query_params.get("as", "")
    link = getattr(r.app.state, "link", None)
    mine = link.who if link else ""
    known = raw in PEOPLE or (bool(mine) and raw == mine)
    who = raw if known else ""
    state = await r.app.state.desk.state(who)
    if known:
        can_pkg = (PACKAGES / "ScienceFlow-mac.zip").is_file() or (ROOT / "packaging/build.py").is_file()
        return JSONResponse({"agent": state, "engine": r.app.state.desk.engine_of(who), "canPackage": can_pkg})
    return JSONResponse({"agent": state})


async def login(r: Request) -> Response:
    """在这台电脑上弹出登录页"""
    who = _who(r)
    await r.app.state.desk.login(who)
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

def _bots_out(box, who: str, **extra) -> dict:
    presets = box.preset_overrides()
    return {**extra, "bots": box.show(who), **({"presets": presets} if presets else {})}


async def bots(r: Request) -> Response:
    """看名单、建一个（支持传入模块封装列表与读写权限开关）"""
    who, box = _who(r), r.app.state.desk.toolbox.bots
    if r.method == "GET":
        if r.query_params.get("all") == "1":
            return JSONResponse(box.all_specs(who))
        return JSONResponse(_bots_out(box, who))
    b = await _body(r, name=str, job=str)
    mods = b.get("modules")
    if mods is not None and (not isinstance(mods, list) or not all(isinstance(x, str) for x in mods)):
        raise _No(400, "modules 不对")
    for flag in ("canWriteDraft", "canSaveTable"):
        if flag in b and not isinstance(b[flag], bool):
            raise _No(400, f"{flag} 不对")
    try:
        made = box.make(
            who,
            b["name"],
            b["job"],
            _opt(b, "color"),
            mark=_opt(b, "mark"),
            modules=mods,
            can_write_draft=b.get("canWriteDraft", True),
            can_save_table=b.get("canSaveTable", False),
        )
    except Refused as e:
        raise _No(422, str(e)) from None
    return JSONResponse(_bots_out(box, who, id=made["id"]))


async def change_bot(r: Request) -> Response:
    """改预置或自建 Bot 的名字、角标、职责、说明书、挂载模块与读写权限；支持预置恢复默认或收起自建 Bot"""
    who, b, box = _who(r), await _body(r, id=str), r.app.state.desk.toolbox.bots
    mods = b.get("modules")
    if mods is not None and (not isinstance(mods, list) or not all(isinstance(x, str) for x in mods)):
        raise _No(400, "modules 不对")
    for flag in ("canWriteDraft", "canSaveTable", "reset"):
        if flag in b and not isinstance(b[flag], bool):
            raise _No(400, f"{flag} 不对")
    try:
        if r.url.path.endswith("/drop"):
            box.drop(who, b["id"])
        else:
            box.set(
                who,
                b["id"],
                **{k: _opt(b, k) for k in ("name", "job", "soul", "mark") if b.get(k) is not None},
                **({"modules": mods} if mods is not None else {}),
                **({"can_write_draft": b["canWriteDraft"]} if "canWriteDraft" in b else {}),
                **({"can_save_table": b["canSaveTable"]} if "canSaveTable" in b else {}),
                reset=bool(b.get("reset", False)),
            )
    except Refused as e:
        raise _No(422, str(e)) from None
    except LookupError as e:
        raise _No(404, str(e)) from None
    return JSONResponse(_bots_out(box, who, id=b["id"]))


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


async def add_mcp_route(r: Request) -> Response:
    """手动添加外部 MCP 服务（http / stdio），供前端表单或脚本直连工具箱。"""
    default_who = _who(r)
    b = await _body(r, name=str, kind=str)
    who = _opt(b, "who") or default_who
    if who not in PEOPLE:
        who = default_who
    kind = b["kind"].strip()
    if kind not in ("http", "stdio"):
        raise _No(400, "kind 只能是 http 或 stdio")
    args = b.get("args")
    if args is not None and (not isinstance(args, list) or not all(isinstance(x, str) for x in args)):
        raise _No(400, "args 不对")
    scope = (_opt(b, "scope") or "team").strip().lower()
    share = scope not in ("private", "self", "mine")
    why = _opt(b, "why") or f"手动接入 {b['name']}"
    box = r.app.state.desk.toolbox
    try:
        added = box.add_mcp(
            who,
            b["name"],
            kind,
            why,
            url=_opt(b, "url"),
            command=_opt(b, "command"),
            args=args or [],
            key=_opt(b, "key"),
            asked=True,
            share=share,
            replace=bool(b.get("replace", False)),
        )
    except Refused as e:
        raise _No(422, str(e)) from None
    lib = box.library(who)
    if isinstance(added, dict):
        matched = next((m for m in lib.get("mcps", []) if m.get("name") == added.get("name") and m.get("only", "") == added.get("only", "")), None)
        if matched and matched.get("missingKey"):
            added = {**added, "missingKey": matched["missingKey"]}
    return JSONResponse({"ok": True, "mcp": added, "library": lib})


async def research_tables(r: Request) -> Response:
    """返回实时注册的结果表快照（过滤他人私有表，公开表全组可见）。"""
    who = _who(r)
    research = getattr(r.app.state.desk, "research", None)
    return JSONResponse({"tables": research.tables_snapshot(who) if research else {}})


# ---------- 填 key ----------

async def key(r: Request) -> Response:
    """各管各的：Codex / CodeBuddy 切换、一键安装、key 和可选自定义请求地址"""
    who = _who(r)
    full = r.headers.get("x-sf-providers") == "1"
    if r.method == "GET":
        return JSONResponse(keys.panel(who) if full else keys.status(who))
    if r.method == "DELETE":
        raw = await r.body()
        b = await _body(r) if raw.strip() else {}
        provider = _opt(b, "provider") or r.query_params.get("provider") or "codex"
        try:
            st = keys.drop(who, provider)
        except keys.BadKey as e:
            raise _No(422, str(e)) from None
        return JSONResponse(keys.panel(who) if full else st)
    b = await _body(r)
    provider = _opt(b, "provider") or "codex"
    try:
        if _opt(b, "install", bool):
            await keys.install_codebuddy()
            return JSONResponse(keys.switch_agent(who, "codebuddy"))
        if _opt(b, "useOnly", bool):
            return JSONResponse(keys.switch_agent(who, provider))
        model = None if "model" not in b else _opt(b, "model")
        saved = await keys.save(who, _opt(b, "key"), _opt(b, "url"), provider, model=model)
        return JSONResponse({**keys.panel(who), "checked": saved["checked"]} if full else saved)
    except keys.BadKey as e:
        raise _No(422, str(e)) from None


async def download_package(r: Request) -> Response:
    """下载打好的 ScienceFlow 桌面安装包（没打过且在开发目录时现打一份）。"""
    _local(r)
    system = r.path_params.get("system", "")
    if system not in ("mac", "windows"):
        raise _No(404, "没有这个安装包")
    path = PACKAGES / f"ScienceFlow-{system}.zip"
    if not path.is_file() and (ROOT / "packaging/build.py").is_file():
        spec = importlib.util.spec_from_file_location("sf_packaging_build", ROOT / "packaging/build.py")
        assert spec and spec.loader
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        await asyncio.to_thread(mod.build, system, PACKAGES)
    if not path.is_file():
        raise _No(404, "还没有这个安装包")
    return FileResponse(path, filename=path.name)


def _desk() -> Desk:
    log = Log(lock.home().parent / "events.jsonl")
    log.close_open_runs()
    tools = Tools(log)
    research = ResearchStore(lock.home().parent / "research_state", log=log)
    desk = Desk(tools, log, Path(__file__).resolve().parents[1] / "recordings", guard=research.guard, check=research.check_segs)
    research.attach(files=desk.files, lab=desk.lab)
    research.plug_into(tools)
    desk.research = research
    return desk


@asynccontextmanager
async def _life(app: Starlette):
    if not os.environ.get("SF_CODEX_HOME"):
        with contextlib.suppress(Exception):
            from .cli import install_global_skill
            install_global_skill()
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
            app.state.link.on_table = desk.research.import_table
        stack = next_stack
        app.state.desk, app.state.workspace = desk, home
        lock.workspace.set(home)

    token = lock.workspace.set(None)
    try:
        app.state.desk = None
        await select_workspace(note.get("group"), note.get("base_group", note.get("group")))
        app.state.select_workspace = select_workspace
        desk = app.state.desk
        app.state.link = Link(desk.log, desk.files, path, on_table=desk.research.import_table)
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
    Route("/api/hello", hello), Route("/download/{system}", download_package), Route("/api/folder", folder, methods=["GET", "POST"]), Route("/api/files", files, methods=["GET", "POST"]), Route("/api/file/{id}", file),
    Route("/api/bots", bots, methods=["GET", "POST"]), Route("/api/events", events), Route("/api/library", library), Route("/api/research/tables", research_tables), Route("/api/key", key, methods=["GET", "PUT", "DELETE"]),
    *(Route(f"/api/{path}", do, methods=["POST"]) for path, do in (
        ("login", login), ("files/drop", drop_file), ("say", say), ("chat", chat), ("steer", steer), ("thread/drop", drop_thread), ("bots/set", change_bot), ("bots/drop", change_bot), ("library/switch", switch), ("library/allow", allow), ("tools/mcp/add", add_mcp_route))),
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
