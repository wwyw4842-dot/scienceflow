"""只追加。写完再叫醒正在等的人。"""
import asyncio
import json
import sqlite3
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from uuid import UUID

from starlette.applications import Starlette
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from ..common import config
from ..common.identity import Identity
from ..common.web import HANDLERS, No, body, health

who = Identity()
LIMIT = 256 * 1024


def start():
    db = config.data("relay") / "relay.db"
    db.touch(mode=0o600, exist_ok=True)
    with closing(sqlite3.connect(db)) as c:
        c.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS items(seq INTEGER PRIMARY KEY, id TEXT UNIQUE, who TEXT,
                                             kind TEXT, data TEXT, at TEXT, "to" TEXT);
        """)
    return db


@asynccontextmanager
async def lifespan(app):
    app.state.db = await asyncio.to_thread(start)
    app.state.changed = asyncio.Event()
    yield


def check(item, actor):
    kind = item.get("kind")
    if kind not in ("act", "event") or "data" not in item:
        return "要有 kind 和 data"
    if (to := item.get("to")) is not None and (kind != "act" or to not in config.PEOPLE):
        return "没有这个人"
    try:
        if len(json.dumps(item, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()) > LIMIT:
            return "一条消息不能超过 256 KB"
    except ValueError:
        return "消息内容不对"
    if kind == "act":
        data = item["data"]
        if not isinstance(data, dict) or data.get("as") != actor.id:
            return "只能用自己的身份"
        action = data.get("type")
        if action in ("changeAnchor", "decideAnchor", "restoreAnchors") and "anchor.change" not in actor.can:
            return "只有张老师能做这件事"
        if action == "signoff" and "final.sign" not in actor.can:
            return "只有张老师能做这件事"


def append(db, actor, items):
    accepted, refused = [], []
    with closing(sqlite3.connect(db)) as c, c:
        # 整批排在一起。重发和拒绝都不插入，行号自然连续。
        c.execute("BEGIN IMMEDIATE")
        for item in items:
            id = item.get("id") if isinstance(item, dict) else None
            try:
                uid = str(UUID(id)) if isinstance(id, str) else None
            except ValueError:
                uid = None
            if not uid:
                refused.append(dict(id=id, error="编号要用 UUID"))
                continue
            old = c.execute("SELECT seq FROM items WHERE id=?", (uid,)).fetchone()
            if old:
                seq = old[0]
            elif error := check(item, actor):
                refused.append(dict(id=id, error=error))
                continue
            else:
                seq = c.execute("INSERT INTO items(id,who,kind,data,at,\"to\") VALUES(?,?,?,?,?,?)",
                                (uid, actor.id, item["kind"], json.dumps(item["data"], ensure_ascii=False),
                                 datetime.now(timezone.utc).isoformat(), item.get("to"))).lastrowid
            accepted.append(dict(id=id, seq=seq))
    return dict(items=accepted, refused=refused)


async def post(r):
    actor = await who(r)
    items = (await body(r, 201 * LIMIT, items=list))["items"]
    if len(items) > 200:
        raise No(413, "一次最多发 200 条")
    state = r.app.state
    result = await asyncio.to_thread(append, state.db, actor, items)
    if result["items"]:
        state.changed.set()
        state.changed = asyncio.Event()
    return JSONResponse(result)


def show(x, me):
    """只给某个人的，第三个人只知道这里占了一个号"""
    to = x.pop("to")
    data = json.loads(x["data"])
    if not to:
        return x | {"data": data}
    if me in (x["who"], to):
        return x | {"data": data, "to": to}
    return x | {"data": {"type": "hidden", "as": x["who"]}}


def read(db, after, me):
    with closing(sqlite3.connect(db)) as c:
        c.row_factory = sqlite3.Row
        c.execute("BEGIN")
        last = c.execute("SELECT coalesce(max(seq),0) FROM items").fetchone()[0]
        rows = c.execute("SELECT * FROM items WHERE seq>? ORDER BY seq LIMIT 500", (after,))
        return dict(items=[show(dict(x), me) for x in rows], last=last)


async def disconnected(r):
    while (await r.receive())["type"] != "http.disconnect":
        continue


async def get(r):
    me = (await who(r)).id
    try:
        after = int(r.query_params.get("after", "0"))
        wait = float(r.query_params.get("wait", "0"))
        if not 0 <= after < 2**63 or not wait >= 0:
            raise ValueError
    except ValueError:
        raise No(422, "after 和 wait 要用非负数") from None
    loop = asyncio.get_running_loop()
    until = loop.time() + min(wait, 30)
    state = r.app.state
    while True:
        # 先记下通知再查库，查的时候来了消息也不会漏掉。
        changed = state.changed
        result = await asyncio.to_thread(read, state.db, after, me)
        left = until - loop.time()
        if result["items"] or left <= 0 or after > result["last"]:      # 号比这里最大的还大：这里重装过，马上告诉他
            return JSONResponse(result)
        notice = asyncio.create_task(changed.wait())
        gone = asyncio.create_task(disconnected(r))
        try:
            done, _ = await asyncio.wait((notice, gone), timeout=left, return_when=asyncio.FIRST_COMPLETED)
            if gone in done:
                return Response(status_code=204)
        finally:
            notice.cancel()
            gone.cancel()
            await asyncio.gather(notice, gone, return_exceptions=True)


app = Starlette(lifespan=lifespan, exception_handlers=HANDLERS, routes=[
    Route("/health", health("relay")), Route("/relay", post, methods=["POST"]), Route("/relay", get)])
