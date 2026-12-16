"""页面用的几个接口：登录课题组服务器、同步动作、给大家发 key。挂在 backend/agents/page.py 上。"""
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from ..tools.catalog import PEOPLE
from .client import Down, Said
from .link import Link


def routes(local, who, body, opt, No) -> list[Route]:
    """这几样由 page.py 给：只认本机、是谁、收 JSON、可以不带的项、报错"""

    async def state(r: Request) -> Response:
        local(r)
        return JSONResponse(r.app.state.link.status())

    async def login(r: Request) -> Response:
        local(r)
        b = await body(r, url=str, person=str, password=str)
        try:
            return JSONResponse(await r.app.state.link.login(b["url"], b["person"], b["password"]))
        except Said as e:
            raise No(e.status if e.status in (401, 429) else 422, str(e)) from None
        except Down as e:
            raise No(502, str(e)) from None

    async def logout(r: Request) -> Response:
        local(r)
        await r.app.state.link.logout()
        return JSONResponse(r.app.state.link.status())

    async def act(r: Request) -> Response:
        """记一个动作。private：只留在这台电脑上；to：只给那个人看"""
        me, b = who(r), await body(r, id=str, act=dict)
        link: Link = r.app.state.link
        if not link.who:
            raise No(409, "没连课题组服务器")
        to = opt(b, "to")
        if not 8 <= len(b["id"]) <= 64 or not isinstance(b["act"].get("type"), str) or (to and to not in PEOPLE):
            raise No(400, "动作不对")
        link.act(me, b["id"], b["act"], opt(b, "private", bool), to)
        return JSONResponse({})

    async def keys(r: Request) -> Response:
        """张老师看谁有 key、发、收。别人来问，服务器会说不行"""
        who(r)
        link: Link = r.app.state.link
        if not link.client:
            raise No(409, "没连课题组服务器")
        try:
            if r.method == "GET":
                return JSONResponse(await link.ask("GET", "/keys"))
            b = await body(r, person=str)
            if b["person"] not in PEOPLE:
                raise No(404, "没有这个人")
            if r.method == "DELETE":
                return JSONResponse(await link.ask("DELETE", f"/keys/{b['person']}"))
            return JSONResponse(await link.ask("PUT", f"/keys/{b['person']}", {"key": (await body(r, key=str))["key"].strip()}))
        except Said as e:
            raise No(e.status, str(e)) from None
        except Down as e:
            raise No(502, str(e)) from None

    return [Route("/api/team", state), Route("/api/team/login", login, methods=["POST"]), Route("/api/team/logout", logout, methods=["POST"]),
            Route("/api/act", act, methods=["POST"]), Route("/api/team/keys", keys, methods=["GET", "PUT", "DELETE"])]
