"""假的登录：接口、凭证和真的一样，只是密码对不对随便。队员的 services/auth 写好以后就不用它了。

只在本机用时，什么密码都行。要给别的电脑用，必须设 SF_FAKE_PASSWORD，三个人共用这一个。
续期口令只记在内存里，重启后要重新登录。
"""
import hashlib
import hmac
import os
import secrets
import sys
import time

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from ..common import config
from ..common.identity import LASTS, Identity, Person, jwks, load_key, person, sign
from ..common.web import HANDLERS, No, body, health

if os.environ.get("SF_FAKE_PASSWORD") == "":
    sys.exit("用假的登录，要在 .env 里设 SF_FAKE_PASSWORD，不然谁都能进来")
KEY = load_key(config.data("auth_fake"))
PEOPLE = {id: person(id, *rest) for id, rest in config.PEOPLE.items()}
DAYS = 30 * 24 * 3600
_open: dict[str, tuple[str, float]] = {}


class _Own(Identity):
    def _fetch(self) -> dict:
        return jwks(KEY)


who = _Own()


def _give(p: Person) -> Response:
    refresh = secrets.token_urlsafe(32)
    _open[refresh] = (p.id, time.time() + DAYS)
    return JSONResponse({"token": sign(KEY, p), "refresh": refresh, "expires_in": LASTS, "person": p.show(), "must_change": False}, headers={"Cache-Control": "no-store"})


async def login(r: Request) -> Response:
    b = await body(r, person=str, password=str)
    need = os.environ.get("SF_FAKE_PASSWORD", "")
    fine = hmac.compare_digest(b["password"].encode(), need.encode()) if need else bool(b["password"])
    if b["person"] not in PEOPLE or not fine:
        raise No(401, "账号或密码不对")
    return _give(PEOPLE[b["person"]])


async def refresh(r: Request) -> Response:
    id, until = _open.pop((await body(r, refresh=str))["refresh"], ("", 0))
    if until < time.time():
        raise No(401, "登录过期了，再登录一次")
    return _give(PEOPLE[id])


async def logout(r: Request) -> Response:
    _open.pop((await body(r, refresh=str))["refresh"], None)
    return Response(status_code=204)


async def me(r: Request) -> Response:
    return JSONResponse((await who(r)).show())


async def public(_: Request) -> Response:
    return JSONResponse(jwks(KEY))


async def later(r: Request) -> Response:
    await who(r)
    raise No(501, "现在用的是假的登录，改不了密码")


async def group_info(_: Request):
    return JSONResponse({"group": config.group()}, headers={"Cache-Control": "no-store"})


_RESEARCH_IDS: dict[str, str] = {
    pid: hashlib.sha256(f"scienceflow-auth-fake-research:{pid}".encode("utf8")).hexdigest()[:32]
    for pid in PEOPLE
}
_NAMES: dict[str, str] = {pid: p.name for pid, p in PEOPLE.items()}


async def profile(r: Request) -> Response:
    p = await who(r)
    if r.method == "PUT":
        name = (await body(r, name=str))["name"].strip()
        if not name or len(name) > 40:
            raise No(422, "姓名长度不对")
        _NAMES[p.id] = name
    cur = _NAMES.get(p.id, p.name)
    return JSONResponse({"name": cur, "display": cur}, headers={"Cache-Control": "no-store"})


async def members(r: Request) -> Response:
    p = await who(r)
    is_research = r.url.path == "/auth/research"
    rows = []
    for pid, info in PEOPLE.items():
        row = {"name": _NAMES.get(pid, info.name), "role": info.role, "me": pid == p.id}
        if is_research:
            row["id"] = _RESEARCH_IDS[pid]
        else:
            row["id"] = pid
        rows.append(row)
    return JSONResponse({"members": rows}, headers={"Cache-Control": "no-store"})


app = Starlette(exception_handlers=HANDLERS, routes=[
    Route("/auth/group", group_info),
    Route("/auth/members", members),
    Route("/auth/research", members),
    Route("/auth/profile", profile, methods=["GET", "PUT"]),
    Route("/health", health("auth", fake=True)), Route("/auth/login", login, methods=["POST"]), Route("/auth/refresh", refresh, methods=["POST"]),
    Route("/auth/logout", logout, methods=["POST"]), Route("/auth/me", me), Route("/auth/jwks", public),
    Route("/auth/password", later, methods=["POST"]), Route("/auth/people/{id}/{what}", later, methods=["POST"])])
