"""假的 Codex 适配器，按说的话做不同的事。只给 test_agents.py 用。"""
import asyncio
import json
import os
import sys

from acp import PROTOCOL_VERSION, Agent, InitializeResponse, NewSessionResponse, PromptResponse, RequestError, run_agent
from acp.schema import (
    AgentMessageChunk, PermissionOption, ResumeSessionResponse, SessionMode, SessionModeState, TextContentBlock, ToolCallStart, ToolCallUpdate,
)

MODE = os.environ.get("INITIAL_AGENT_MODE") if "wrong-mode" not in sys.argv else "agent"


class Fake(Agent):
    def __init__(self):
        self.stopped, self.steered, self.busy = {}, {}, set()

    def on_connect(self, conn):
        self.conn = conn

    async def initialize(self, protocol_version, **_):
        return InitializeResponse(protocol_version=PROTOCOL_VERSION)

    async def new_session(self, cwd, mcp_servers=None, system_prompt=None, **_):
        if "no-login" in sys.argv:
            raise RequestError(-32000, "Authentication required")
        if "hang" in sys.argv:
            await asyncio.sleep(60)
        self.setup = {"cwd": os.listdir(cwd), "token": mcp_servers[0].headers[0].value, "prompt": system_prompt.content[0].text}
        sid = f"{os.getpid()}-{len(self.stopped) + 1}"
        self.stopped[sid], self.steered[sid] = asyncio.Event(), None
        modes = SessionModeState(current_mode_id=MODE, available_modes=[SessionMode(id=MODE, name=MODE)])
        return NewSessionResponse(session_id=sid, modes=modes)

    async def authenticate(self, method_id, **_):
        assert method_id == "api-key" and os.environ["CODEX_API_KEY"]

    async def delete_session(self, session_id, **_):
        if "busy" in sys.argv:
            raise RequestError(-32603, "busy")
        with open(os.path.join(os.environ["CODEX_HOME"], "deleted"), "a") as f:
            f.write(session_id + "\n")

    async def resume_session(self, session_id, cwd, **_):
        if "no-resume" in sys.argv:
            raise RequestError(-32002, "not found")
        self.stopped[session_id], self.steered[session_id] = asyncio.Event(), None
        return ResumeSessionResponse(modes=SessionModeState(current_mode_id=MODE, available_modes=[]))

    async def say(self, sid, words):
        await self.conn.session_update(session_id=sid, update=AgentMessageChunk(
            session_update="agent_message_chunk", content=TextContentBlock(type="text", text=words)))

    async def use(self, sid, server, tool, n):
        """用一个工具：先说开始用，再来问能不能用"""
        await self.conn.session_update(session_id=sid, update=ToolCallStart(
            session_update="tool_call", tool_call_id=n, title=f"{server}: {tool}", raw_input={"server": server, "tool": tool}))
        r = await self.conn.request_permission(session_id=sid, tool_call=ToolCallUpdate(tool_call_id=n), options=[
            PermissionOption(option_id="yes", name="Allow", kind="allow_once"), PermissionOption(option_id="no", name="No", kind="reject_once")])
        return getattr(r.outcome, "option_id", "cancelled")

    async def prompt(self, session_id, prompt, **_):
        words = prompt[0].text
        self.stopped[session_id].clear()
        self.busy.add(session_id)
        try:
            return PromptResponse(stop_reason=await self.act(session_id, words) or "end_turn")
        finally:
            self.busy.discard(session_id)

    async def act(self, sid, words):
        if words == "die":
            os._exit(3)
        if "oops" in words:
            raise RequestError(-32603, f"upstream said no to {os.environ.get('CODEX_API_KEY')} in /Users/someone")
        if words == "env":
            return await self.say(sid, json.dumps({k: v for k, v in os.environ.items()} | {"SETUP": self.setup}))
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
        return await self.say(sid, f"收到：{words}")

    async def cancel(self, session_id, **_):
        self.stopped[session_id].set()

    async def ext_method(self, method, params):
        assert method == "session/steering", method
        if params["sessionId"] not in self.busy:
            assert params["_meta"]["steering"]["idleBehavior"] == "promptRequired"
            return {"outcome": "promptRequired"}
        self.steered[params["sessionId"]] = params["prompt"][0]["text"]
        return {"outcome": "injected"}


if __name__ == "__main__":
    asyncio.run(run_agent(Fake()))
