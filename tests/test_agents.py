"""桥的测试：不联网、不用登录。真的 Codex 用 python -m backend.agents.check 查。"""
import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import jsonschema

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.agents import Desk, Failed, Log, Order, lock, prompts  # noqa: E402
from backend.agents.codex import Codex, NotReady, Turn  # noqa: E402
from backend.agents.crew import Crew  # noqa: E402
from backend.agents.replay import Replay  # noqa: E402
from backend.tools import Answer, Pass, Refused, Tools, serve  # noqa: E402
from backend.tools.catalog import BOTS, HAND_IN, INPUTS, MCP_OF, WRITES, for_lead, for_sub  # noqa: E402
from backend.tools.paper import bare_number  # noqa: E402

FAKE = f"{sys.executable} {ROOT / 'tests/fake_acp.py'}"


def order(run="r1", bot="write", **more):
    return Order(run, bot, "jia", "main", "写初稿", **more)


def jobs(*names):
    return [{"name": n, "do": f"查{n}", "done": "有出处"} for n in names]


class Script:
    """假的 Codex。组长按剧本用工具交东西，子 Agent 按 subs 里写的说话"""

    def __init__(self, tools, plan=(), reviews=(), segs=None, subs=None, forgets=0):
        self.tools, self.plan, self.reviews, self.segs, self.subs, self.forgets = tools, list(plan), list(reviews), segs, subs or {}, forgets
        self.who, self.heard, self.stops, self.steer_ok, self.running = {}, [], [], False, {}

    async def open(self, instructions, token):
        sid = f"s{len(self.who) + 1}"
        self.who[sid] = self.tools.find(f"Bearer {token}")
        return sid

    async def ask(self, sid, words):
        p = self.who[sid]
        self.heard.append((p.sub, words))
        if p.private:
            text, _ = await self.tools.call(p, "read_memory", {})
            return Turn("end_turn", f"{sid}：{text}")
        if p.sub is None:
            return await self.lead(p, words)
        act = self.subs.get(p.sub, "查到了")
        if isinstance(act, list):
            act = act.pop(0) if act else "查到了"
        if isinstance(act, Exception):
            raise act
        if isinstance(act, Turn):
            return act
        if act == "wait":
            self.running[sid] = asyncio.Event()
            await self.running[sid].wait()
            return Turn("cancelled", "")
        return Turn("end_turn", act)

    async def lead(self, p, words):
        if self.forgets:
            self.forgets -= 1
            return Turn("end_turn", "好的")
        for tool, args in (("dispatch", lambda: {"why": "互不影响", "jobs": self.plan}),
                           ("merge_results", lambda: {"results": self.reviews.pop(0) if self.reviews else self.all_ok(p)}),
                           ("write_paragraph", lambda: {"segs": self.segs})):
            if tool in words:
                text, ok = await self.tools.call(p, tool, args())
                return Turn("end_turn", text if ok else f"没交上：{text}")
        return Turn("end_turn", "写好了")

    def all_ok(self, p):
        return [{"n": n, "ok": True} for n in range(1, len(self.plan) + 1)]

    async def forget(self, sid):
        self.stops.append(f"忘掉 {sid}")

    async def stop(self, sid):
        self.stops.append(sid)
        if sid in self.running:
            self.running[sid].set()

    async def say(self, sid, words):
        return self.steer_ok


async def until(test, what="等太久了"):
    for _ in range(400):
        if test():
            return
        await asyncio.sleep(0.005)
    raise AssertionError(what)


class Base(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.log = Log()
        self.tools = Tools(self.log)

    def kinds(self, run="r1"):
        return [e.kind for e in self.log.of(run)]

    def crew(self, **more):
        args = {k: more.pop(k) for k in ("limit", "guard", "check") if k in more}
        self.agent = Script(self.tools, **more)
        return Crew(self.agent, self.tools, self.log, **args)


class EventsTest(Base):
    async def test_catch_up_then_follow(self):
        a = self.log.add("r1", "start")
        self.log.add("r1", "plan")
        got = []

        async def read():
            async for e in self.log.follow(a.seq):
                got.append(e.kind)
                if len(got) == 3:
                    return
        task = asyncio.create_task(read())
        await asyncio.sleep(0.01)
        self.log.add("r1", "spawn", 1)
        self.log.add("r1", "end")
        await asyncio.wait_for(task, 1)
        self.assertEqual(got, ["plan", "spawn", "end"])

    def test_survives_restart(self):
        with tempfile.TemporaryDirectory() as d:
            one = Log(Path(d) / "log.jsonl")
            one.add("r1", "start", line="写初稿")
            one.add("r2", "start")
            one.add("r2", "end", ok=True)
            two = Log(Path(d) / "log.jsonl")
            self.assertEqual(two.close_open_runs(), ["r1"])
            self.assertEqual([e.seq for e in two.events], [1, 2, 3, 4])
            self.assertIs(Log(Path(d) / "log.jsonl").events[-1].data["ok"], False)

    def test_unknown_kind(self):
        with self.assertRaises(ValueError):
            self.log.add("r1", "whatever")


class CatalogTest(unittest.TestCase):
    def test_every_tool_has_a_home_and_inputs(self):
        self.assertEqual(set(INPUTS), set(MCP_OF) | HAND_IN)
        for what, schema in INPUTS.values():
            self.assertTrue(what)
            jsonschema.Draft202012Validator.check_schema(schema)

    def test_subs_only_look_things_up(self):
        for bot in BOTS:
            self.assertFalse(for_sub(bot) & (WRITES | HAND_IN | {"draft_handoff", "send_message", "ask_person"}), bot)
            self.assertLess(for_sub(bot), for_lead(bot))
        self.assertIn("write_paragraph", for_lead("write"))
        self.assertNotIn("write_paragraph", for_lead("stat"))

    def test_bare_numbers(self):
        self.assertIsNone(bare_number(["在 1% 水平上显著，95% 置信区间不含零，系数为", {"ref": "t2.b"}]))
        for bad in ("系数为 0.118", "共 28,764 条", "2015 年以后"):
            self.assertIn("ref", bare_number([bad]), bad)


class ToolsTest(Base):
    def setUp(self):
        super().setUp()
        self.tools.on("read_table")(lambda p, table: Answer({"who": p.who, "table": table}, line="表 2", source="表 2"))
        self.tools.on("send_message")(lambda p, to, text: Answer(None, waiting="乙"))

        @self.tools.on("read_memory")
        async def broken(p):
            raise RuntimeError("数据库密码是 hunter2")

    async def client(self, url, token, work):
        import httpx2
        from mcp.client import Client
        from mcp.client.streamable_http import streamable_http_client
        async with httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}) as http:
            async with Client(streamable_http_client(url, http_client=http)) as c:
                return await work(c)

    async def test_pass_decides_what_is_visible_and_usable(self):
        jia = self.tools.issue(Pass("r1", "write", "jia", for_lead("write")))
        yi = self.tools.issue(Pass("r2", "stat", "yi", frozenset({"send_message"}), 2))

        async def work(c):
            names = [t.name for t in (await c.list_tools()).tools]
            r = await c.call_tool("read_table", {"table": "t2"})
            return names, r.is_error, r.content[0].text

        async with serve(self.tools) as url:
            self.assertTrue(url.startswith("http://127.0.0.1:"))
            (a, a_err, a_text), (b, b_err, _) = await asyncio.gather(self.client(url, jia, work), self.client(url, yi, work))
            self.assertEqual((a, a_err, json.loads(a_text)["who"]), (["read_memory", "read_table"], False, "jia"))
            self.assertEqual((b, b_err), (["send_message"], True))
            self.tools.drop(jia)
            for token in (jia, "", "x"):
                with self.assertRaises(BaseException, msg=token):
                    await self.client(url, token, work)
        ok, refused = self.log.of("r1")[0], self.log.of("r2")[0]
        self.assertEqual((ok.data["tool"], ok.data["mcp"], ok.data["source"], ok.sub), ("read_table", "tables", "表 2", None))
        self.assertEqual((refused.data["ok"], refused.sub), (False, 2))

    async def test_bad_arguments_broken_tool_and_waiting(self):
        p = Pass("r1", "write", "jia", for_lead("write") | {"send_message"})
        for args in ({}, {"table": 3}, {"table": "t2", "more": 1}):
            text, ok = await self.tools.call(p, "read_table", args)
            self.assertFalse(ok, args)
            self.assertIn("参数不对", text)
        text, ok = await self.tools.call(p, "read_memory", {})
        self.assertFalse(ok)
        self.assertNotIn("hunter2", text + json.dumps([e.data for e in self.log.events], ensure_ascii=False))
        text, ok = await self.tools.call(p, "send_message", {"to": "yi", "text": "补检验"})
        self.assertTrue(ok)
        self.assertIn("等乙批准", text)
        self.assertEqual(self.log.events[-1].data["waiting"], "乙")
        self.assertEqual((await self.tools.call(p, "search_notes", {"words": "x"})), ("这个工具还没接上", False))

    def test_cannot_invent_tools(self):
        with self.assertRaises(ValueError):
            self.tools.on("run_shell")


class CrewTest(Base):
    async def test_whole_run(self):
        crew = self.crew(plan=jobs("规范", "文献", "表"), segs=["系数为", {"ref": "t2.b"}])
        out = await crew.run(order(paragraph=True))
        self.assertTrue(out["ok"], out)
        self.assertEqual(out["segs"], ["系数为", {"ref": "t2.b"}])
        k = self.kinds()
        self.assertEqual(k[:5], ["start", "plan", "spawn", "spawn", "spawn"])
        self.assertEqual((k.count("handin"), k.count("accept"), k[-1]), (3, 3, "end"))
        self.assertEqual(self.tools._passes, {}, "通行证要收回")
        with self.assertRaises(Failed):
            await crew.stop("r1", 1, "jia")

    async def test_small_job_stays_with_lead(self):
        out = await self.crew().run(order(bot="check"))
        self.assertEqual((out["ok"], out["line"], self.kinds()), (True, "写好了", ["start", "plan", "end"]))

    async def test_reminds_once_then_gives_up(self):
        self.assertTrue((await self.crew(forgets=1).run(order()))["ok"])
        out = await self.crew(forgets=2).run(order("r2"))
        self.assertEqual((out["ok"], out["line"]), (False, "组长没有交出安排"))

    async def test_redo_then_report_what_is_missing(self):
        no = [{"n": 2, "ok": False, "why": "没写出处"}]
        crew = self.crew(plan=jobs("规范", "文献"), reviews=[[{"n": 1, "ok": True}, *no], no, no])
        out = await crew.run(order())
        self.assertEqual((out["ok"], out["missing"]), (True, ["文献"]))
        self.assertEqual([s for s, _ in self.agent.heard if s], [1, 2, 2, 2])
        self.assertIn("没写出处", [w for s, w in self.agent.heard if s == 2][1])
        self.assertIn("文献", self.agent.heard[-1][1])

    async def test_review_must_cover_every_one(self):
        crew = self.crew(plan=jobs("规范", "文献"), reviews=[[{"n": 1, "ok": True}], [{"n": 1, "ok": True}, {"n": 2, "ok": False}]])
        out = await crew.run(order())
        self.assertEqual((out["ok"], out["line"]), (False, "组长没有验收"))

    async def test_failed_sub_is_told_to_lead(self):
        crew = self.crew(plan=jobs("规范", "文献", "表"), subs={1: [Turn("refusal", "")], 2: [Turn("end_turn", "")], 3: [NotReady("断了")]})
        out = await crew.run(order())
        self.assertTrue(out["ok"])
        self.assertEqual(sorted(e.data["why"] for e in self.log.of("r1") if e.kind == "failed"), sorted(["它不肯做", "什么都没交", "断了"]))
        self.assertIn("没做成", [w for s, w in self.agent.heard if s is None][1])

    async def test_too_slow_is_stopped(self):
        crew = self.crew(plan=jobs("规范"), subs={1: ["wait", "这次快了"]}, limit=0.05, reviews=[[{"n": 1, "ok": False, "why": "太慢"}]])
        self.assertTrue((await crew.run(order()))["ok"])
        self.assertEqual(len(self.agent.stops), 1)
        self.assertIn("没做完", next(e for e in self.log.of("r1") if e.kind == "failed").data["why"])

    async def test_stop_one_others_go_on_then_steer(self):
        crew = self.crew(plan=jobs("规范", "文献"), subs={2: ["wait", "只查了后面的"]})
        task = asyncio.create_task(crew.run(order()))
        await until(lambda: self.agent.running and "handin" in self.kinds())
        await crew.stop("r1", 2, "jia")
        await crew.stop("r1", 2, "jia")
        await asyncio.sleep(0.05)
        self.assertFalse(task.done(), "组长要等它")
        self.assertEqual(self.kinds().count("stop"), 1)
        self.assertNotIn("accept", self.kinds())
        self.assertIsNone(await crew.say("r1", 2, "jia", "只看以后的"))
        self.assertTrue((await asyncio.wait_for(task, 1))["ok"])
        self.assertIn("只看以后的", self.agent.heard[-3][1] + self.agent.heard[-2][1] + self.agent.heard[2][1])
        self.assertEqual(next(e.data["words"] for e in self.log.of("r1") if e.kind == "say"), "只看以后的")

    async def test_stop_then_just_go(self):
        crew = self.crew(plan=jobs("规范"), subs={1: ["wait", "接着做完了"]})
        task = asyncio.create_task(crew.run(order()))
        await until(lambda: self.agent.running)
        await crew.stop("r1", 1, "jia")
        await crew.go("r1", 1, "jia")
        await asyncio.wait_for(task, 1)
        self.assertIn((1, prompts.GO), self.agent.heard)

    async def test_words_that_just_missed_are_said_next(self):
        crew = self.crew(plan=jobs("规范"), subs={1: ["wait", "改好了"]})
        task = asyncio.create_task(crew.run(order()))
        await until(lambda: self.agent.running)
        await crew.say("r1", 1, "jia", "换个说法")          # 没插进去
        next(iter(self.agent.running.values())).set()
        await asyncio.wait_for(task, 1)
        self.assertTrue(any(s == 1 and "换个说法" in w for s, w in self.agent.heard))

    async def test_anchors_win_over_words(self):
        crew = self.crew(plan=jobs("规范"), subs={1: ["wait", "好"]}, guard=lambda w: "样本是锚点，只有张老师能改" if "2015" in w else None)
        task = asyncio.create_task(crew.run(order()))
        await until(lambda: self.agent.running)
        await crew.stop("r1", 1, "jia")
        self.assertIn("锚点", await crew.say("r1", 1, "jia", "样本改成 2015 年以后"))
        await asyncio.sleep(0.03)
        self.assertFalse(task.done(), "没照做的，还停着")
        await crew.go("r1", 1, "jia")
        await asyncio.wait_for(task, 1)
        self.assertFalse(any("2015" in w for _, w in self.agent.heard))

    async def test_too_late_to_speak(self):
        crew = self.crew(plan=jobs("规范", "文献"), subs={2: ["wait"]})
        task = asyncio.create_task(crew.run(order()))
        await until(lambda: self.agent.running and "handin" in self.kinds())
        for act in (crew.say("r1", 1, "jia", "等等"), crew.stop("r1", 1, "jia")):
            with self.assertRaisesRegex(Failed, "已经交活"):
                await act
        await crew.stop("r1", 2, "jia")
        await crew.go("r1", 2, "jia")
        await asyncio.wait_for(task, 1)

    async def test_bare_number_is_sent_back(self):
        out = await self.crew(segs=["系数为 0.118"]).run(order(paragraph=True))
        self.assertEqual((out["ok"], out["line"]), (False, "组长没有交正文"))

    async def test_one_run_at_a_time_per_bot(self):
        crew = self.crew(plan=jobs("规范"), subs={1: ["wait", "好"]})
        a = asyncio.create_task(crew.run(order("r1")))
        await until(lambda: self.agent.running)
        b = asyncio.create_task(crew.run(order("r2")))
        await asyncio.sleep(0.03)
        self.assertEqual(self.kinds("r2"), [])
        await crew.stop("r1", 1, "jia")
        await crew.go("r1", 1, "jia")
        await asyncio.wait_for(asyncio.gather(a, b), 1)
        self.assertEqual(self.kinds("r2")[-1], "end")

    async def test_cancelled_run_cleans_up(self):
        crew = self.crew(plan=jobs("规范"), subs={1: ["wait"]})
        task = asyncio.create_task(crew.run(order()))
        await until(lambda: self.agent.running)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual((self.kinds()[-1], self.tools._passes), ("end", {}))


class ChatTest(Base):
    async def test_private_and_per_person(self):
        self.tools.on("read_memory")(lambda p: Answer(f"{p.who} 的原话"))
        crew = self.crew()
        jia, yi = await crew.chat("write", "jia", "我有个想法"), await crew.chat("write", "yi", "在吗")
        self.assertEqual((jia, yi), ("s1：jia 的原话", "s2：yi 的原话"))
        self.assertEqual(await crew.chat("write", "jia", "继续"), "s1：jia 的原话")
        self.assertEqual(self.log.events, [], "私下聊天不进大家都看得到的事件")
        self.assertFalse(any(p.tools & (WRITES | HAND_IN) for p in self.tools._passes.values()))
        await crew.forget_chat("write", "jia")
        self.assertEqual((self.agent.stops, len(self.tools._passes)), (["忘掉 s1"], 1))

    async def test_offline_says_nothing(self):
        async with Desk(self.tools, self.log, "/tmp", mode="replay") as d:
            self.assertIsNone(await d.chat("write", "jia", "在吗"))


class LockTest(unittest.TestCase):
    def test_never_the_personal_home(self):
        with mock.patch.dict(os.environ, {"SF_CODEX_HOME": "~/.codex"}), self.assertRaises(lock.Unsafe):
            lock.home()
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"SF_CODEX_HOME": f"{d}/x"}):
            self.assertEqual(lock.home().stat().st_mode & 0o777, 0o700)

    def test_own_secrets_stay_home(self):
        with mock.patch.dict(os.environ, {"DB_PASSWORD": "x", "OPENAI_API_KEY": "别的用途"}):
            env = lock.env(Path("/tmp/x"), "some-model", "k")
            self.assertNotIn("CODEX_API_KEY", lock.env(Path("/tmp/x")))
        self.assertNotIn("OPENAI_API_KEY", env)
        self.assertNotIn("DB_PASSWORD", env)
        self.assertEqual((env["CODEX_API_KEY"], env["INITIAL_AGENT_MODE"]), ("k", "read-only"))
        cfg = json.loads(env["CODEX_CONFIG"])
        self.assertEqual((cfg["model"], cfg["agents"]["enabled"], cfg["web_search"]), ("some-model", False, "disabled"))
        self.assertFalse(any(cfg["features"].values()))


class CodexTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.home = Path(d.name)

    def codex(self, *flags):
        return Codex("http://127.0.0.1:1/mcp", command=" ".join([FAKE, *flags]), home=self.home)

    async def test_locked_and_set_up(self):
        with mock.patch.dict(os.environ, {"DB_PASSWORD": "x"}):
            async with self.codex() as c:
                s = await c.open("你是写作 Bot", "T0KEN")
                seen = json.loads((await c.ask(s, "env")).text)
        self.assertEqual(seen["SETUP"], {"cwd": [], "token": "Bearer T0KEN", "prompt": "你是写作 Bot"})
        self.assertNotIn("DB_PASSWORD", seen)
        self.assertEqual(seen["CODEX_HOME"], str(self.home))

    async def test_wrong_mode_never_starts(self):
        async with self.codex("wrong-mode") as c:
            with self.assertRaises(lock.Unsafe):
                await c.open("x", "t")
            with self.assertRaises(lock.Unsafe):
                await c.resume("s9", "x", "t")

    async def test_only_our_tools_are_allowed(self):
        async with self.codex() as c:
            s = await c.open("x", "t")
            with self.assertLogs("backend.agents.codex", "WARNING"):
                t = await c.ask(s, "tools")
        self.assertEqual((t.text, c.strays), ("yes no", ["shell: exec"]))

    async def test_long_and_many(self):
        async with self.codex() as c:
            s = await c.open("x", "t")
            self.assertEqual(len((await c.ask(s, "big")).text), 200_000)
            self.assertEqual((await c.ask(s, "many")).text.count(","), 200)

    async def test_stop_steer_resume(self):
        async with self.codex() as c:
            a, b = await c.open("x", "t"), await c.open("x", "t")
            one, two = asyncio.create_task(c.ask(a, "wait")), asyncio.create_task(c.ask(b, "wait"))
            await asyncio.sleep(0.1)
            await c.stop(a)
            self.assertEqual((await asyncio.wait_for(one, 2)).stop, "cancelled")
            self.assertFalse(two.done())
            self.assertTrue(await c.say(b, "换个方向"))
            self.assertEqual((await asyncio.wait_for(two, 2)).text, "换个方向")
            self.assertFalse(await c.say(b, "太晚了"))
            await c.resume("s7", "x", "t")
            self.assertEqual((await c.ask("s7", "在吗")).text, "收到：在吗")

    async def test_not_ready(self):
        async with self.codex("no-login") as c:
            with mock.patch.dict(os.environ, {"SF_CODEX_HOME": str(self.home)}), self.assertRaisesRegex(NotReady, "codex login"):
                await c.open("x", "t")
        with self.assertRaises(NotReady):
            async with Codex("http://x", command="/no/such/program", home=self.home):
                pass
        async with self.codex() as c:
            s = await c.open("x", "t")
            with self.assertRaises(NotReady):
                await asyncio.wait_for(c.ask(s, "die"), 5)


class DeskTest(Base):
    def setUp(self):
        super().setUp()
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir = Path(d.name)
        rec = Log()
        rec.add("old", "start", line="写初稿")
        rec.add("old", "plan", why="互不影响", jobs=jobs("规范", "文献"))
        for n in (1, 2):
            rec.add("old", "spawn", n, name=str(n))
        for n in (1, 2):
            rec.add("old", "handin", n, text=f"{n} 查到了")
        for n in (1, 2):
            rec.add("old", "accept", n, ok=True)
        rec.add("old", "end", ok=True, line="写好了")
        rec.save("old", self.dir / "v1.jsonl")

    def desk(self, mode, **more):
        return Desk(self.tools, self.log, self.dir, mode=mode, pace=0, **more)

    async def test_replay_is_the_default_and_marked(self):
        with mock.patch.dict(os.environ):
            os.environ.pop("SF_AGENT", None)
            async with Desk(self.tools, self.log, self.dir, pace=0) as d:
                out = await d.run(order(recording="v1"))
                self.assertIsNone(d.crew)
        self.assertEqual((out["ok"], out["line"]), (True, "写好了"))
        self.assertEqual(self.kinds(), ["start", "plan", "spawn", "spawn", "handin", "handin", "accept", "accept", "end"])
        self.assertTrue(all(e.data["recorded"] for e in self.log.events))

    async def test_falls_back_when_codex_will_not_start(self):
        with mock.patch.dict(os.environ, {"SF_ACP_COMMAND": "/no/such/program", "SF_CODEX_HOME": str(self.dir / "h")}), self.assertLogs("backend.agents.desk", "WARNING"):
            async with self.desk("codex") as d:
                self.assertTrue((await d.run(order(recording="v1")))["ok"])
                out = await d.run(order("r2", recording="没有这份"))
        self.assertEqual((out["ok"], self.kinds("r2")), (False, ["start", "end"]))

    async def test_falls_back_when_not_logged_in(self):
        with mock.patch.dict(os.environ, {"SF_ACP_COMMAND": f"{FAKE} no-login", "SF_CODEX_HOME": str(self.dir / "h")}), self.assertLogs("backend.agents.desk", "WARNING"):
            async with self.desk("codex") as d:
                self.assertTrue((await d.run(order(recording="v1")))["ok"])
                self.assertIsNone(d.crew, "下一趟重新起")
        self.assertEqual(self.kinds().count("start"), 1)
        self.assertEqual(self.tools._passes, {})

    async def test_stopping_one_in_a_replay_holds_only_that_one(self):
        r = Replay(self.dir, self.log, pace=0.02)
        task = asyncio.create_task(r.run(order(recording="v1")))
        await until(lambda: self.kinds().count("spawn") == 2)
        await r.stop("r1", 1, "jia")
        await until(lambda: any(e.kind == "handin" and e.sub == 2 for e in self.log.events))
        await asyncio.sleep(0.1)
        self.assertFalse(any(e.kind == "handin" and e.sub == 1 for e in self.log.events))
        self.assertNotIn("accept", self.kinds())
        await r.say("r1", 1, "jia", "接着来")
        await asyncio.wait_for(task, 2)
        self.assertEqual((self.kinds().count("handin"), self.kinds()[-1]), (2, "end"))
        with self.assertRaises(Failed):
            await r.stop("r1", 1, "jia")


if __name__ == "__main__":
    unittest.main()
