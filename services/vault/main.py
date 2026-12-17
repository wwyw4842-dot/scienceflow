"""每人一把 key。只有本人能取走原文。"""
import asyncio
import base64
import os
import re
import sqlite3
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

from ..common import config
from ..common.identity import Identity
from ..common.web import HANDLERS, No, body, health

who = Identity()


def start():
    folder = config.data("vault")
    db = folder / "vault.db"
    db.touch(mode=0o600, exist_ok=True)
    with closing(sqlite3.connect(db)) as c:
        c.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS keys(person TEXT PRIMARY KEY, secret BLOB, tail TEXT, by TEXT, at TEXT);
            CREATE TABLE IF NOT EXISTS audit(who TEXT, person TEXT, action TEXT, at TEXT);
        """)
        used = c.execute("SELECT 1 FROM keys LIMIT 1").fetchone()
    path = folder / "vault.key"
    if "SF_VAULT_KEY" in os.environ:
        try:
            key = base64.b64decode(os.environ["SF_VAULT_KEY"], validate=True)
        except ValueError:
            raise ValueError("SF_VAULT_KEY 要用 base64") from None
    elif path.exists() or used:
        key = path.read_bytes()
    else:
        key = AESGCM.generate_key(bit_length=256)
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(key)
    if len(key) != 32:
        raise ValueError("主密钥要有 32 字节")
    return db, AESGCM(key)


@asynccontextmanager
async def lifespan(app):
    app.state.store = await asyncio.to_thread(start)
    yield


def handle(store, method, actor, person, key):
    db, cipher = store
    with closing(sqlite3.connect(db)) as c, c:
        c.row_factory = sqlite3.Row
        if method == "GET":
            rows = {x["person"]: dict(x) for x in c.execute("SELECT person,tail,by,at FROM keys")}
            people_list = list(dict.fromkeys([*config.PEOPLE, *rows.keys()]))
            return {"keys": [dict(person=p, set=p in rows, tail=None, by=None, at=None) | rows.get(p, {})
                             for p in people_list]}

        c.execute("BEGIN IMMEDIATE")
        at = datetime.now(timezone.utc).isoformat()
        rows = {x["person"]: x for x in c.execute("SELECT * FROM keys")}

        def read(p):
            secret = rows[p]["secret"]
            return cipher.decrypt(secret[:12], secret[12:], p.encode()).decode()

        if method == "POST":
            if person not in rows:
                raise No(404, "还没发 key")
            action = "取"
            result = dict(key=read(person), tail=rows[person]["tail"], at=rows[person]["at"])
        elif method == "DELETE":
            action = "删"
            c.execute("DELETE FROM keys WHERE person=?", (person,))
            result = dict(person=person, set=False)
        else:
            if any(read(p) == key for p in rows if p != person):
                raise No(422, "每人要用自己的 key，这个已经发给别人了")
            action = "换" if person in rows else "发"
            nonce = os.urandom(12)
            secret = nonce + cipher.encrypt(nonce, key.encode(), person.encode())
            c.execute("INSERT OR REPLACE INTO keys VALUES(?,?,?,?,?)", (person, secret, key[-4:], actor, at))
            result = dict(person=person, set=True, tail=key[-4:], by=actor, at=at)
        c.execute("INSERT INTO audit VALUES(?,?,?,?)", (actor, person, action, at))
        return result


async def keys(r):
    actor = await who(r)
    person = actor.id
    key = None
    if r.method != "POST":
        actor.must("keys.manage")
        person = r.path_params.get("person", actor.id)
        if person not in config.PEOPLE and not re.fullmatch(r"\d{4,20}", person):
            raise No(404, "没有这个人")
        if r.method == "PUT":
            key = (await body(r, key=str))["key"]
            if not re.fullmatch(r"[!-~]{20,300}", key):
                raise No(422, "key 要有 20 到 300 个可见 ASCII 字符，不能有空格")
    result = await asyncio.to_thread(handle, r.app.state.store, "GET" if r.method == "HEAD" else r.method,
                                     actor.id, person, key)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


app = Starlette(lifespan=lifespan, exception_handlers=HANDLERS, routes=[
    Route("/health", health("vault")), Route("/keys", keys), Route("/keys/claim", keys, methods=["POST"]),
    Route("/keys/{person}", keys, methods=["PUT", "DELETE"])])
