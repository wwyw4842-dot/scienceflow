"""页面用的几个接口：登录课题组服务器、同步动作、给大家发 key。挂在 backend/agents/page.py 上。"""
import asyncio
import re

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from ..tools.catalog import PEOPLE
from ..tools import Refused
from .client import Client, Down, Said
from .link import Link, gateway


def routes(local, who, body, opt, No) -> list[Route]:
    """这几样由 page.py 给：只认本机、是谁、收 JSON、可以不带的项、报错"""

    async def state(r: Request) -> Response:
        local(r)
        return JSONResponse(r.app.state.link.status())

    async def login(r: Request) -> Response:
        local(r)
        b = await body(r, group=str)
        try:
            if r.url.path == "/api/team/group":
                client = Client(gateway(b["group"]), "", lambda _: None)
                await asyncio.to_thread(client.verify_group, b["group"])
                return JSONResponse({"group": b["group"]})
            b = await body(r, person=str, password=str)
            invite = None
            if r.url.path == "/api/team/register":
                invite = (await body(r, invite=str))["invite"]
            link = r.app.state.link
            async with link.session:
                return JSONResponse(await link.login(b["group"], b["person"], b["password"], invite, r.app.state.select_workspace, b.get("name")))
        except Said as e:
            raise No(e.status, str(e)) from None
        except Refused as e:
            raise No(422, str(e)) from None
        except Down as e:
            raise No(502, str(e)) from None

    async def logout(r: Request) -> Response:
        local(r)
        async with r.app.state.link.session:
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

    async def directory(r: Request) -> Response:
        local(r)
        data = {"name": (await body(r, name=str))["name"]} if r.method == "PUT" else None
        me = who(r)
        link: Link = r.app.state.link
        client, group = link.client, r.query_params.get("group")
        if not client or not group or group != link.note.get("group") or link.who != me:
            raise No(403, "请先登录当前课题组")
        try:
            if r.url.path == "/api/team/profile":
                result = await link.ask(r.method, f"/auth/profile?group={group}", data)
            else:
                result = await link.ask("GET", f"/auth/members?group={group}")
        except Said as e:
            raise No(e.status, str(e)) from None
        except Down as e:
            raise No(502, str(e)) from None
        if client is not link.client or link.who != me or group != link.note.get("group"):
            raise No(409, "登录状态已变化")
        if r.method == "PUT":
            link._save(person={**link.note["person"], "name": result["name"]})
        return JSONResponse(result, headers={"Cache-Control": "no-store"})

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
            if b["person"] not in PEOPLE and not re.fullmatch(r"\d{4,20}", b["person"]):
                raise No(404, "没有这个人")
            if r.method == "DELETE":
                return JSONResponse(await link.ask("DELETE", f"/keys/{b['person']}"))
            return JSONResponse(await link.ask("PUT", f"/keys/{b['person']}", {"key": (await body(r, key=str))["key"].strip()}))
        except Said as e:
            raise No(e.status, str(e)) from None
        except Down as e:
            raise No(502, str(e)) from None

    from .research import endpoint
    return [Route("/api/research", endpoint(who, body, No), methods=["POST"]), Route("/api/team", state), *(Route(f"/api/team/{action}", login, methods=["POST"]) for action in ("group", "login", "register")), Route("/api/team/logout", logout, methods=["POST"]),
            Route("/api/team/profile", directory, methods=["GET", "PUT"]), Route("/api/team/members", directory), Route("/api/act", act, methods=["POST"]), Route("/api/team/keys", keys, methods=["GET", "PUT", "DELETE"])]
