"""填 key 的三个接口，只在本机开：python -m backend.agents.page

这是临时的。后端接上以后，把这三个接口搬进 server.py，用那边“认人”的办法，然后删掉这个文件。
现在分不清谁是谁，只看 ?as=，所以只能自己在本机用。
"""
import json
from urllib.parse import urlsplit

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from . import keys

PORT = 8766
LOCAL = {"127.0.0.1", "localhost"}


def _no(status: int, why: str) -> Response:
    return JSONResponse({"error": why}, status)


async def key(r: Request) -> Response:
    # 别的网站打开着，也不能借浏览器来改
    origin = r.headers.get("origin")
    if r.url.hostname not in LOCAL or (origin and urlsplit(origin).hostname not in LOCAL) or r.headers.get("sec-fetch-site") == "cross-site":
        return _no(403, "只能在这台电脑上用")
    if r.query_params.getlist("as") != ["pi"]:
        return _no(403, "只有张老师能管 key")
    if r.method == "GET":
        return JSONResponse(keys.status())
    if r.headers.get("content-type", "").split(";")[0] != "application/json":
        return _no(415, "要用 JSON")
    if r.method == "DELETE":
        return JSONResponse(keys.drop())
    body = await r.body()
    try:
        words = json.loads(body[:2000])["key"]
        if not isinstance(words, str):
            raise TypeError
    except (ValueError, KeyError, TypeError):
        return _no(400, "没有收到 key")
    try:
        return JSONResponse(await keys.save(words))
    except keys.BadKey as e:
        return _no(422, str(e))


app = Starlette(routes=[Route("/api/key", key, methods=["GET", "PUT", "DELETE"])])

if __name__ == "__main__":
    print(f"填 key 的后端开了：http://127.0.0.1:{PORT}。关掉按 Ctrl+C")
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning", access_log=False)
