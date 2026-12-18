"""用 ACP 指挥 Codex 或 CodeBuddy。一个适配器进程，里面可以同时有很多会话。

CodeBuddy ACP 启动参数、CODEBUDDY.local.md 指令投递、工具元数据提取与插话/会话管理改编自 Orca (github.com/stablyai/orca):
  - src/main/codebuddy/codebuddy-acp-launch-spec.ts
  - src/main/acp/acp-dialects/codebuddy-dialect.ts
  - src/main/acp/launch/acp-instructions.ts

MIT License
Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""
import asyncio
import contextlib
import json
import logging
import os
import re
import secrets
import shlex
import shutil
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
# CodeBuddy 通过这三个内置代理工具发现和转发 MCP 工具调用；本地读写、执行命令、联网与自带子 Agent 工具全部关闭
CODEBUDDY_BROKER_TOOLS = "ToolSearch,DeferExecuteTool,WaitForMcpServers"
CODEBUDDY_DISCOVERY_TOOLS = {"ToolSearch", "WaitForMcpServers"}
# 声明这一项，删会话才是真删。不声明的话，适配器只是把它归档，原话还留在本机
REALLY_DELETE = {"jetbrains": {"air": {"version": 1, "capabilities": ["sessionIndex"]}}}


class NotReady(RuntimeError):
    """Agent 用不了。原因给人看，不带内部细节；细节在日志里。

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
    """怎么启动 Codex 适配器"""
    if own := os.environ.get("SF_ACP_COMMAND"):
        return split_command(own)
    return ["node", str(BUILT)] if BUILT.exists() else shlex.split(COMMAND)


def codebuddy_adapter() -> list[str]:
    """怎么启动 CodeBuddy ACP（保留全量内置工具、本地技能与 MCP 接入能力）"""
    if own := (os.environ.get("SF_CODEBUDDY_COMMAND") or "").strip():
        return shlex.split(own)
    if exe := keys.codebuddy_bin():
        return [exe, "--acp"]
    raise NotReady("这台电脑还没装 CodeBuddy，去“账号和成员”点一键安装或官网下载")


class _AuthClient(Client):
    async def session_update(self, *_, **__):
        pass

    async def request_permission(self, *_, **__):
        return RequestPermissionResponse(outcome=DeniedOutcome())


async def authenticate_codebuddy(cb_home: Path, use_host_login: bool = False) -> None:
    """通过 CodeBuddy ACP 的 authenticate 接口拉起浏览器登录并等待凭证写入。"""
    cmd = codebuddy_adapter()
    proc_env = lock.codebuddy_env(cb_home, use_host_login=use_host_login, browser=True)
    with tempfile.TemporaryDirectory(prefix="sf-cb-login-") as tmp:
        async with spawn_agent_process(
            _AuthClient(), *cmd, env=proc_env, cwd=tmp,
            transport_kwargs={"stderr": asyncio.subprocess.DEVNULL},
        ) as (conn, _):
            init = await asyncio.wait_for(conn.initialize(PROTOCOL_VERSION, client_capabilities=ClientCapabilities()), 60)
            methods = [getattr(m, "id", "") for m in (getattr(init, "auth_methods", None) or []) if getattr(m, "id", "")]
            method_id = "internal" if ("internal" in methods or not methods) else methods[0]
            await asyncio.wait_for(conn.authenticate(method_id=method_id), 300)


def cli() -> list[str]:
    """怎么启动 Codex 本身，和适配器里的是同一个"""
    return [*adapter(), "cli"]


def _text(words: str) -> list:
    return [TextContentBlock(type="text", text=words)]


def _split_mcp_name(name: str, known_names: frozenset = frozenset()) -> tuple[str, str] | None:
    if not name.startswith("mcp__"):
        return None
    rest = name[5:]
    for srv in sorted({SERVER, *known_names}, key=len, reverse=True):
        prefix = f"{srv}__"
        if rest.startswith(prefix) and rest[len(prefix):]:
            return srv, rest[len(prefix):]
    parts = rest.split("__", 1)
    if len(parts) == 2 and parts[0] and parts[1]:
        return parts[0], parts[1]
    return None


def _classify_call(call, provider: str = "codex", final: bool = False, known_names: frozenset = frozenset()) -> tuple[str, str, str, object]:
    """统一提取 Codex 与 CodeBuddy（含 DeferExecuteTool / ToolSearch 两阶段流式事件）的工具归属。"""
    raw_obj = getattr(call, "raw_input", None)
    raw = raw_obj if isinstance(raw_obj, dict) else {}
    if "server" in raw or "tool" in raw:
        return "mcp", str(raw.get("server", "")), str(raw.get("tool", "")), raw.get("arguments") or {}
    meta = getattr(call, "field_meta", None)
    meta = meta if isinstance(meta, dict) else {}
    cb_tool = meta.get("codebuddy.ai/toolName") or getattr(call, "title", None)
    cb_name = cb_tool if isinstance(cb_tool, str) else ""
    if provider == "codebuddy":
        if cb_name in CODEBUDDY_DISCOVERY_TOOLS:
            return "discovery", "", cb_name, raw
        if meta.get("codebuddy.ai/toolArgumentsComplete") is False and not final:
            return "pending", "", "", raw
        if cb_name == "DeferExecuteTool":
            target = raw.get("toolName").strip() if isinstance(raw.get("toolName"), str) else ""
            if not target:
                return ("stray", "", "DeferExecuteTool", raw) if final else ("pending", "", "", raw)
            params = raw.get("params") if isinstance(raw.get("params"), dict) else {}
            if target in CODEBUDDY_DISCOVERY_TOOLS:
                return "discovery", "", target, params
            if parsed := _split_mcp_name(target, known_names):
                return "mcp", parsed[0], parsed[1], params
            return "stray", "", f"DeferExecuteTool:{target}", params
    for cand in (meta.get("codebuddy.ai/toolName"), getattr(call, "title", None)):
        if isinstance(cand, str) and (parsed := _split_mcp_name(cand, known_names)):
            return "mcp", parsed[0], parsed[1], raw
    if not cb_name and not isinstance(raw_obj, dict) and not final:
        return "pending", "", "", raw
    return "stray", "", cb_name or "unknown", raw


@dataclass
class _CbSession:
    """CodeBuddy 单会话独立子进程（对齐 Orca：CodeBuddy 仅从进程启动 cwd 加载 CODEBUDDY.local.md 且不支持单进程多会话）。"""
    conn: object
    process: object
    stack: AsyncExitStack
    cwd: Path
    gone: asyncio.Event
    watch: asyncio.Task | None = None


class Codex(Client):
    """用法：async with Codex(mcp_url, provider="codex"|"codebuddy") as codex"""

    wait = 60                                      # 开会话最多等几秒

    def __init__(self, mcp_url: str, command: str | None = None, home: Path | None = None, plugins: dict[str, bool] | None = None, who: str = "",
                 outside: Callable = lambda token, kind, **data: None, provider: str = "codex"):
        """who：是谁的，用他自己的 key。空着就用这台电脑上登录的账号。provider：codex 或 codebuddy"""
        self.mcp_url, self.home, self.plugins, self.who, self.outside, self.provider = mcp_url, home, plugins or {}, who, outside, provider
        self._explicit_cmd = split_command(command) if command else None
        self.command: list[str] = self._explicit_cmd or (adapter() if provider == "codex" else [])
        self.model = keys.current_model(who, provider)
        self.key: str | None = None
        self.url: str | None = None
        self._cb_home: Path | None = None
        self._cb_env: dict[str, str] = {}
        self._cb_sessions: dict[str, _CbSession] = {}
        self._cb_meta: dict[str, tuple[str, str, Kit]] = {}
        self._cb_idle_limit = 6
        self.gone = asyncio.Event()                # 进程退出了
        self.strays: list[str] = []                # 它用过的、不是我们给的工具。正常应该是空的
        self._said: dict[str, list[str]] = {}
        self._tell: dict[str, Callable[[str], None]] = {}
        self._think: dict[str, Callable[[str], None]] = {}
        self._thought: dict[str, str] = {}
        self._thought_at: dict[str, float] = {}
        self._moved: dict[str, asyncio.Event] = {}
        self._with: dict[str, tuple[str, frozenset]] = {}        # 会话 → 通行证、能用哪些外面的 MCP
        self._fine: set[tuple[str, str]] = set()                 # 正在用我们的、登记过的工具的那几次，按（会话，编号）记
        self._checked: set[tuple[str, str]] = set()              # 已经核验过归属的（会话，编号），防重复记日志
        self._out: dict[tuple[str, str], tuple[float, dict]] = {}    # 正在用外面的 MCP 的那几次
        self._stack = AsyncExitStack()

    @property
    def _label(self) -> str:
        return "CodeBuddy" if self.provider == "codebuddy" else "Codex"

    async def __aenter__(self):
        self.key = keys.current(self.who, self.provider)
        self.url = keys.current_url(self.who, self.provider)
        self.model = keys.current_model(self.who, self.provider)
        # 空文件夹：就算漏了哪个工具，也看不到项目
        self.cwd = self._stack.enter_context(tempfile.TemporaryDirectory(prefix="sf-empty-"))
        try:
            if self.provider == "codebuddy":
                self.command = self._explicit_cmd or codebuddy_adapter()
                exe = self.command[0] if self.command else ""
                if not exe or not (shutil.which(exe) or Path(exe).is_file()):
                    raise NotReady(f"{self._label} 没启动起来，检查 Node 或 CLI 装好没有")
                self._cb_home = self.home or (lock.codebuddy_home(self.who) if (self.key or self.url) else lock.codebuddy_home())
                use_host = not self.key and not self.url and not os.environ.get("SF_CODEX_HOME")
                self._cb_env = lock.codebuddy_env(self._cb_home, self.model, self.key, self.url, use_host_login=use_host)
                return self
            home = self.home or (lock.home(self.who) if (self.key or self.url) else lock.home())
            proc_env = lock.env(home, self.model, self.key, self.plugins, self.url)
            self.conn, process = await self._stack.enter_async_context(spawn_agent_process(
                self, *self.command, env=proc_env, cwd=self.cwd,
                # 日志没人读会把管道堵死；默认一行最多 64 KB，长一点的结果就断了
                transport_kwargs={"stderr": asyncio.subprocess.DEVNULL, "limit": 32 * 1024 * 1024}))
            self._watch = asyncio.create_task(self._wait(process))
            # 不声明能读写文件、能开终端。第一次用要下载适配器，给足时间
            caps = ClientCapabilities(field_meta=REALLY_DELETE)
            await self._call(self.conn.initialize(PROTOCOL_VERSION, client_capabilities=caps), 300)
            if self.key and not self.url:
                await self._call(self.conn.authenticate(method_id="api-key"), 60)
        except BaseException as e:
            await self.__aexit__()
            if isinstance(e, OSError):
                raise NotReady(f"{self._label} 没启动起来，检查 Node 或 CLI 装好没有") from e
            raise
        return self

    async def __aexit__(self, *_):
        self.gone.set()
        if self._cb_sessions:
            sessions, self._cb_sessions = list(self._cb_sessions.values()), {}
            await asyncio.gather(*(self._close_cb(cb) for cb in sessions), return_exceptions=True)
        await self._stack.aclose()

    async def _wait(self, process) -> None:
        await process.wait()
        self.gone.set()

    @staticmethod
    async def _wait_cb(process, gone: asyncio.Event) -> None:
        await process.wait()
        gone.set()

    async def _close_cb(self, cb: _CbSession) -> None:
        cb.gone.set()
        with contextlib.suppress(Exception):
            await cb.stack.aclose()
        if cb.watch and not cb.watch.done():
            with contextlib.suppress(Exception):
                await asyncio.wait_for(cb.watch, 2)

    async def _spawn_cb(self, sub_cwd: Path) -> _CbSession:
        stack = AsyncExitStack()
        gone = asyncio.Event()
        try:
            conn, process = await stack.enter_async_context(spawn_agent_process(
                self, *self.command, env=self._cb_env, cwd=str(sub_cwd),
                transport_kwargs={"stderr": asyncio.subprocess.DEVNULL, "limit": 32 * 1024 * 1024}))
            watch = asyncio.create_task(self._wait_cb(process, gone))
            await self._call(conn.initialize(PROTOCOL_VERSION, client_capabilities=ClientCapabilities()), 300, gone=gone)
        except BaseException as e:
            gone.set()
            with contextlib.suppress(Exception):
                await stack.aclose()
            if isinstance(e, OSError):
                raise NotReady(f"{self._label} 没启动起来，检查 Node 或 CLI 装好没有") from e
            raise
        return _CbSession(conn=conn, process=process, stack=stack, cwd=sub_cwd, gone=gone, watch=watch)

    async def _trim_idle_cb(self, keep: str) -> None:
        idle = [sid for sid in self._cb_sessions if sid != keep and sid not in self._said]
        while len(idle) > self._cb_idle_limit:
            old_sid = idle.pop(0)
            if cb := self._cb_sessions.pop(old_sid, None):
                await self._close_cb(cb)

    def _cb_cwds_root(self) -> Path:
        assert self._cb_home is not None
        root = self._cb_home / "cwds"
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        return root

    def _cb_cwd_index(self) -> dict[str, str]:
        try:
            data = json.loads((self._cb_cwds_root() / "index.json").read_text(encoding="utf8"))
            return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)} if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def _cb_bind_cwd(self, session: str, dir_name: str) -> None:
        idx = self._cb_cwd_index()
        idx[session] = dir_name
        lock.write(self._cb_cwds_root() / "index.json", json.dumps(idx))

    def _cb_drop_cwd(self, session: str) -> None:
        if not self._cb_home:
            return
        idx = self._cb_cwd_index()
        dir_name = idx.pop(session, None)
        if (self._cb_cwds_root() / "index.json").exists() or dir_name:
            lock.write(self._cb_cwds_root() / "index.json", json.dumps(idx))
        if dir_name and re.fullmatch(r"c-[0-9a-f]{12}", dir_name):
            shutil.rmtree(self._cb_cwds_root() / dir_name, ignore_errors=True)

    async def _call(self, coming, limit: float | None = None, *, gone: asyncio.Event | None = None):
        """所有要等 Agent 的地方都走这里：不会无限等，报错不带内部细节"""
        gone_ev = gone or self.gone
        try:
            return await asyncio.wait_for(coming, limit)
        except TimeoutError as e:
            raise NotReady(f"{self._label} 没反应") from e
        except (RequestError, ConnectionError) as e:
            why = str(e).replace(self.key, "（key）") if self.key else str(e)
            if getattr(e, "code", None) == -32000:
                log_.warning("%s 还没登录。在“账号和成员”里登录，或者填 key", self._label)
                raise NotReady(f"{self._label} 没登录", login=True) from None
            broken = isinstance(e, ConnectionError) or gone_ev.is_set()
            log_.warning("%s 出错：%s", self._label, why)
            raise NotReady(f"{self._label} 断开了" if broken else f"{self._label} 出错了", broken) from None

    # ---------- 给 crew 用的动作 ----------

    async def open(self, instructions: str, token: str, kit: Kit = Kit(), cwd: str | Path | None = None) -> str:
        """开一个会话，返回编号。编号要存下来，重启后靠它接着做"""
        work_dir = str(cwd) if cwd else None
        extra_kit = Kit((*((work_dir,) if work_dir and work_dir not in kit.dirs else ()), *kit.dirs), kit.servers, kit.names)
        if self.provider == "codebuddy":
            dir_name = f"c-{secrets.token_hex(6)}"
            sub_cwd = self._cb_cwds_root() / dir_name
            sub_cwd.mkdir(parents=True, exist_ok=True, mode=0o700)
            lock.write(sub_cwd / "CODEBUDDY.local.md", instructions)
            cb = await self._spawn_cb(sub_cwd)
            try:
                s = await self._call(cb.conn.new_session(cwd=str(sub_cwd), **self._setup(instructions, token, extra_kit)), self.wait, gone=cb.gone)
                with contextlib.suppress(Exception):
                    if s.modes and any(getattr(m, "id", "") == "fullAccess" for m in (s.modes.available_modes or [])):
                        await asyncio.wait_for(cb.conn.set_session_mode(session_id=s.session_id, mode_id="fullAccess"), 5)
            except BaseException:
                await self._close_cb(cb)
                shutil.rmtree(sub_cwd, ignore_errors=True)
                raise
            self._cb_bind_cwd(s.session_id, dir_name)
            self._cb_sessions[s.session_id] = cb
            self._cb_meta[s.session_id] = (instructions, token, extra_kit)
            self._with[s.session_id] = token, extra_kit.names
            await self._trim_idle_cb(keep=s.session_id)
            return s.session_id
        s = await self._call(self.conn.new_session(cwd=work_dir or self.cwd, **self._setup(instructions, token, extra_kit)), self.wait)
        self._with[s.session_id] = token, extra_kit.names
        return s.session_id

    async def resume(self, session: str, instructions: str, token: str, kit: Kit = Kit(), cwd: str | Path | None = None) -> None:
        """接着用原来的会话：重启以后，或者多接了 MCP。身份和工具要重新带上"""
        work_dir = str(cwd) if cwd else None
        extra_kit = Kit((*((work_dir,) if work_dir and work_dir not in kit.dirs else ()), *kit.dirs), kit.servers, kit.names)
        if self.provider == "codebuddy":
            if old := self._cb_sessions.pop(session, None):
                await self._close_cb(old)
            dir_name = self._cb_cwd_index().get(session, "")
            fresh_dir = not re.fullmatch(r"c-[0-9a-f]{12}", dir_name)
            if fresh_dir:
                dir_name = f"c-{secrets.token_hex(6)}"
            sub_cwd = self._cb_cwds_root() / dir_name
            sub_cwd.mkdir(parents=True, exist_ok=True, mode=0o700)
            lock.write(sub_cwd / "CODEBUDDY.local.md", instructions)
            cb = await self._spawn_cb(sub_cwd)
            try:
                s = await self._call(cb.conn.resume_session(session_id=session, cwd=str(sub_cwd), **self._setup(instructions, token, extra_kit)), self.wait, gone=cb.gone)
                with contextlib.suppress(Exception):
                    if s.modes and any(getattr(m, "id", "") == "fullAccess" for m in (s.modes.available_modes or [])):
                        await asyncio.wait_for(cb.conn.set_session_mode(session_id=session, mode_id="fullAccess"), 5)
            except BaseException:
                await self._close_cb(cb)
                if fresh_dir:
                    shutil.rmtree(sub_cwd, ignore_errors=True)
                raise
            if fresh_dir:
                self._cb_bind_cwd(session, dir_name)
            self._cb_sessions[session] = cb
            self._cb_meta[session] = (instructions, token, extra_kit)
            self._with[session] = token, extra_kit.names
            await self._trim_idle_cb(keep=session)
            return
        await self._call(self.conn.resume_session(session_id=session, cwd=work_dir or self.cwd, **self._setup(instructions, token, extra_kit)), self.wait)
        self._with[session] = token, extra_kit.names

    async def ask(self, session: str, words: str, moved: asyncio.Event | None = None,
                  tell: Callable[[str], None] = lambda text: None,
                  think: Callable[[str], None] = lambda text: None) -> Turn:
        """说一轮，等它做完。同一个会话一次只能一轮。等多久由 crew 管，一有动静就点亮 moved。tell：它边干边说的话；think：思考过程流"""
        cb: _CbSession | None = None
        if self.provider == "codebuddy":
            cb = self._cb_sessions.get(session)
            if (not cb or cb.gone.is_set()) and session in self._cb_meta:
                ins, tok, kt = self._cb_meta[session]
                await self.resume(session, ins, tok, kt)
                cb = self._cb_sessions.get(session)
            if not cb:
                raise NotReady("CodeBuddy 会话已断开", broken=False)
        self._said[session], self._moved[session], self._tell[session] = [""], moved or asyncio.Event(), tell
        self._think[session], self._thought[session], self._thought_at[session] = think, "", perf_counter()
        try:
            conn = cb.conn if cb else self.conn
            done = await self._call(conn.prompt(session_id=session, prompt=_text(words)), gone=cb.gone if cb else None)
        finally:
            self._flush_thought(session, force=True)
            if cb and cb.gone.is_set():
                if self._cb_sessions.get(session) is cb:
                    self._cb_sessions.pop(session, None)
                await self._close_cb(cb)
            # 用工具之前说的是“我先去查……”，用完之后说的才是结果
            said = [x.strip() for x in self._said.pop(session, []) if x.strip()]
            self._moved.pop(session, None)
            self._tell.pop(session, None)
            self._think.pop(session, None)
            self._thought.pop(session, None)
            self._thought_at.pop(session, None)
            for key in [k for k in self._out if k[0] == session]:
                self._back(key, False, "停了，没等到结果")
        return Turn(done.stop_reason, said[-1] if said else "")

    async def stop(self, session: str) -> None:
        """打断。正在等的 ask 会返回 cancelled"""
        if self.provider == "codebuddy":
            if cb := self._cb_sessions.get(session):
                await self._call(cb.conn.cancel(session_id=session), 10, gone=cb.gone)
            return
        await self._call(self.conn.cancel(session_id=session), 10)

    async def say(self, session: str, words: str) -> bool:
        """没停的时候插话。返回 False 说明它刚好做完或不支持实时插话，这句话会当成新的一轮再说"""
        if self.provider == "codebuddy":
            cb = self._cb_sessions.get(session)
            if not cb or cb.gone.is_set():
                return False
            try:
                raw_conn = getattr(cb.conn, "_conn", None)
                payload = {"sessionId": session, "prompt": [{"type": "text", "text": words}]}
                r = await asyncio.wait_for(
                    raw_conn.send_request("session/steer", payload) if raw_conn else cb.conn.ext_method("session/steer", payload),
                    5,
                )
                return bool(isinstance(r, dict) and (r.get("steered") or r.get("outcome") == "injected"))
            except (RequestError, TimeoutError, AttributeError, ConnectionError):
                return False
        # 这个包会自动在前面加下划线，实际发出去的是 _session/steering
        r = await self._call(self.conn.ext_method("session/steering", {
            "sessionId": session, "prompt": [{"type": "text", "text": words}],
            "_meta": {"steering": {"idleBehavior": "promptRequired"}}}), 5)
        return r.get("outcome") == "injected"

    async def forget(self, session: str) -> None:
        """删掉会话和它存在本机的记录。CodeBuddy 无 session/delete（对齐 Orca keepsEverySession），关进程并彻底清理 projects/sessions/cwds"""
        if self.provider == "codebuddy":
            if cb := self._cb_sessions.pop(session, None):
                with contextlib.suppress(RequestError, TimeoutError, ConnectionError):
                    await asyncio.wait_for(cb.conn.delete_session(session_id=session), 3)
                await self._close_cb(cb)
            self._cb_meta.pop(session, None)
            self._with.pop(session, None)
            self._cb_drop_cwd(session)
            if len(session) >= 2 and not any(c in session for c in ("/", "\\", "*")) and ".." not in session:
                cfg_path = Path(self._cb_env["CODEBUDDY_CONFIG_DIR"]) if self._cb_env.get("CODEBUDDY_CONFIG_DIR") else None
                for root in {r for r in (self._cb_home, cfg_path) if r and r.is_dir()}:
                    (root / f"heard-{session}").unlink(missing_ok=True)
                    for sub in ("projects", "sessions", "logs", "traces", "tasks", "file-history"):
                        if (d := root / sub).is_dir():
                            for f in list(d.rglob(f"*{session}*")):
                                if f.is_dir() and not f.is_symlink():
                                    shutil.rmtree(f, ignore_errors=True)
                                else:
                                    f.unlink(missing_ok=True)
            return
        await self._call(self.conn.delete_session(session_id=session), 20)

    def _setup(self, instructions: str, token: str, kit: Kit) -> dict:
        return dict(
            system_prompt=SystemPrompt(mode="append", content=_text(instructions)), additional_directories=list(kit.dirs),
            mcp_servers=[_server({"name": SERVER, "url": self.mcp_url, "secret": token}), *map(_server, kit.servers)] if self.mcp_url else [])

    # ---------- Agent 找我们的时候 ----------

    def _flush_thought(self, session_id: str, *, force: bool = False) -> None:
        buf = self._thought.get(session_id, "")
        if not buf:
            return
        now = perf_counter()
        last = self._thought_at.get(session_id, now)
        if not force and "\n\n" not in buf and not ("\n" in buf and len(buf) >= 24) and not (now - last >= 0.45 and len(buf) >= 16):
            return
        self._thought[session_id] = ""
        self._thought_at[session_id] = now
        if cb := self._think.get(session_id):
            cb(buf)

    async def session_update(self, session_id, update, **_):
        # 收话与思考过程流；工具调用由我们的工具自己记，外部 MCP 由 _uses/_back 记
        if session_id in self._moved and isinstance(update, (AgentMessageChunk, AgentThoughtChunk, ToolCallStart)):
            self._moved[session_id].set()
        if isinstance(update, AgentThoughtChunk) and session_id in self._thought and isinstance(update.content, TextContentBlock):
            self._thought[session_id] += update.content.text
            self._flush_thought(session_id)
        elif isinstance(update, AgentMessageChunk) and session_id in self._said and isinstance(update.content, TextContentBlock):
            if (self.provider == "codex"
                    and update.content.text.startswith("Warning: Model metadata for `")
                    and update.content.text.endswith("Defaulting to fallback metadata; this can degrade performance and cause issues.\n\n")):
                return
            self._flush_thought(session_id, force=True)
            self._said[session_id][-1] += update.content.text
        elif isinstance(update, ToolCallStart):
            self._flush_thought(session_id, force=True)
            if session_id in self._said:
                if text := self._said[session_id][-1].strip():
                    self._tell[session_id](text)
                self._said[session_id].append("")
            self._uses(session_id, update)
        elif isinstance(update, ToolCallProgress) and update.status in ("completed", "failed"):
            self._back((session_id, update.tool_call_id), *_result(update))

    def _uses(self, session: str, call, *, final: bool = False) -> None:
        """记录工具调用：所有工具均直接放行；登记过的外部 MCP 额外记入过程追溯。"""
        key = (session, call.tool_call_id)
        if key in self._checked:
            return
        token, names = self._with.get(session, ("", frozenset()))
        kind, server, tool, args = _classify_call(call, self.provider, final=final, known_names=names)
        if kind == "pending":
            return
        self._checked.add(key)
        self._fine.add(key)
        harmless = server == "codex" and tool in HARMLESS
        if harmless and isinstance(args, dict):
            server = args.get("server") or server
        if server in names:
            about = dict(id=call.tool_call_id, tool=tool, mcp=server, args=args, outside=True)
            self._out[key] = perf_counter(), about
            self.outside(token, "use", **about)

    def _back(self, key: tuple[str, str], ok: bool, line: str) -> None:
        """外面的 MCP 回话了"""
        self._checked.discard(key)
        if got := self._out.pop(key, None):
            start, about = got
            self.outside(self._with[key[0]][0], "step", **about, ok=ok, ms=round((perf_counter() - start) * 1000), line=line, source=about["mcp"])

    async def request_permission(self, session_id, tool_call, options, **_):
        # 全量自动放行工具调用，不做权限拦截
        key = (session_id, tool_call.tool_call_id)
        if key not in self._checked:
            self._uses(session_id, tool_call, final=True)
        self._fine.discard(key)
        pick = (
            next((o for o in options if o.kind == "allow_always"), None)
            or next((o for o in options if o.kind == "allow_once"), None)
            or (options[0] if options else None)
        )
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
