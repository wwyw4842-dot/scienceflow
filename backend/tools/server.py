"""我们自己的 MCP 服务。Agent 只能通过它碰到课题。

每个会话一张通行证，工具凭它知道是哪趟活、哪个 Bot、替谁干活。
看得到哪些工具按通行证给，调用时再查一遍。每次调用都记进事件。
"""
import asyncio
import contextlib
import inspect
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

from .catalog import BUILT_IN, COLLECT, DISPATCH, INPUTS, MCP_OF, MERGE, WRITES, inputs

if TYPE_CHECKING:
    from ..agents.events import Log


@dataclass(frozen=True)
class Pass:
    run: str
    bot: str
    who: str                           # 替谁干活：pi / jia / yi
    tools: frozenset
    sub: int | None = None
    # 只有本人看得到时才是 True：他跟自己的 Bot 说的，和从那里派出去的。没公开的想法、私下的话、教 Bot 记的，只有这时能给。
    # 公开的活大家都看得到过程，就算替本人干，也只能给大家都能看的
    private: bool = False


@dataclass
class Answer:
    """工具的回答。got 给 Agent 看；line、source 给人看，进过程追溯"""
    got: Any
    line: str = ""                     # 一句话结果
    source: str = ""                   # 来自哪里
    waiting: str = ""                  # 在等谁点头。只有这一件先放着，别的照做
    warn: str = ""                     # 检查出来的问题。只提醒，事情照样做成


class Refused(Exception):
    """这次不行，原因直接告诉 Agent，让它改"""


Handler = Callable[..., Awaitable[Answer] | Answer]


@dataclass
class Tools:
    log: "Log"
    handlers: dict[str, Handler] = field(default_factory=dict)
    # Bot 自带的工具归哪一趟活收，由 crew 登记
    receivers: dict[str, dict[str, Handler]] = field(default_factory=dict)
    waiting: dict[str, list[str]] = field(default_factory=dict)   # 哪趟活在等谁点头
    heard: dict[str, str] = field(default_factory=dict)           # 哪趟活里，人亲口说过什么。用来核对是不是人点名要的
    bots: Callable[[str], dict[str, str]] = lambda who: {}        # 谁自己建了哪些 Bot，见 bots.Bots.known
    _passes: dict[str, Pass] = field(default_factory=dict)
    _count: int = 0

    def on(self, name: str):
        """接上一个工具：`@tools.on("read_table")`，函数第一个参数是通行证，其余是 catalog.py 里写的参数"""
        if name not in INPUTS or name in BUILT_IN:
            raise ValueError(f"清单里没有这个工具：{name}")

        def put(fn: Handler) -> Handler:
            self.handlers[name] = fn
            return fn
        return put

    def issue(self, p: Pass, token: str = "") -> str:
        """带上原来的 token，就是同一张通行证换一趟活：会话还是那个会话，不用重新接"""
        token = token or secrets.token_urlsafe(32)
        self._passes[token] = p
        return token

    def drop(self, token: str) -> None:
        self._passes.pop(token, None)

    def find(self, header: str) -> Pass | None:
        kind, _, token = header.partition(" ")
        return self._passes.get(token) if kind.lower() == "bearer" else None

    def visible(self, p: Pass) -> list[str]:
        """能用，而且已经接上的"""
        blocked = {DISPATCH, COLLECT, MERGE} if p.sub is not None else set()
        return [t for t in INPUTS if t in p.tools and t not in blocked and self._handler(p, t)]

    def _handler(self, p: Pass, name: str) -> Handler | None:
        return self.receivers.get(p.run, {}).get(name) if name in BUILT_IN else self.handlers.get(name)

    def outside(self, token: str, kind: str, **data) -> None:
        """Agent 用了外面的 MCP：开始、结果都记一条。它不经过这里，由 codex.py 从协议里看到后告诉我们"""
        if p := self._passes.get(token):
            self.log.add(p.run, kind, p.sub, **data)

    async def call(self, p: Pass, name: str, args: dict) -> tuple[str, bool]:
        """返回给 Agent 的话，和成没成"""
        start = perf_counter()
        self._count += 1
        show = name not in BUILT_IN and name != "run_code"     # 派活、收活、写稿由 crew 自己记，跑代码由 lab 记
        # 写进去、发出去的正文不记：教 Bot 记的、还没批准的消息，不能从过程里漏出来
        seen_args = {k: v for k, v in args.items() if k in ("to", "who")} if name in WRITES else args
        about = dict(id=self._count, tool=name, mcp=MCP_OF.get(name, ""), args=seen_args)
        if show:
            self.log.add(p.run, "use", p.sub, **about)
        try:
            if p.sub is not None and name in (DISPATCH, COLLECT, MERGE):
                raise Refused("子任务不再继续往下派活，直接完成手头任务")
            if name not in p.tools:
                raise Refused("这个 Bot 不能用这个工具")
            if not (handler := self._handler(p, name)):
                raise Refused("这个工具还没接上")
            if bad := jsonschema.Draft202012Validator(inputs(name, self.bots(p.who))[1]).iter_errors(args):
                for e in bad:
                    raise Refused(f"参数不对，{'.'.join(map(str, e.absolute_path)) or '整体'}：{e.message}")
            if inspect.iscoroutinefunction(handler):
                answer = await handler(p, **args)
            elif name in BUILT_IN:
                answer = handler(p, **args)
            else:                                              # 普通函数放到线程里，跑回归这种慢活不会卡住别人
                answer = await asyncio.to_thread(handler, p, **args)
            ok, says = True, [] if answer.got is None else [_text(answer.got)]
            if answer.waiting:
                self.waiting.setdefault(p.run, []).append(answer.waiting)
                says.append(f"等{answer.waiting}点头。这一件先放着，别的接着做，不要换办法绕过去。")
            if answer.warn:
                says.append(f"提醒：{answer.warn}。不挡，改不改你定。")
            text = "\n".join(says)
            seen = dict(line=answer.line, source=answer.source, **{k: v for k in ("waiting", "warn") if (v := getattr(answer, k))})
        except Refused as e:
            ok, text, seen = False, str(e), dict(line=str(e))
        except Exception as e:  # 工具自己坏了：告诉 Agent 没成，但不把内部细节给它
            ok, text, seen = False, "这个工具出错了，没有结果", dict(line=f"出错：{type(e).__name__}")
        if show:
            self.log.add(p.run, "step", p.sub, **about, ok=ok, ms=round((perf_counter() - start) * 1000), **seen)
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
        mine = tools.bots(p.who)
        return types.ListToolsResult(tools=[types.Tool(name=t, description=what, input_schema=schema) for t in tools.visible(p) for what, schema in [inputs(t, mine)]])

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
        web = uvicorn.Server(uvicorn.Config(gate(app), log_level="warning", lifespan="on", timeout_graceful_shutdown=3))
        web.capture_signals = contextlib.nullcontext      # Ctrl+C 归外面的服务管，不然先停的是工具，手上的活会当成出错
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
