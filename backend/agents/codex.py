"""用 ACP 指挥 Codex。一个适配器进程，里面可以同时有很多会话。"""
import asyncio
import logging
import os
import shlex
import tempfile
from collections.abc import Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass
from pathlib import Path
from time import perf_counter

from acp import PROTOCOL_VERSION, Client, RequestError, spawn_agent_process
from acp.schema import (
    AgentMessageChunk, AgentThoughtChunk, AllowedOutcome, ClientCapabilities, DeniedOutcome, EnvVariable, HttpHeader, HttpMcpServer,
    McpServerStdio, RequestPermissionResponse, SystemPrompt, TextContentBlock, ToolCallProgress, ToolCallStart,
)

from . import keys, lock

log_ = logging.getLogger(__name__)
# 适配器会发额度、登录状态的通知，这个版本的 acp 包不认得，每条都打一大段报错。用不到，不记
logging.getLogger("acp.connection").addFilter(lambda r: not str(r.msg).startswith("Unhandled error while handling notification"))
# 适配器用仓库里 codex/acp 的源码，start.py 会打包好。没打包过的，临时下载同一个版本
BUILT = Path(__file__).resolve().parents[2] / "codex/acp/dist/index.js"
COMMAND = "npx -y @agentclientprotocol/codex-acp@2.16.1"
SERVER = "scienceflow"
# Codex 自带的，只看 MCP 里有哪些资料。我们的 MCP 没放资料，看了也是空的；看外面的，算用了那个 MCP
HARMLESS = {"list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"}
# 声明这一项，删会话才是真删。不声明的话，适配器只是把它归档，原话还留在本机
REALLY_DELETE = {"jetbrains": {"air": {"version": 1, "capabilities": ["sessionIndex"]}}}


class NotReady(RuntimeError):
    """Codex 用不了。原因给人看，不带内部细节；细节在日志里。

    broken：整个进程都不能用了（断开、没登录），要重新起。否则只是这一次没成。login：是因为没登录。
    """

    def __init__(self, why: str, broken: bool = True, login: bool = False):
        super().__init__(why)
        self.broken, self.login = broken, login


@dataclass(frozen=True)
class Turn:
    """一轮的结果。stop 是 end_turn 才算正常做完，cancelled 是被打断"""
    stop: str
    text: str


@dataclass(frozen=True)
class Kit:
    """开会话时额外带上的，由工具箱给：技能放在哪几个文件夹，接哪几个外面的 MCP"""
    dirs: tuple[str, ...] = ()
    servers: tuple[dict, ...] = ()                 # {"name", "url", "secret"} 或 {"name", "command", "args", "key", "secret"}
    names: frozenset = frozenset()                 # 登记过的 MCP，包括插件带来的。别的一律不放行


def split_command(value: str) -> list[str]:
    # Windows 路径中的反斜杠是目录分隔符。
    parser = shlex.shlex(value, posix=True)
    parser.whitespace_split = True
    parser.commenters = ""
    if os.name == "nt":
        parser.escape = ""
    return list(parser)


def adapter() -> list[str]:
    """怎么启动适配器"""
    if own := os.environ.get("SF_ACP_COMMAND"):
        return split_command(own)
    return ["node", str(BUILT)] if BUILT.exists() else shlex.split(COMMAND)


def cli() -> list[str]:
    """怎么启动 Codex 本身，和适配器里的是同一个"""
    return [*adapter(), "cli"]


def _text(words: str) -> list:
    return [TextContentBlock(type="text", text=words)]


class Codex(Client):
    """用法：async with Codex(mcp_url) as codex"""

    wait = 60                                      # 开会话最多等几秒

    def __init__(self, mcp_url: str, command: str | None = None, home: Path | None = None, plugins: dict[str, bool] | None = None, who: str = "",
                 outside: Callable = lambda token, kind, **data: None):
        """who：是谁的，用他自己的 key。空着就用这台电脑上登录的账号。outside：用了外面的 MCP 就告诉它一声，见 Tools.outside"""
        self.mcp_url, self.home, self.plugins, self.who, self.outside = mcp_url, home, plugins or {}, who, outside
        self.command = split_command(command) if command else adapter()
        self.model = os.environ.get("SF_MODEL") or None
        self.gone = asyncio.Event()                # 进程退出了
        self.strays: list[str] = []                # 它用过的、不是我们给的工具。正常应该是空的
        self._said: dict[str, list[str]] = {}
        self._tell: dict[str, Callable[[str], None]] = {}
        self._moved: dict[str, asyncio.Event] = {}
        self._with: dict[str, tuple[str, frozenset]] = {}        # 会话 → 通行证、能用哪些外面的 MCP
        self._fine: set[tuple[str, str]] = set()                 # 正在用我们的、登记过的工具的那几次，按（会话，编号）记
        self._out: dict[tuple[str, str], tuple[float, dict]] = {}    # 正在用外面的 MCP 的那几次
        self._stack = AsyncExitStack()

    async def __aenter__(self):
        home = self.home or lock.home(self.who)
        self.key = keys.current(self.who)
        # 空文件夹：就算漏了哪个工具，也看不到项目
        self.cwd = self._stack.enter_context(tempfile.TemporaryDirectory(prefix="sf-empty-"))
        try:
            self.conn, process = await self._stack.enter_async_context(spawn_agent_process(
                self, *self.command, env=lock.env(home, self.model, self.key, self.plugins), cwd=self.cwd,
                # 日志没人读会把管道堵死；默认一行最多 64 KB，长一点的结果就断了
                transport_kwargs={"stderr": asyncio.subprocess.DEVNULL, "limit": 32 * 1024 * 1024}))
            self._watch = asyncio.create_task(self._wait(process))
            # 不声明能读写文件、能开终端。第一次用要下载适配器，给足时间
            await self._call(self.conn.initialize(PROTOCOL_VERSION, client_capabilities=ClientCapabilities(field_meta=REALLY_DELETE)), 300)
            if self.key:
                await self._call(self.conn.authenticate(method_id="api-key"), 60)
        except BaseException as e:
            await self.__aexit__()
            if isinstance(e, OSError):
                raise NotReady("Codex 没启动起来，检查 Node 装好没有") from e
            raise
        return self

    async def __aexit__(self, *_):
        self.gone.set()
        await self._stack.aclose()

    async def _wait(self, process) -> None:
        await process.wait()
        self.gone.set()

    async def _call(self, coming, limit: float | None = None):
        """所有要等 Codex 的地方都走这里：不会无限等，报错不带内部细节"""
        try:
            return await asyncio.wait_for(coming, limit)
        except TimeoutError as e:
            raise NotReady("Codex 没反应") from e
        except (RequestError, ConnectionError) as e:
            why = str(e).replace(self.key, "（key）") if self.key else str(e)
            if getattr(e, "code", None) == -32000:
                log_.warning("Codex 还没登录。在“账号和成员”里登录，或者填 key")
                raise NotReady("Codex 没登录", login=True) from None
            broken = isinstance(e, ConnectionError) or self.gone.is_set()
            log_.warning("Codex 出错：%s", why)
            raise NotReady("Codex 断开了" if broken else "Codex 出错了", broken) from None

    # ---------- 给 crew 用的动作 ----------

    async def open(self, instructions: str, token: str, kit: Kit = Kit()) -> str:
        """开一个会话，返回编号。编号要存下来，重启后靠它接着做"""
        s = await self._call(self.conn.new_session(cwd=self.cwd, **self._setup(instructions, token, kit)), self.wait)
        lock.check_mode(s.modes)
        self._with[s.session_id] = token, kit.names
        return s.session_id

    async def resume(self, session: str, instructions: str, token: str, kit: Kit = Kit()) -> None:
        """接着用原来的会话：重启以后，或者多接了 MCP。身份和工具要重新带上"""
        s = await self._call(self.conn.resume_session(session_id=session, cwd=self.cwd, **self._setup(instructions, token, kit)), self.wait)
        lock.check_mode(s.modes)
        self._with[session] = token, kit.names

    async def ask(self, session: str, words: str, moved: asyncio.Event | None = None, tell: Callable[[str], None] = lambda text: None) -> Turn:
        """说一轮，等它做完。同一个会话一次只能一轮。等多久由 crew 管，一有动静就点亮 moved。tell：它边干边说的话，用工具之前说的"""
        self._said[session], self._moved[session], self._tell[session] = [""], moved or asyncio.Event(), tell
        try:
            done = await self._call(self.conn.prompt(session_id=session, prompt=_text(words)))
        finally:
            # 用工具之前说的是“我先去查……”，用完之后说的才是结果
            said = [x.strip() for x in self._said.pop(session, []) if x.strip()]
            self._moved.pop(session, None)
            self._tell.pop(session, None)
            for key in [k for k in self._out if k[0] == session]:
                self._back(key, False, "停了，没等到结果")
        return Turn(done.stop_reason, said[-1] if said else "")

    async def stop(self, session: str) -> None:
        """打断。正在等的 ask 会返回 cancelled"""
        await self._call(self.conn.cancel(session_id=session), 10)

    async def say(self, session: str, words: str) -> bool:
        """没停的时候插话。返回 False 说明它刚好做完，这句话要当成新的一轮再说"""
        # 这个包会自动在前面加下划线，实际发出去的是 _session/steering
        r = await self._call(self.conn.ext_method("session/steering", {
            "sessionId": session, "prompt": [{"type": "text", "text": words}],
            "_meta": {"steering": {"idleBehavior": "promptRequired"}}}), 5)
        return r.get("outcome") == "injected"

    async def forget(self, session: str) -> None:
        """删掉会话和它存在本机的记录"""
        await self._call(self.conn.delete_session(session_id=session), 20)

    def _setup(self, instructions: str, token: str, kit: Kit) -> dict:
        return dict(
            system_prompt=SystemPrompt(mode="append", content=_text(instructions)), additional_directories=list(kit.dirs),
            mcp_servers=[_server({"name": SERVER, "url": self.mcp_url, "secret": token}), *map(_server, kit.servers)] if self.mcp_url else [])

    # ---------- Codex 找我们的时候 ----------

    async def session_update(self, session_id, update, **_):
        # 只收它说的话。用了什么工具由我们的工具自己记，更准；思考过程不存也不显示
        if session_id in self._moved and isinstance(update, (AgentMessageChunk, AgentThoughtChunk, ToolCallStart)):
            self._moved[session_id].set()
        if isinstance(update, AgentMessageChunk) and session_id in self._said and isinstance(update.content, TextContentBlock):
            self._said[session_id][-1] += update.content.text
        elif isinstance(update, ToolCallStart):
            if session_id in self._said:
                if text := self._said[session_id][-1].strip():
                    self._tell[session_id](text)
                self._said[session_id].append("")
            self._uses(session_id, update)
        elif isinstance(update, ToolCallProgress) and update.status in ("completed", "failed"):
            self._back((session_id, update.tool_call_id), *_result(update))

    def _uses(self, session: str, call) -> None:
        """它开始用一个工具。我们的放行；登记过的外面的 MCP 也放行，并且记下来；别的不放行"""
        key, raw = (session, call.tool_call_id), call.raw_input if isinstance(call.raw_input, dict) else {}
        server, tool, args = str(raw.get("server", "")), str(raw.get("tool", "")), raw.get("arguments") or {}
        harmless = server == "codex" and tool in HARMLESS
        if harmless and isinstance(args, dict):
            server = args.get("server") or server
        token, names = self._with.get(session, ("", frozenset()))
        if server == SERVER:
            self._fine.add(key)
        elif server in names:
            about = dict(id=call.tool_call_id, tool=tool, mcp=server, args=args, outside=True)
            self._fine.add(key)
            self._out[key] = perf_counter(), about
            self.outside(token, "use", **about)
        elif not harmless:
            self.strays.append(call.title)
            log_.warning("Codex 用了没登记的工具：%s", call.title)

    def _back(self, key: tuple[str, str], ok: bool, line: str) -> None:
        """外面的 MCP 回话了"""
        if got := self._out.pop(key, None):
            start, about = got
            self.outside(self._with[key[0]][0], "step", **about, ok=ok, ms=round((perf_counter() - start) * 1000), line=line, source=about["mcp"])

    async def request_permission(self, session_id, tool_call, options, **_):
        # 请求里只有编号，要和前面“开始用工具”那条对上，才知道是哪个 MCP 的。对不上一律拒绝
        key = (session_id, tool_call.tool_call_id)
        for _ in range(20):
            if key in self._fine:
                break
            await asyncio.sleep(0.05)
        want = "allow_once" if key in self._fine else "reject_once"
        self._fine.discard(key)
        pick = next((o for o in options if o.kind == want), None)
        # 不能直接回“取消”，那样整轮都会停。实在没有“拒绝”可选，才取消
        return RequestPermissionResponse(outcome=AllowedOutcome(option_id=pick.option_id) if pick else DeniedOutcome())

    async def ext_notification(self, method, params):
        pass  # 额度、登录状态这类通知，用不到

    async def ext_method(self, method, params):
        raise RequestError.method_not_found(method)


def _server(s: dict) -> HttpMcpServer | McpServerStdio:
    secret = s.get("secret")
    if url := s.get("url"):
        return HttpMcpServer(name=s["name"], url=url, headers=[HttpHeader(name="Authorization", value=f"Bearer {secret}")] if secret else [])
    return McpServerStdio(name=s["name"], command=s["command"], args=s["args"], env=[EnvVariable(name=s["key"], value=secret)] if secret else [])


def _result(update) -> tuple[bool, str]:
    """外面的 MCP 成没成，说了什么。只留开头一段，给人看"""
    raw = update.raw_output if isinstance(update.raw_output, dict) else {}
    result, error = raw.get("result") or {}, raw.get("error") or {}
    said = " ".join(x["text"] for x in result.get("content") or [] if isinstance(x, dict) and isinstance(x.get("text"), str))
    ok = update.status == "completed" and not error and not result.get("isError")
    return ok, (said or str(error.get("message", "")) or ("做完了" if ok else "没成"))[:300]
