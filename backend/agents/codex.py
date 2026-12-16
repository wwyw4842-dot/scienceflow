"""用 ACP 指挥 Codex。一个适配器进程，里面可以同时有很多会话。"""
import asyncio
import logging
import os
import shlex
import tempfile
from contextlib import AsyncExitStack
from dataclasses import dataclass
from pathlib import Path

from acp import PROTOCOL_VERSION, Client, RequestError, spawn_agent_process
from acp.schema import (
    AgentMessageChunk, AllowedOutcome, ClientCapabilities, DeniedOutcome, HttpHeader, HttpMcpServer,
    RequestPermissionResponse, SystemPrompt, TextContentBlock, ToolCallStart,
)

from . import keys, lock

log_ = logging.getLogger(__name__)
COMMAND = "npx -y @agentclientprotocol/codex-acp@2.16.0"
SERVER = "scienceflow"
# Codex 自带的，只列出 MCP 里有哪些资料。我们的 MCP 没放资料，看了也是空的
HARMLESS = {"list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"}


class NotReady(RuntimeError):
    """Codex 用不了：没登录、没装、连不上。可以改放录制"""


@dataclass(frozen=True)
class Turn:
    """一轮的结果。stop 是 end_turn 才算正常做完，cancelled 是被打断"""
    stop: str
    text: str


def _text(words: str) -> list:
    return [TextContentBlock(type="text", text=words)]


class Codex(Client):
    """用法：async with Codex(mcp_url) as codex"""

    def __init__(self, mcp_url: str, model: str | None = None, command: str | None = None, home: Path | None = None):
        self.mcp_url = mcp_url
        self.model = model or os.environ.get("SF_MODEL") or None
        self.command = shlex.split(command or os.environ.get("SF_ACP_COMMAND") or COMMAND)
        self.home = home
        self.strays: list[str] = []                # 它用过的、不是我们给的工具。正常应该是空的
        self._said: dict[str, list[str]] = {}
        self._mine: set[tuple[str, str]] = set()   # 正在用我们的工具的那几次，按（会话，编号）记
        self._stack = AsyncExitStack()

    async def __aenter__(self):
        home = self.home or lock.home()
        self.key = keys.current()
        # 空文件夹：就算漏了哪个工具，也看不到项目
        self.cwd = self._stack.enter_context(tempfile.TemporaryDirectory(prefix="sf-empty-"))
        try:
            self.conn, self.process = await self._stack.enter_async_context(spawn_agent_process(
                self, self.command[0], *self.command[1:], env=lock.env(home, self.model, self.key), cwd=self.cwd,
                # 日志没人读会把管道堵死；默认一行最多 64 KB，长一点的结果就断了
                transport_kwargs={"stderr": asyncio.subprocess.DEVNULL, "limit": 32 * 1024 * 1024}))
            # 不声明能读写文件、能开终端
            await asyncio.wait_for(self.conn.initialize(PROTOCOL_VERSION, client_capabilities=ClientCapabilities()), 300)
            if self.key:
                await self.conn.authenticate(method_id="api-key")
        except BaseException as e:
            await self._stack.aclose()
            if isinstance(e, (OSError, RequestError, ConnectionError, TimeoutError)):
                raise NotReady(f"Codex 没启动起来：{e}") from e
            raise
        return self

    async def __aexit__(self, *_):
        await self._stack.aclose()

    # ---------- 给 crew 用的五个动作 ----------

    async def open(self, instructions: str, token: str) -> str:
        """开一个会话，返回编号。编号要存下来，重启后靠它接着做"""
        try:
            s = await self.conn.new_session(cwd=self.cwd, **self._setup(instructions, token))
        except (RequestError, ConnectionError) as e:
            raise _not_ready(e) from e
        lock.check_mode(s.modes)
        return s.session_id

    async def resume(self, session: str, instructions: str, token: str) -> None:
        """重启以后接着用原来的会话。身份和工具要重新带上"""
        try:
            s = await self.conn.resume_session(session_id=session, cwd=self.cwd, **self._setup(instructions, token))
        except (RequestError, ConnectionError) as e:
            raise _not_ready(e) from e
        lock.check_mode(s.modes)

    async def ask(self, session: str, words: str) -> Turn:
        """说一轮，等它做完。同一个会话一次只能一轮"""
        self._said[session] = [""]
        try:
            done = await self.conn.prompt(session_id=session, prompt=_text(words))
        except (RequestError, ConnectionError) as e:
            raise _not_ready(e) from e
        # 用工具之前说的是“我先去查……”，用完之后说的才是结果
        said = [x.strip() for x in self._said.pop(session, []) if x.strip()]
        return Turn(done.stop_reason, said[-1] if said else "")

    async def stop(self, session: str) -> None:
        """打断。正在等的 ask 会返回 cancelled"""
        await self.conn.cancel(session_id=session)

    async def say(self, session: str, words: str) -> bool:
        """没停的时候插话。返回 False 说明它刚好做完，这句话要当成新的一轮再说"""
        # 这个包会自动在前面加下划线，实际发出去的是 _session/steering
        r = await self.conn.ext_method("session/steering", {
            "sessionId": session, "prompt": [{"type": "text", "text": words}],
            "_meta": {"steering": {"idleBehavior": "promptRequired"}}})
        return r.get("outcome") == "injected"

    async def forget(self, session: str) -> None:
        """删掉会话和它存在本机的记录"""
        await self.conn.delete_session(session_id=session)

    def _setup(self, instructions: str, token: str) -> dict:
        return dict(
            system_prompt=SystemPrompt(mode="append", content=_text(instructions)),
            mcp_servers=[HttpMcpServer(name=SERVER, url=self.mcp_url, headers=[HttpHeader(name="Authorization", value=f"Bearer {token}")])])

    # ---------- Codex 找我们的时候 ----------

    async def session_update(self, session_id, update, **_):
        # 只收它说的话。用了什么工具由工具自己记，更准；思考过程不存也不显示
        if isinstance(update, AgentMessageChunk) and session_id in self._said and isinstance(update.content, TextContentBlock):
            self._said[session_id][-1] += update.content.text
        elif isinstance(update, ToolCallStart):
            if session_id in self._said:
                self._said[session_id].append("")
            server, tool = _which(update)
            if server == SERVER:
                self._mine.add((session_id, update.tool_call_id))
            elif not (server == "codex" and tool in HARMLESS):
                self.strays.append(update.title)
                log_.warning("Codex 用了不是我们给的工具：%s", update.title)

    async def request_permission(self, session_id, tool_call, options, **_):
        # 请求里只有编号，要和前面“开始用工具”那条对上，才知道是不是我们的。对不上一律拒绝
        key = (session_id, tool_call.tool_call_id)
        for _ in range(20):
            if key in self._mine:
                break
            await asyncio.sleep(0.05)
        want = "allow_once" if key in self._mine else "reject_once"
        self._mine.discard(key)
        pick = next((o for o in options if o.kind == want), None)
        # 不能直接回“取消”，那样整轮都会停。实在没有“拒绝”可选，才取消
        return RequestPermissionResponse(outcome=AllowedOutcome(option_id=pick.option_id) if pick else DeniedOutcome())

    async def ext_notification(self, method, params):
        pass  # 额度、登录状态这类通知，用不到

    async def ext_method(self, method, params):
        raise RequestError.method_not_found(method)


def _which(call) -> tuple[str, str]:
    """哪个 MCP 的哪个工具"""
    raw = call.raw_input if isinstance(call.raw_input, dict) else {}
    return str(raw.get("server", "")), str(raw.get("tool", ""))


def _not_ready(e: Exception) -> NotReady:
    if getattr(e, "code", None) == -32000:
        return NotReady(f"Codex 还没登录。在“账号和成员”里填 key，或者运行：CODEX_HOME={lock.home()} codex login")
    return NotReady(f"Codex 出错了：{e}")
