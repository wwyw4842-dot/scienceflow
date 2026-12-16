"""各服务共用的：报错的样子、收 JSON。"""
import json

from starlette.requests import Request
from starlette.responses import JSONResponse, Response


class No(Exception):
    """做不了。why 直接给人看"""

    def __init__(self, status: int, why: str):
        super().__init__(why)
        self.status, self.why = status, why


async def _no(_: Request, e: No) -> Response:
    return JSONResponse({"error": e.why}, e.status, {"Cache-Control": "no-store"})


HANDLERS = {No: _no}


async def body(r: Request, most: int = 64 * 1024, **want: type) -> dict:
    """收一个 JSON。want：必须有的几项，各是什么类型"""
    raw = bytearray()
    async for chunk in r.stream():
        raw += chunk
        if len(raw) > most:
            raise No(413, "太大了")
    try:
        got = json.loads(raw)
        fine = isinstance(got, dict) and all(isinstance(got[k], t) and (t is bool or not isinstance(got[k], bool)) for k, t in want.items())
    except (ValueError, KeyError):
        fine = False
    if not fine:
        raise No(422, f"要有 {'、'.join(want)}" if want else "要用 JSON")
    return got


def health(service: str, **more):
    async def ok(_: Request) -> Response:
        return JSONResponse({"ok": True, "service": service, **more})
    return ok
