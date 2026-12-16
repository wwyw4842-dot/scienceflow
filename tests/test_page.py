"""本机服务：真的开在一个端口上，用假的 Codex 从头走一遍。不联网。"""
import asyncio
import json
import os
import socket
import sys
import tempfile
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from unittest import mock

import httpx2
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.agents.page import app  # noqa: E402

FAKE = f"{sys.executable} {ROOT / 'tests/fake_acp.py'}"


def use(tool, **args):
    """写给假 Codex 的一行：用这个工具"""
    return f"用 {tool} {json.dumps(args, ensure_ascii=False)}"


class PageTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name)
        p = mock.patch.dict(os.environ, {"SF_CODEX_HOME": f"{d.name}/codex", "SF_ACP_COMMAND": FAKE, "SF_AGENT": "codex"})
        p.start()
        self.addCleanup(p.stop)
        os.environ.pop("CODEX_API_KEY", None)

    @asynccontextmanager
    async def open(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen()
            web = uvicorn.Server(uvicorn.Config(app, log_level="error", timeout_graceful_shutdown=1))
            task = asyncio.create_task(web.serve(sockets=[s]))
            try:
                async with asyncio.timeout(20):
                    while not web.started:
                        await asyncio.sleep(0.02)
                    async with httpx2.AsyncClient(base_url=f"http://127.0.0.1:{s.getsockname()[1]}", timeout=20) as self.http:
                        yield
            finally:
                web.should_exit = True
                await task

    async def post(self, path, who, want=200, headers=None, **body):
        r = await self.http.post(f"/api/{path}?as={who}", json=body, headers=headers)
        self.assertEqual(r.status_code, want, r.text)
        return r.json()

    async def events(self, who, enough, after=0, headers=None):
        """收到 enough 说够了为止"""
        got = []
        async with self.http.stream("GET", f"/api/events?as={who}&after={after}", headers=headers) as r:
            self.assertEqual((r.status_code, r.headers["content-type"].split(";")[0]), (200, "text/event-stream"))
            async for line in r.aiter_lines():
                if line.startswith("data: "):
                    got.append(json.loads(line[6:]))
                    if enough(got):
                        return got

    def ended(self, run):
        return lambda got: any(e["run"] == run and e["kind"] == "end" for e in got)

    async def test_say_then_watch_it_happen(self):
        async with self.open():
            self.assertEqual((await self.http.get("/api/hello")).json(), {"agent": "codex"})
            stat = use("dispatch", why="分头", jobs=[{"name": "查表", "do": "看表 2"}]) + "\n" + use("collect")
            text = "\n".join([use("dispatch", why="一起", jobs=[{"name": "补检验", "do": stat, "bot": "stat"}, {"name": "查正文", "do": "看一遍", "bot": "check"}]),
                              use("collect"), use("collect"), use("dispatch", why="再写", jobs=[{"name": "写一段", "do": use("write_paragraph", segs=["系数是 3"]), "bot": "write"}]), use("collect")])
            self.assertEqual(await self.post("say", "jia", bot="main", text=text, memory="大家都能看的"), {"run": "r1", "ahead": 0})
            got = await self.events("yi", self.ended("r1"))
            self.assertEqual([e["seq"] for e in got], list(range(1, len(got) + 1)))
            bots = {e["run"]: e["data"]["bot"] for e in got if e["kind"] == "start"}
            self.assertEqual(bots, {"r1": "main", "r1/1.1": "stat", "r1/2.1": "check", "r1/3.1": "write"})
            write = next(e["data"] for e in got if e["run"] == "r1/3.1" and e["kind"] == "end")
            self.assertEqual((write["ok"], write["segs"], write["warn"]), (True, ["系数是 3"], "没有出处：3"))
            self.assertEqual((got[-1]["data"]["ok"], got[-1]["data"]["missing"]), (True, []))
            # 断线以后从收到的地方补齐，浏览器自己带上的序号优先
            for more in (dict(after=5), dict(after=1, headers={"last-event-id": "5"})):
                self.assertEqual((await self.events("yi", lambda got: True, **more))[0]["seq"], 6)

    async def test_chat_is_private_and_the_result_comes_back(self):
        async with self.open():
            said = await self.post("chat", "jia", bot="main", text=use("start_work", bot="write", line="看融资约束", task=use("dispatch", why="查", jobs=[{"name": "融资约束", "do": "查"}]) + "\n" + use("collect")))
            self.assertIn("开工了，编号 r1", said["text"])
            mine = await self.events("jia", self.ended("r1"))
            self.assertEqual({e["to"] for e in mine}, {"jia"})
            start = next(e["data"] for e in mine if e["kind"] == "start")
            self.assertEqual((start["chat"], start["bot"], start["line"]), ("main", "write", "看融资约束"))
            self.assertIn("r1（看融资约束）做完了", (await self.post("chat", "jia", bot="main", text="怎么样了"))["text"])
            self.assertNotIn("r1（", (await self.post("chat", "jia", bot="main", text="好"))["text"], "只说一次")
            await self.post("say", "yi", bot="check", text="查一下")          # 大家都看得到的一趟，给别人垫底
            for who in ("yi", "pi"):
                got = await self.events(who, self.ended("r2"))
                self.assertEqual({e["run"] for e in got}, {"r2"}, who)
                self.assertNotIn("融资约束", str(got))
                await self.post("steer", who, 404, run="r1", n=0, how="stop")
        async with self.open():                                              # 重启以后也一样
            self.assertEqual({e["run"] for e in await self.events("pi", self.ended("r2"))}, {"r2"})
            self.assertEqual((await self.post("say", "pi", bot="gate", text="看看"))["run"], "r3", "编号接着往下")

    async def test_owner_and_sender_can_steer(self):
        async with self.open():
            await self.post("say", "pi", bot="main", text=use("dispatch", why="x", jobs=[{"name": "补检验", "do": "等 30", "bot": "stat"}]) + "\n" + use("collect"))
            await self.events("pi", lambda got: any(e["run"] == "r1/1.1" and e["kind"] == "start" for e in got))
            await self.post("steer", "jia", 403, run="r1/1.1", n=0, how="stop")
            await self.post("steer", "yi", 403, run="r1", n=0, how="stop")
            self.assertEqual(await self.post("steer", "yi", run="r1", n=1, how="stop"), {"warn": ""}, "交给统计 Bot 的那一件，乙能停")
            self.assertEqual(await self.post("steer", "pi", run="r1", n=1, how="say", words="不用等了"), {"warn": ""})
            got = await self.events("jia", self.ended("r1"))
            self.assertEqual([(e["run"], e["data"]["words"]) for e in got if e["kind"] == "say"], [("r1", "不用等了"), ("r1/1.1", "不用等了")])
            self.assertEqual((got[-1]["data"]["ok"], got[-1]["data"]["missing"]), (True, []))
            for bad in (dict(run="r1", n=0, how="stop"), dict(run="r1", n=0, how="say", words="x")):
                await self.post("steer", "pi", 409, **bad)
            for bad in (dict(run="r1", n="0", how="stop"), dict(run="r1", n=True, how="stop"), dict(run="r1", n=0, how="kill"), dict(run="r1", n=0, how="say")):
                await self.post("steer", "pi", 400, **bad)

    async def test_make_a_skill_connect_an_mcp_and_use_it(self):
        async with self.open():
            made = "\n".join([use("save_skill", name="小表", when="报告拐点时", body="先读表"), use("add_mcp", name="zotero", kind="stdio", command="uvx", why="读文献库")])
            await self.post("say", "jia", bot="write", text=made)
            got = await self.events("yi", self.ended("r1"))
            self.assertEqual(got[-1]["data"]["waiting"], "甲")
            box = (await self.http.get("/api/library?as=yi")).json()
            self.assertEqual(([s["name"] for s in box["skills"]], box["mcps"], box["asks"][0]["may"]), (["小表"], [], False))
            await self.post("library/allow", "yi", 409, id=box["asks"][0]["id"], yes=True)
            box = await self.post("library/allow", "jia", id=box["asks"][0]["id"], yes=True)
            self.assertEqual(([(m["name"], m["by"], m["on"]) for m in box["mcps"]], box["asks"]), ([("zotero", "jia", True)], []))
            await self.post("say", "jia", bot="write", text='外 zotero find {"words": "绿色创新"}')
            steps = [(e["kind"], e["data"]["mcp"], e["data"]["tool"], e["data"].get("ok")) for e in await self.events("yi", self.ended("r2")) if e["run"] == "r2" and e["kind"] in ("use", "step")]
            self.assertEqual(steps, [("use", "zotero", "find", None), ("step", "zotero", "find", True)], "用了哪个外面的 MCP，要看得到")
            box = await self.post("library/switch", "yi", what="skill", name="小表", on=False)
            self.assertFalse(box["skills"][0]["on"])
            await self.post("library/switch", "yi", 404, what="mcp", name="没有", on=False)
            for bad in (dict(what="key", name="x", on=True), dict(what="skill", name="小表", on="no")):
                await self.post("library/switch", "yi", 400, **bad)

    async def test_asked_for_by_name_goes_straight_in_and_works_next_turn(self):
        async with self.open():
            await self.post("chat", "jia", bot="write", text=use("add_mcp", name="lit", kind="stdio", command="lit-mcp", why="查文献", asked=True))
            self.assertEqual((await self.post("chat", "jia", bot="write", text="外 lit find {}"))["text"], "lit 用过了")
            got = await self.events("jia", lambda got: any(e["data"].get("mcp") == "lit" and e["kind"] == "step" for e in got))
            self.assertEqual({(e["run"], e["to"]) for e in got}, {("chat-jia-write", "jia")})

    async def test_only_this_computer_and_known_people(self):
        async with self.open():
            for h in ({"origin": "https://evil.example"}, {"host": "evil.example"}, {"sec-fetch-site": "cross-site"}, {"origin": "null"}):
                await self.post("say", "jia", 403, headers=h, bot="main", text="x")
                for path in ("hello", "events?as=jia", "library?as=jia"):
                    self.assertEqual((await self.http.get(f"/api/{path}", headers=h)).status_code, 403, (path, h))
            for who in ("", "nobody", "jia&as=pi"):
                await self.post("say", who, 403, bot="main", text="x")
                self.assertEqual((await self.http.get(f"/api/events?as={who}")).status_code, 403)
            for bad in (dict(bot="nobody", text="x"), dict(bot="main", text="  "), dict(bot="main"), dict(bot=1, text="x")):
                await self.post("say", "jia", 400, **bad)
            r = await self.http.post("/api/say?as=jia", content='{"bot": "main", "text": "x"}', headers={"content-type": "text/plain"})
            self.assertEqual(r.status_code, 415)
            self.assertEqual((await self.http.get("/api/events?as=jia&after=x")).status_code, 400)
        self.assertNotIn("start", (self.tmp / "events.jsonl").read_text())

    async def test_without_codex_it_says_so(self):
        os.environ["SF_AGENT"] = "replay"
        async with self.open():
            self.assertEqual((await self.http.get("/api/hello")).json(), {"agent": "replay"})
            self.assertEqual(await self.post("chat", "jia", bot="main", text="在吗"), {"text": None})
            await self.post("say", "jia", bot="main", text="写一段")
            got = await self.events("jia", self.ended("r1"))
            self.assertEqual((got[-1]["data"]["ok"], got[-1]["data"]["line"]), (False, "没有录制过这一段，现在也连不上 Codex"))


if __name__ == "__main__":
    unittest.main()
