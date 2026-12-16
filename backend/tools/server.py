"""我们自己的 MCP 服务。Agent 只能通过它碰到课题。

每个会话一张通行证，工具凭它知道是哪趟活、哪个 Bot、替谁干活。
看得到哪些工具按通行证给，调用时再查一遍。每次调用都记进事件。
"""
import asyncio
import contextlib
import json
import secrets
import socket
from dataclasses import dataclass, field
from time import perf_counter
from typing import TYPE_CHECKING, Any, Awaitable, Callable

import jsonschema
import uvicorn
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import PlainTextResponse

from .catalog import HAND_IN, INPUTS, MCP_OF

if TYPE_CHECKING:
    from ..agents.events import Log


@dataclass(frozen=True)
class Pass:
    run: str
    bot: str
    who: str                           # 替谁干活：pi / jia / yi。给什么内容要按这个人能看的来
    tools: frozenset
    sub: int | None = None
    private: bool = False              # 私下聊天时用的，不记进大家都看得到的事件


@dataclass
class Answer:
    """工具的回答。got 给 Agent 看；line、source 给人看，进过程追溯"""
    got: Any
    line: str = ""                     # 一句话结果
    source: str = ""                   # 来自哪里
    waiting: str = ""                  # 在等谁批准。有这一项，Agent 会停下来


class Refused(Exception):
    """这次不行，原因直接告诉 Agent，让它改"""


Handler = Callable[..., Awaitable[Answer] | Answer]


@dataclass
class Tools:
    log: "Log"
    handlers: dict[str, Handler] = field(default_factory=dict)
    _passes: dict[str, Pass] = field(default_factory=dict)

    def on(self, name: str):
        """接上一个工具：`@tools.on("read_table")`，函数第一个参数是通行证，其余是 catalog.py 里写的参数"""
        if name not in INPUTS:
            raise ValueError(f"清单里没有这个工具：{name}")

        def put(fn: Handler) -> Handler:
            self.handlers[name] = fn
            return fn
        return put

    def issue(self, p: Pass) -> str:
        token = secrets.token_urlsafe(32)
        self._passes[token] = p
        return token

    def drop(self, token: str) -> None:
        self._passes.pop(token, None)

    def find(self, header: str) -> Pass | None:
        kind, _, token = header.partition(" ")
        return self._passes.get(token) if kind.lower() == "bearer" else None

    def visible(self, p: Pass) -> list[str]:
        """能用，而且已经接上的"""
        return [t for t in INPUTS if t in p.tools and t in self.handlers]

    async def call(self, p: Pass, name: str, args: dict) -> tuple[str, bool]:
        """返回给 Agent 的话，和成没成"""
        start = perf_counter()
        try:
            if name not in p.tools:
                raise Refused("这个 Bot 不能用这个工具")
            if name not in self.handlers:
                raise Refused("这个工具还没接上")
            if bad := jsonschema.Draft202012Validator(INPUTS[name][1]).iter_errors(args):
                for e in bad:
                    raise Refused(f"参数不对，{'.'.join(map(str, e.absolute_path)) or '整体'}：{e.message}")
            out = self.handlers[name](p, **args)
            answer = await out if asyncio.iscoroutine(out) else out
            ok, text = True, f"等{answer.waiting}批准。这一轮到此为止，不要再试。" if answer.waiting else _text(answer.got)
            seen = dict(line=answer.line, source=answer.source, **({"waiting": answer.waiting} if answer.waiting else {}))
        except Refused as e:
            ok, text, seen = False, str(e), dict(line=str(e))
        except Exception as e:  # 工具自己坏了：告诉 Agent 没成，但不把内部细节给它
            ok, text, seen = False, "这个工具出错了，没有结果", dict(line=f"出错：{type(e).__name__}")
        # 组长交安排、验收、正文，由 crew 自己记，不算用工具
        if name not in HAND_IN and not p.private:
            self.log.add(p.run, "step", p.sub, tool=name, mcp=MCP_OF.get(name, ""), args=args, ok=ok,
                         ms=round((perf_counter() - start) * 1000), **seen)
        return text, ok


def _text(got: Any) -> str:
    return got if isinstance(got, str) else json.dumps(got, ensure_ascii=False)


@contextlib.asynccontextmanager
async def serve(tools: Tools, port: int = 0):
    """只在本机开。给出地址，比如 http://127.0.0.1:8931/mcp"""
    def who(ctx) -> Pass:
        return tools.find(ctx.request.headers["authorization"])

    def gate(app):
        """通行证不对，或者已经作废，一律 401，不说是哪一种"""
        async def inner(scope, receive, send):
            if scope["type"] == "http" and not tools.find(dict(scope["headers"]).get(b"authorization", b"").decode("latin1")):
                return await PlainTextResponse("", 401)(scope, receive, send)
            return await app(scope, receive, send)
        return inner

    async def list_tools(ctx, _params):
        p = who(ctx)
        return types.ListToolsResult(tools=[types.Tool(name=t, description=INPUTS[t][0], input_schema=INPUTS[t][1]) for t in tools.visible(p)])

    async def call_tool(ctx, params):
        text, ok = await tools.call(who(ctx), params.name, dict(params.arguments or {}))
        return types.CallToolResult(content=[types.TextContent(type="text", text=text)], is_error=not ok)

    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", port))
        port = s.getsockname()[1]
        s.listen()
        host = f"127.0.0.1:{port}"
        app = Server("scienceflow", on_list_tools=list_tools, on_call_tool=call_tool).streamable_http_app(
            stateless_http=True, json_response=True,
            transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=True, allowed_hosts=[host], allowed_origins=[]))
        web = uvicorn.Server(uvicorn.Config(gate(app), log_level="warning", lifespan="on"))
        task = asyncio.create_task(web.serve(sockets=[s]))
        try:
            while not web.started:
                if task.done():
                    task.result()
                    raise RuntimeError("工具服务没起来")
                await asyncio.sleep(0.02)
            yield f"http://{host}/mcp"
        finally:
            web.should_exit = True
            await task
