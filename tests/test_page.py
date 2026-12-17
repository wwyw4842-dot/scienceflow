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
        (self.tmp / "codex").mkdir()
        (self.tmp / "codex/auth.json").write_text("{}")          # 当作登录过了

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

    async def test_bot_modules_and_preset_override_and_reset(self):
        async with self.open():
            made = await self.post(
                "bots", "jia",
                name="计量助手", job="跑统计和存表", mark="计",
                modules=["memory", "stats", "tables"], canWriteDraft=False, canSaveTable=True,
            )
            bid = made["id"]
            self.assertEqual(
                (made["bots"][0]["mark"], made["bots"][0]["modules"], made["bots"][0]["canWriteDraft"], made["bots"][0]["canSaveTable"]),
                ("计", ["memory", "stats", "tables"], False, True),
            )
            await self.post("chat", "jia", bot=bid, text=use("write_paragraph", segs=["越界写稿"]))
            r1 = await self.events("jia", self.ended("r1"))
            self.assertFalse(any(e["kind"] == "para" for e in r1 if e["run"] == "r1"))

            updated = await self.post("bots/set", "jia", id=bid, modules=["norms", "notes"], canWriteDraft=True, canSaveTable=False)
            self.assertEqual(
                (updated["bots"][0]["modules"], updated["bots"][0]["canWriteDraft"], updated["bots"][0]["canSaveTable"]),
                (["norms", "notes"], True, False),
            )
            await self.post("chat", "jia", bot=bid, thread="t2", text=use("write_paragraph", segs=["放行后写稿"]))
            r2 = await self.events("jia", self.ended("r2"))
            self.assertEqual([e["data"]["segs"] for e in r2 if e["run"] == "r2" and e["kind"] == "para"], [["放行后写稿"]])

            over = await self.post(
                "bots/set", "jia",
                id="check", name="严审专员", mark="严", job="先查数字再给旁注",
                modules=["memory", "tables", "checks", "stats"], canWriteDraft=True,
                soul="# 严审专员\n先核对再写稿。",
            )
            self.assertIn("check", over.get("presets", {}))
            chk_ov = over["presets"]["check"]
            self.assertEqual(
                (chk_ov["name"], chk_ov["mark"], chk_ov["job"], chk_ov["modules"], chk_ov["canWriteDraft"]),
                ("严审专员", "严", "先查数字再给旁注", ["memory", "tables", "checks", "stats"], True),
            )
            self.assertIn("先核对再写稿。", chk_ov["soul"])
            bots_list = (await self.http.get("/api/bots?as=jia")).json()
            self.assertIn("check", bots_list["presets"])
            all_specs = (await self.http.get("/api/bots?as=jia&all=1")).json()
            chk_spec = next(p for p in all_specs["presets"] if p["id"] == "check")
            self.assertTrue(chk_spec["customized"])
            self.assertEqual(chk_spec["name"], "严审专员")

            await self.post("say", "jia", bot="check", text=use("write_paragraph", segs=["审后补充"]))
            r3 = await self.events("jia", self.ended("r3"))
            self.assertEqual([e["data"]["segs"] for e in r3 if e["run"] == "r3" and e["kind"] == "para"], [["审后补充"]])

            reset_res = await self.post("bots/set", "jia", id="check", reset=True)
            self.assertNotIn("presets", reset_res)
            self.assertNotIn("presets", (await self.http.get("/api/bots?as=jia")).json())
            all_after = (await self.http.get("/api/bots?as=jia&all=1")).json()
            chk_after = next(p for p in all_after["presets"] if p["id"] == "check")
            self.assertEqual(
                (chk_after["customized"], chk_after["name"], chk_after["mark"], chk_after["canWriteDraft"], chk_after["modules"]),
                (False, "Verifier", "V", False, ["memory", "tables", "checks"]),
            )
            await self.post("bots/set", "jia", 404, id="unknown", name="改")
            await self.post("bots/set", "jia", 400, id="check", modules="bad")
            stat = use("dispatch", why="分头", jobs=[{"name": "查表", "do": "看表 2"}]) + "\n" + use("collect")
            text = "\n".join([use("dispatch", why="一起", jobs=[{"name": "补检验", "do": stat, "bot": "stat"}, {"name": "查正文", "do": "看一遍", "bot": "check"}]),
                              use("collect"), use("collect"), use("dispatch", why="再写", jobs=[{"name": "写一段", "do": use("write_paragraph", segs=["系数是 3"]), "bot": "write"}]), use("collect")])
            self.assertEqual(await self.post("say", "jia", bot="main", text=text, memory="大家都能看的"), {"run": "r1", "ahead": 0})
            got = await self.events("yi", self.ended("r1"))
            self.assertEqual([e["seq"] for e in got], list(range(1, len(got) + 1)))
            bots = {e["run"]: e["data"]["bot"] for e in got if e["kind"] == "start"}
            self.assertEqual(bots, {"r1": "main", "r1/1.1": "stat", "r1/2.1": "check", "r1/3.1": "write"})
            write = next(e["data"] for e in got if e["run"] == "r1/3.1" and e["kind"] == "end")
            para = next(e["data"] for e in got if e["kind"] == "para")
            self.assertEqual((write["ok"], write["paras"], write["warn"]), (True, [{"n": 1, "part": "草稿"}], "没有出处：3"))
            self.assertEqual((para["segs"], para["warn"], got[-1]["data"]["paras"]), (["系数是 3"], "没有出处：3", write["paras"]))
            self.assertEqual((got[-1]["data"]["ok"], got[-1]["data"]["missing"]), (True, []))
            # 断线以后从收到的地方补齐，浏览器自己带上的序号优先
            for more in (dict(after=5), dict(after=1, headers={"last-event-id": "5"})):
                self.assertEqual((await self.events("yi", lambda got: True, **more))[0]["seq"], 6)

    async def test_chat_is_private_and_remembers(self):
        async with self.open():
            work = use("dispatch", why="查", jobs=[{"name": "融资约束", "do": "查", "bot": "write"}]) + "\n" + use("collect")
            self.assertEqual(await self.post("chat", "jia", bot="main", text=work), {"run": "r1", "ahead": 0})
            mine = await self.events("jia", self.ended("r1"))
            self.assertEqual(({e["to"] for e in mine}, {e["run"] for e in mine}), ({"jia"}, {"r1", "r1/1.1"}))
            await self.post("chat", "jia", bot="main", text="记得")
            self.assertIn("融资约束", (await self.events("jia", self.ended("r2")))[-1]["data"]["line"], "接着上一句往下聊")
            await self.post("say", "yi", bot="check", text="查一下")          # 大家都看得到的一趟，给别人垫底
            for who in ("yi", "pi"):
                got = await self.events(who, self.ended("r3"))
                self.assertEqual({e["run"] for e in got}, {"r3"}, who)
                self.assertNotIn("融资约束", str(got))
                await self.post("steer", who, 404, run="r1", n=0, how="stop")
        async with self.open():                                              # 重启以后也一样
            self.assertEqual({e["run"] for e in await self.events("pi", self.ended("r3"))}, {"r3"})
            self.assertEqual((await self.post("say", "pi", bot="gate", text="看看"))["run"], "r4", "编号接着往下")

    async def test_several_talks_with_the_boss(self):
        async with self.open():
            await self.post("say", "jia", bot="main", text="说 先写引言\n等 1\n" + use("write_paragraph", segs=["一"], part="引言"))
            await self.post("say", "jia", bot="main", text="说 先写综述\n" + use("write_paragraph", segs=["综述"], part="综述"), thread="t-2")
            got = await self.events("yi", lambda got: all(self.ended(r)(got) for r in ("r1", "r2")))
            order = [(e["run"], e["kind"]) for e in got]
            self.assertLess(order.index(("r2", "end")), order.index(("r1", "end")), "一个在干活，另一个照样能做")
            self.assertEqual({(e["run"], e["thread"]) for e in got}, {("r1", ""), ("r2", "t-2")})
            self.assertEqual([e["data"]["segs"] for e in got if e["kind"] == "para" and e["run"] == "r2"], [["综述"]])
        async with self.open():                                              # 重启以后两个都接得上，也不串
            await self.post("say", "jia", bot="main", text="记得")
            await self.post("say", "jia", bot="main", text="记得", thread="t-2")
            await self.post("say", "jia", bot="main", text="记得", thread="t-3")
            got = await self.events("yi", lambda got: all(self.ended(r)(got) for r in ("r3", "r4", "r5")))
            said = {e["run"]: e["data"]["line"] for e in got if e["kind"] == "end"}
            words = [["先写引言" in said[r], "综述" in said[r]] for r in ("r3", "r4", "r5")]
            self.assertEqual(words, [[True, False], [False, True], [False, False]])
            self.assertEqual(await self.post("thread/drop", "jia", bot="main", thread="t-2"), {})
            await self.post("say", "jia", bot="main", text="记得", thread="t-2")
            self.assertNotIn("综述", (await self.events("yi", self.ended("r6")))[-1]["data"]["line"])
            for bad in (dict(thread="a b"), dict(thread="x" * 41), dict(thread=3), dict(thread="../x")):
                await self.post("say", "jia", 400, bot="main", text="x", **bad)

    async def test_make_a_bot_write_then_change_the_second(self):
        async with self.open():
            made = await self.post("bots", "jia", name="引言写手", job="帮我写论文引言")
            id = made["id"]
            self.assertEqual([(b["id"], b["name"], b["soul"].splitlines()[0]) for b in made["bots"]], [(id, "引言写手", "帮我写论文引言")])
            text = "\n".join(["说 我先派两个人想思路，再写", use("dispatch", why="分头想", jobs=[{"name": "找思路", "do": "想"}, {"name": "列提纲", "do": "列"}]), use("collect"), use("collect"),
                              use("write_paragraph", segs=["第一段"], part="引言"), use("write_paragraph", segs=["第二段"], part="引言")])
            await self.post("chat", "jia", bot=id, text=text)
            got = [e for e in await self.events("jia", self.ended("r1")) if e["run"] == "r1"]
            kinds = [e["kind"] for e in got]
            self.assertEqual((kinds[:5], kinds.count("handin"), kinds[-3:]), (["start", "talk", "plan", "spawn", "spawn"], 2, ["para", "para", "end"]))
            self.assertEqual(got[1]["data"]["text"], "我先派两个人想思路，再写")
            draft = [{"n": e["data"]["n"], "text": e["data"]["segs"][0], "part": e["data"]["part"]} for e in got if e["kind"] == "para"]
            await self.post("chat", "jia", bot=id, text=use("write_paragraph", segs=["鲜明的第二段"], n=2), draft=draft, part="引言")
            got = [e for e in await self.events("jia", self.ended("r2")) if e["run"] == "r2"]
            self.assertEqual([(e["kind"], e["data"].get("n"), e["data"].get("how")) for e in got], [("start", None, None), ("para", 2, "set"), ("end", None, None)])
            # 别人：看不到名单、看不到过程、用不了
            await self.post("say", "yi", bot="check", text="查一下")
            for who in ("yi", "pi"):
                self.assertEqual((await self.http.get(f"/api/bots?as={who}")).json(), {"bots": []})
                got = await self.events(who, self.ended("r3"))
                self.assertFalse(any(x in str(got) for x in (id, "引言写手", "第二段")), who)
                for path, more in (("say", {"text": "x"}), ("chat", {"text": "x"}), ("thread/drop", {"thread": ""})):
                    await self.post(path, who, 404, bot=id, **more)
                for path in ("bots/set", "bots/drop"):
                    await self.post(path, who, 404, id=id, name="改")
            got = await self.post("bots/set", "jia", id=id, name="开头写手")
            self.assertEqual(got["bots"][0]["name"], "开头写手")
            for bad in (dict(name="Orchestrator", job="x"), dict(name="writer", job="x"), dict(name="", job="x"), dict(name="开头写手", job="x"), dict(name="新", job="长" * 201)):
                self.assertTrue((await self.post("bots", "jia", 422, **bad))["error"])
            await self.post("bots/set", "jia", 400, id=id, name=3)
            self.assertEqual((await self.post("bots/drop", "jia", id=id))["bots"], [])
            await self.post("chat", "jia", 404, bot=id, text="在吗")
            got = await self.events("jia", lambda got: sum(e["kind"] == "bots" for e in got) == 3)
            self.assertEqual([e["data"]["what"] for e in got if e["kind"] == "bots"], ["add", "set", "drop"])

    async def test_made_by_asking_for_it(self):
        async with self.open():
            await self.post("say", "jia", bot="main", text=use("make_bot", name="综述写手", job="专门写综述"))
            got = await self.events("jia", self.ended("r1"))
            (b,) = (await self.http.get("/api/bots?as=jia")).json()["bots"]
            self.assertEqual([(e["data"]["id"], e["to"]) for e in got if e["kind"] == "bots"], [(b["id"], "jia")])
            self.assertFalse(any(e["kind"] == "bots" for e in await self.events("yi", self.ended("r1"))))

    async def test_long_draft_is_cut_and_said(self):
        async with self.open():
            draft = [{"n": i + 1, "text": "x"} for i in range(41)]
            self.assertEqual((await self.post("say", "jia", bot="main", text="看看", draft=draft))["warn"], "稿子太长，只带了前 40 段，一共 41 段")
            for bad in ([{"n": 1}], "x", [{"n": 1, "text": "a"}] * 2):
                await self.post("say", "jia", 400, bot="main", text="看看", draft=bad)

    async def test_owner_and_sender_can_steer(self):
        async with self.open():
            await self.post("say", "pi", bot="main", text=use("dispatch", why="x", jobs=[{"name": "补检验", "do": "等 30", "bot": "stat"}]) + "\n" + use("collect"))
            await self.events("pi", lambda got: any(e["run"] == "r1/1.1" and e["kind"] == "start" for e in got))
            self.assertEqual(await self.post("steer", "yi", run="r1", n=1, how="stop"), {"warn": ""})
            self.assertEqual(await self.post("steer", "jia", run="r1", n=1, how="say", words="不用等了"), {"warn": ""})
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
            self.assertEqual(got[-1]["data"]["waiting"], "")
            box = (await self.http.get("/api/library?as=yi")).json()
            self.assertIn("小表", [s["name"] for s in box["skills"]])
            self.assertEqual(([(m["name"], m["by"], m["on"]) for m in box["mcps"]], box["asks"]), ([("zotero", "jia", True)], []))
            await self.post("say", "jia", bot="write", text='外 zotero find {"words": "绿色创新"}')
            steps = [(e["kind"], e["data"]["mcp"], e["data"]["tool"], e["data"].get("ok")) for e in await self.events("yi", self.ended("r2")) if e["run"] == "r2" and e["kind"] in ("use", "step")]
            self.assertEqual(steps, [("use", "zotero", "find", None), ("step", "zotero", "find", True)], "用了哪个外面的 MCP，要看得到")
            box = await self.post("library/switch", "yi", what="skill", name="小表", on=False)
            self.assertFalse(next(s for s in box["skills"] if s["name"] == "小表")["on"])
            await self.post("library/switch", "yi", 404, what="mcp", name="没有", on=False)
            for bad in (dict(what="key", name="x", on=True), dict(what="skill", name="小表", on="no")):
                await self.post("library/switch", "yi", 400, **bad)

    async def test_asked_for_by_name_goes_straight_in_and_works_next_turn(self):
        async with self.open():
            await self.post("chat", "jia", bot="write", text=use("add_mcp", name="lit", kind="stdio", command="lit-mcp", why="查文献", asked=True))
            await self.post("chat", "jia", bot="write", text="外 lit find {}")
            got = await self.events("jia", self.ended("r2"))
            self.assertEqual((got[-1]["data"]["line"], {(e["run"], e["to"]) for e in got}), ("lit 用过了", {("r1", "jia"), ("r2", "jia")}))

    async def test_only_this_computer_and_known_people(self):
        async with self.open():
            for h in ({"origin": "https://cli.local"}, {"host": "127.0.0.1:8766"}):
                self.assertEqual((await self.http.get("/api/hello", headers=h)).status_code, 200, h)
            for who in ("nobody", "jia&as=pi"):
                await self.post("say", who, 403, bot="main", text="x")
                self.assertEqual((await self.http.get(f"/api/events?as={who}")).status_code, 403)
            await self.post("say", "jia", 404, bot="nobody", text="x")
            for bad in (dict(bot="main", text="  "), dict(bot="main"), dict(bot=1, text="x")):
                await self.post("say", "jia", 400, **bad)
            r = await self.http.post("/api/say?as=jia", content='not-json', headers={"content-type": "text/plain"})
            self.assertEqual(r.status_code, 400)
            self.assertEqual((await self.http.get("/api/events?as=jia&after=x")).status_code, 400)
        self.assertNotIn("start", (self.tmp / "events.jsonl").read_text())

    async def test_without_codex_it_says_so(self):
        os.environ["SF_AGENT"] = "replay"
        async with self.open():
            self.assertEqual((await self.http.get("/api/hello")).json(), {"agent": "replay"})
            await self.post("chat", "jia", bot="main", text="在吗")
            await self.post("say", "jia", bot="main", text="写一段数字经济和绿色创新的引言")
            got = await self.events("jia", lambda got: all(self.ended(r)(got) for r in ("r1", "r2")))
            end = {e["run"]: e["data"] for e in got if e["kind"] == "end"}
            self.assertEqual((end["r1"]["ok"], end["r1"]["line"]), (False, "没有录制过这一段，现在也连不上 Codex"))
            self.assertEqual((end["r2"]["ok"], end["r2"]["recorded"], len(end["r2"]["paras"])), (True, True, 2), "录过的照着放，写明是录好的")

    async def test_not_logged_in_is_said_and_changes_by_itself(self):
        (self.tmp / "codex/auth.json").unlink()
        async with self.open():
            self.assertEqual((await self.http.get("/api/hello")).json(), {"agent": "login"})
            (self.tmp / "codex/auth.json").write_text("{}")
            self.assertEqual((await self.http.get("/api/hello")).json(), {"agent": "codex"})

    async def test_bot_modules_and_preset_override_and_reset(self):
        async with self.open():
            made = await self.post(
                "bots", "jia",
                name="计量助手", job="跑统计和存表", mark="计",
                modules=["memory", "stats", "tables"], canWriteDraft=False, canSaveTable=True,
            )
            bid = made["id"]
            self.assertEqual(
                (made["bots"][0]["mark"], made["bots"][0]["modules"], made["bots"][0]["canWriteDraft"], made["bots"][0]["canSaveTable"]),
                ("计", ["memory", "stats", "tables"], False, True),
            )
            await self.post("chat", "jia", bot=bid, text=use("write_paragraph", segs=["越界写稿"]))
            r1 = await self.events("jia", self.ended("r1"))
            self.assertFalse(any(e["kind"] == "para" for e in r1 if e["run"] == "r1"))

            updated = await self.post("bots/set", "jia", id=bid, modules=["norms", "notes"], canWriteDraft=True, canSaveTable=False)
            self.assertEqual(
                (updated["bots"][0]["modules"], updated["bots"][0]["canWriteDraft"], updated["bots"][0]["canSaveTable"]),
                (["norms", "notes"], True, False),
            )
            await self.post("chat", "jia", bot=bid, thread="t2", text=use("write_paragraph", segs=["放行后写稿"]))
            r2 = await self.events("jia", self.ended("r2"))
            self.assertEqual([e["data"]["segs"] for e in r2 if e["run"] == "r2" and e["kind"] == "para"], [["放行后写稿"]])

            over = await self.post(
                "bots/set", "jia",
                id="check", name="严审专员", mark="严", job="先查数字再给旁注",
                modules=["memory", "tables", "checks", "stats"], canWriteDraft=True,
                soul="# 严审专员\n先核对再写稿。",
            )
            self.assertIn("check", over.get("presets", {}))
            chk_ov = over["presets"]["check"]
            self.assertEqual(
                (chk_ov["name"], chk_ov["mark"], chk_ov["job"], chk_ov["modules"], chk_ov["canWriteDraft"]),
                ("严审专员", "严", "先查数字再给旁注", ["memory", "tables", "checks", "stats"], True),
            )
            self.assertIn("先核对再写稿。", chk_ov["soul"])
            bots_list = (await self.http.get("/api/bots?as=jia")).json()
            self.assertIn("check", bots_list["presets"])
            all_specs = (await self.http.get("/api/bots?as=jia&all=1")).json()
            chk_spec = next(p for p in all_specs["presets"] if p["id"] == "check")
            self.assertTrue(chk_spec["customized"])
            self.assertEqual(chk_spec["name"], "严审专员")

            await self.post("say", "jia", bot="check", text=use("write_paragraph", segs=["审后补充"]))
            r3 = await self.events("jia", self.ended("r3"))
            self.assertEqual([e["data"]["segs"] for e in r3 if e["run"] == "r3" and e["kind"] == "para"], [["审后补充"]])

            reset_res = await self.post("bots/set", "jia", id="check", reset=True)
            self.assertNotIn("presets", reset_res)
            self.assertNotIn("presets", (await self.http.get("/api/bots?as=jia")).json())
            all_after = (await self.http.get("/api/bots?as=jia&all=1")).json()
            chk_after = next(p for p in all_after["presets"] if p["id"] == "check")
            self.assertEqual(
                (chk_after["customized"], chk_after["name"], chk_after["mark"], chk_after["canWriteDraft"], chk_after["modules"]),
                (False, "Verifier", "V", False, ["memory", "tables", "checks"]),
            )
            await self.post("bots/set", "jia", 404, id="unknown", name="改")
            await self.post("bots/set", "jia", 400, id="check", modules="bad")


if __name__ == "__main__":
    unittest.main()
