"""先收进临时文件，核对完再放进 blobs。"""
import asyncio
import hashlib
import os
import re
import sqlite3
import tempfile
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import anyio
from starlette.applications import Starlette
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Route

from ..common import config
from ..common.identity import Identity
from ..common.web import HANDLERS, No, health

from .research import research

who = Identity()
LIMIT = int(os.environ.get("SF_MAX_FILE_MB", "200")) * 1024 * 1024


def start():
    folder = config.data("files")
    (folder / "blobs").mkdir(mode=0o700, exist_ok=True)
    db = folder / "files.db"
    db.touch(mode=0o600, exist_ok=True)
    with closing(sqlite3.connect(db)) as c:
        c.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, who TEXT, size INTEGER,
                                             sha256 TEXT, at TEXT, deleted INTEGER DEFAULT 0);
        """)
    return folder


@asynccontextmanager
async def lifespan(app):
    app.state.folder = await asyncio.to_thread(start)
    yield


def handle(path, method, actor, upload=None):
    with closing(sqlite3.connect(path.parent.parent / "files.db")) as c, c:
        c.row_factory = sqlite3.Row
        if method in ("PUT", "DELETE"):
            c.execute("BEGIN IMMEDIATE")
        row = c.execute("SELECT * FROM files WHERE id=?", (path.name,)).fetchone()
        if method == "PUT":
            temp, name, size, digest = upload
            if row:
                if row["deleted"] or row["who"] != actor or row["sha256"] != digest:
                    raise No(409, "这个文件编号用过了")
            else:
                info = dict(id=path.name, name=name, who=actor, size=size, sha256=digest,
                            at=datetime.now(timezone.utc).isoformat())
                c.execute("INSERT INTO files VALUES(:id,:name,:who,:size,:sha256,:at,0)", info)
                temp.replace(path)
                return JSONResponse(info)
        if not row or row["deleted"]:
            raise No(404, "没有这个文件")
        if method == "DELETE":
            if row["who"] != actor:
                raise No(403, "只能删自己传的文件")
            c.execute("UPDATE files SET deleted=1 WHERE id=?", (path.name,))
            path.unlink()
            return Response(status_code=204)
        if method == "PUT":
            return JSONResponse({k: row[k] for k in row.keys() if k != "deleted"})
        return FileResponse(path, media_type="application/octet-stream", headers={
            "X-Content-Type-Options": "nosniff", "X-Sha256": row["sha256"],
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(row["name"], safe="")})


async def files(r):
    actor = (await who(r)).id
    id = r.path_params["id"]
    if not re.fullmatch(r"f[0-9a-fA-F]{12}", id):
        raise No(422, "文件编号不对")
    path = r.app.state.folder / "blobs" / id.lower()
    if r.method != "PUT":
        return await asyncio.to_thread(handle, path, r.method, actor)
    name = r.query_params.get("name", "")
    digest = r.query_params.get("sha256", "").lower()
    if not name or not re.fullmatch("[0-9a-f]{64}", digest):
        raise No(422, "要有文件名和 sha256")
    size, sha = 0, hashlib.sha256()
    f = await asyncio.to_thread(tempfile.NamedTemporaryFile, dir=path.parent, delete=False)
    temp = Path(f.name)
    try:
        async with anyio.wrap_file(f) as out:
            async for chunk in r.stream():
                size += len(chunk)
                if size > LIMIT:
                    raise No(413, "文件太大了")
                sha.update(chunk)
                await out.write(chunk)
        if sha.hexdigest() != digest:
            raise No(422, "文件内容和 sha256 对不上")
        return await asyncio.to_thread(handle, path, r.method, actor, (temp, name, size, digest))
    finally:
        await asyncio.to_thread(temp.unlink, missing_ok=True)


app = Starlette(lifespan=lifespan, exception_handlers=HANDLERS, routes=[
    Route("/health", health("files")), Route("/files/research/data", research, methods=["POST"]), Route("/files/{id}", files, methods=["GET", "PUT", "DELETE"])])
