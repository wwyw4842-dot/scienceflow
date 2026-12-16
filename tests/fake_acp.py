"""假的 Codex 适配器，按说的话做不同的事。测试和本机试跑用，不联网、不花额度。

话里可以写要它做什么，一行一件，按先后做：
    用 dispatch {"why": "…", "jobs": […]}     真的去调我们的工具
    外 lit find_paper {"words": "…"}          用一个外面的 MCP，先问能不能用
    等 2                                      干等两秒，能被打断
    说 我先想两条思路                         边干边说一句
只说“记得”两个字，就把这个会话里听过的原样说一遍，重启以后也记得
"""
import asyncio
import json
import os
import shutil
import sys
import urllib.request
from pathlib import Path

from acp import PROTOCOL_VERSION, Agent, InitializeResponse, NewSessionResponse, PromptResponse, RequestError, run_agent
from acp.schema import (
    AgentMessageChunk, PermissionOption, ResumeSessionResponse, SessionMode, SessionModeState, TextContentBlock, ToolCallProgress, ToolCallStart, ToolCallUpdate,
)

MODE = os.environ.get("INITIAL_AGENT_MODE") if "wrong-mode" not in sys.argv else "agent"


class Fake(Agent):
    def __init__(self):
        self.stopped, self.steered, self.busy, self.setups, self.count = {}, {}, set(), {}, 0

    def on_connect(self, conn):
        self.conn = conn

    async def initialize(self, protocol_version, **_):
        return InitializeResponse(protocol_version=PROTOCOL_VERSION)

    def set_up(self, sid, cwd, mcp_servers, system_prompt, additional_directories):
        self.stopped[sid], self.steered[sid] = asyncio.Event(), None
        ours, *more = mcp_servers
        self.setups[sid] = {
            "cwd": os.listdir(cwd), "token": ours.headers[0].value, "prompt": system_prompt.content[0].text, "url": ours.url, "dirs": additional_directories,
            "outside": [m.model_dump(by_alias=True, exclude_none=True) for m in more]}

    async def new_session(self, cwd, mcp_servers=None, system_prompt=None, additional_directories=None, **_):
        if "no-login" in sys.argv:
            raise RequestError(-32000, "Authentication required")
        if "hang" in sys.argv:
            await asyncio.sleep(60)
        sid = f"{os.getpid()}-{len(self.stopped) + 1}"
        self.set_up(sid, cwd, mcp_servers, system_prompt, additional_directories)
        modes = SessionModeState(current_mode_id=MODE, available_modes=[SessionMode(id=MODE, name=MODE)])
        return NewSessionResponse(session_id=sid, modes=modes)

    async def authenticate(self, method_id, **_):
        assert method_id == "api-key" and os.environ["CODEX_API_KEY"]

    async def delete_session(self, session_id, **_):
        if "busy" in sys.argv:
            raise RequestError(-32603, "busy")
        with open(os.path.join(os.environ["CODEX_HOME"], "deleted"), "a") as f:
            f.write(session_id + "\n")

    async def resume_session(self, session_id, cwd, mcp_servers=None, system_prompt=None, additional_directories=None, **_):
        if "no-resume" in sys.argv:
            raise RequestError(-32002, "not found")
        self.set_up(session_id, cwd, mcp_servers, system_prompt, additional_directories)
        return ResumeSessionResponse(modes=SessionModeState(current_mode_id=MODE, available_modes=[]))

    async def say(self, sid, words):
        await self.conn.session_update(session_id=sid, update=AgentMessageChunk(
            session_update="agent_message_chunk", content=TextContentBlock(type="text", text=words)))

    async def use(self, sid, server, tool, n, args=None):
        """用一个工具：先说开始用，再来问能不能用"""
        await self.conn.session_update(session_id=sid, update=ToolCallStart(
            session_update="tool_call", tool_call_id=n, title=f"{server}: {tool}", raw_input={"server": server, "tool": tool, "arguments": args or {}}))
        r = await self.conn.request_permission(session_id=sid, tool_call=ToolCallUpdate(tool_call_id=n), options=[
            PermissionOption(option_id="yes", name="Allow", kind="allow_once"), PermissionOption(option_id="no", name="No", kind="reject_once")])
        return getattr(r.outcome, "option_id", "cancelled")

    async def prompt(self, session_id, prompt, **_):
        words = prompt[0].text
        notes = Path(os.environ["CODEX_HOME"]) / f"heard-{session_id}"
        before = notes.read_text() if notes.exists() else ""
        notes.write_text(before + words + "\n")
        if words == "记得":
            words = f"听过 {before}"
        self.stopped[session_id].clear()
        self.busy.add(session_id)
        try:
            return PromptResponse(stop_reason=await self.act(session_id, words) or "end_turn")
        finally:
            self.busy.discard(session_id)

    async def act(self, sid, words):
        if words.startswith("听过 "):
            return await self.say(sid, words)
        if words == "die":
            os._exit(3)
        if "oops" in words:
            raise RequestError(-32603, f"upstream said no to {os.environ.get('CODEX_API_KEY')} in /Users/someone")
        if words == "env":
            return await self.say(sid, json.dumps({k: v for k, v in os.environ.items()} | {"SETUP": self.setups[sid]}))
        if words == "big":
            return await self.say(sid, "长" * 200_000)
        if words == "many":
            for i in range(200):
                await self.say(sid, f"{i},")
            return None
        if words == "tools":
            await self.say(sid, "我先去查……")
            ours, other = await self.use(sid, "scienceflow", "read_table", "a"), await self.use(sid, "shell", "exec", "b")
            return await self.say(sid, f"{ours} {other}")
        if words == "wait":
            while not self.stopped[sid].is_set() and self.steered[sid] is None:
                await asyncio.sleep(0.01)
            if self.stopped[sid].is_set():
                return "cancelled"
            return await self.say(sid, self.steered[sid])
        if todo := [line for line in words.splitlines() if line.startswith(("用 ", "外 ", "等 ", "说 "))]:
            for line in todo:
                doing = asyncio.create_task(self.do(sid, line))
                stop = asyncio.create_task(self.stopped[sid].wait())
                await asyncio.wait((doing, stop), return_when=asyncio.FIRST_COMPLETED)
                stop.cancel()
                if not doing.done():
                    doing.cancel()
                    return "cancelled"
                said = doing.result()
            return await self.say(sid, said)
        return await self.say(sid, f"收到：{words}")

    async def do(self, sid, line):
        what, rest = line.split(" ", 1)
        if what == "等":
            await asyncio.sleep(float(rest))
            return "等完了"
        if what == "说":
            await self.say(sid, rest)
            return ""
        if what == "用":
            tool, args = rest.split(" ", 1)
            self.count += 1
            await self.conn.session_update(session_id=sid, update=ToolCallStart(
                session_update="tool_call", tool_call_id=f"our-{self.count}", title=tool, raw_input={"server": "scienceflow", "tool": tool, "arguments": json.loads(args)}))
            return await asyncio.to_thread(self.call, self.setups[sid], tool, json.loads(args))
        server, tool, args = rest.split(" ", 2)
        self.count += 1
        if await self.use(sid, server, tool, f"out-{self.count}", json.loads(args)) != "yes":
            return f"{server} 不让用"
        await self.conn.session_update(session_id=sid, update=ToolCallProgress(
            session_update="tool_call_update", tool_call_id=f"out-{self.count}", status="failed" if tool == "broken" else "completed",
            raw_output={"result": {"content": [{"type": "text", "text": f"{tool} 查到了"}]}, "error": None}))
        return f"{server} 用过了"

    def call(self, setup, tool, args):
        ask = urllib.request.Request(setup["url"], json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": args}}).encode(), {
            "Authorization": setup["token"], "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
        with urllib.request.urlopen(ask, timeout=60) as r:
            return json.load(r)["result"]["content"][0]["text"]

    async def cancel(self, session_id, **_):
        self.stopped[session_id].set()

    async def ext_method(self, method, params):
        assert method == "session/steering", method
        if params["sessionId"] not in self.busy:
            assert params["_meta"]["steering"]["idleBehavior"] == "promptRequired"
            return {"outcome": "promptRequired"}
        self.steered[params["sessionId"]] = params["prompt"][0]["text"]
        return {"outcome": "injected"}


def plugin(*args):
    """假的 codex plugin：只从本机文件夹抄"""
    home = Path(os.environ["CODEX_HOME"])
    with (home / "plugin-calls").open("a") as f:
        f.write(" ".join(args) + "\n")
    match args:
        case ("marketplace", "add", source):
            (home / "shop").write_text(source)
            return {"marketplaceName": "shop"}
        case ("add", which):
            name, root = which.split("@")[0], Path((home / "shop").read_text())
            if not (root / name).is_dir():
                sys.exit(f"Error: plugin `{name}` was not found in marketplace `shop`")
            shutil.rmtree(home / "cache" / name, ignore_errors=True)
            shutil.copytree(root / name, home / "cache" / name, symlinks=True)
            return {"pluginId": which, "version": "0.1.0", "installedPath": str(home / "cache" / name)}
        case ("remove", which):
            return {"pluginId": which}


if __name__ == "__main__":
    if "cli" in sys.argv:
        print(json.dumps(plugin(*[a for a in sys.argv[sys.argv.index("cli") + 2:] if a != "--json"])))
    else:
        asyncio.run(run_agent(Fake()))
