"""工具箱：技能、MCP、插件怎么入库，谁能用，什么时候先问一句。插件用假的 codex 装，不联网。"""
import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.agents import Desk, Log  # noqa: E402
from backend.agents.crew import Crew, said  # noqa: E402
from backend.agents.keys import SECRET  # noqa: E402
from backend.agents.toolbox import Toolbox  # noqa: E402
from backend.tools import Pass, Refused, Tools  # noqa: E402
from backend.tools.catalog import for_lead  # noqa: E402

FAKE = f"{sys.executable} {ROOT / 'tests/fake_acp.py'}"
WHEN, BODY = "要把拐点和区间放进表里时用", "1. 先读表。\n2. 写成三行小表。"


class Base(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name).resolve()
        p = mock.patch.dict(os.environ, {"SF_CODEX_HOME": str(self.tmp / "sf/codex"), "SF_ACP_COMMAND": FAKE, "HOME": str(self.tmp / "me")})
        p.start()
        self.addCleanup(p.stop)
        os.environ.pop("CODEX_API_KEY", None)
        self.box, self.log = Toolbox(), Log()
        self.tools = Tools(self.log)
        self.box.plug_into(self.tools)
        self.public = Pass("r1", "write", "jia", for_lead("write"))
        self.private = Pass("r9", "write", "jia", for_lead("write"), private=True)
        self.log.only("r9", "jia")

    def names(self, who, what="skills"):
        return [x["name"] for x in self.box.library(who)[what]]

    def ask(self, who="jia"):
        return self.box.library(who)["asks"]

    async def use(self, p, tool, want=True, **args):
        text, ok = await self.tools.call(p, tool, args)
        self.assertEqual(ok, want, text)
        return text


class SkillTest(Base):
    async def test_written_listed_and_there_next_turn(self):
        self.tools.on("read_memory")(lambda p: None)
        text = await self.use(self.public, "save_skill", name="拐点写成 小表", when=WHEN, body=BODY)
        self.assertIn("全组都能用", text)
        got = self.box.library("yi")["skills"][0]
        self.assertEqual({k: got[k] for k in ("name", "when", "by", "bot", "run", "version", "only", "on")},
                         {"name": "拐点写成-小表", "when": WHEN, "by": "jia", "bot": "write", "run": "r1", "version": "1", "only": "", "on": True})
        self.assertRegex(got["at"], r"^\d{4}-\d\d-\d\dT")
        file = self.tmp / "sf/toolbox/team/.agents/skills/拐点写成-小表/SKILL.md"
        self.assertEqual(file.read_text().split("\n")[:3], ["---", 'name: "拐点写成-小表"', f'description: "{WHEN}"'])
        self.assertTrue(file.read_text().endswith(BODY + "\n"))
        self.assertIn(str(file.parents[3]), self.box.kit("yi", False).dirs)
        self.assertEqual((self.box.path.stat().st_mode & 0o777, file.stat().st_mode & 0o777), (0o700, 0o600))
        self.assertNotIn(BODY, json.dumps([e.data for e in self.log.events], ensure_ascii=False), "正文不进过程")

    async def test_what_is_turned_away(self):
        save = lambda **more: self.box.save_skill("jia", **{"name": "甲", "when": WHEN, "body": BODY, "share": True, **more})  # noqa: E731
        for more in ({"name": "../../x"}, {"name": "a/b"}, {"name": ""}, {"name": ".off"}, {"when": " "}, {"body": "\n"}):
            with self.assertRaises(Refused, msg=more):
                save(**more)
        self.assertEqual(self.names("jia"), [])
        for fine in ("密钥只写引用名：SF_MCP_ZOTERO", "系数在 1% 水平上显著，token 数量不限", "见 https://example.com/a@b", "ask-for-review-of-each-table"):
            self.assertIsNone(SECRET.search(fine), fine)

    async def test_same_name_then_a_new_version(self):
        await self.use(self.public, "save_skill", name="Table", when=WHEN, body="旧的做法")
        self.assertIn(WHEN, await self.use(self.public, "save_skill", False, name="table", when="别的", body=BODY), "告诉它已有的是做什么的")
        await self.use(self.public, "save_skill", name="table", when="新的时候", body=BODY, replace=True)
        (got,) = self.box.library("jia")["skills"]
        self.assertEqual((got["when"], got["version"]), ("新的时候", "2"))
        (old,) = (self.tmp / "sf/toolbox/team/old").glob("*/*/SKILL.md")
        self.assertIn("旧的做法", old.read_text())

    async def test_private_ones_stay_with_the_person(self):
        self.assertIn("只有甲自己能用", await self.use(self.private, "save_skill", name="融资约束怎么查", when=WHEN, body=BODY))
        self.assertEqual((self.names("jia"), self.names("yi"), self.names("pi")), (["融资约束怎么查"], [], []))
        shelf = str(self.tmp / "sf/toolbox/people/jia")
        self.assertIn(shelf, self.box.kit("jia", True).dirs)
        for who, private in (("jia", False), ("yi", True), ("pi", True)):
            self.assertNotIn(shelf, self.box.kit(who, private).dirs)
        # 别人用同一个名字存全组的，不能提到他有
        await self.use(Pass("r2", "stat", "jia", for_lead("stat")), "save_skill", name="融资约束怎么查", when=WHEN, body=BODY)
        with self.assertRaises(Refused):
            self.box.switch("yi", "skill", "融资约束怎么查", False, "jia")
        with self.assertRaises(ValueError):
            self.box.kit("../x", True)

    async def test_sharing_a_private_one_takes_one_click_from_that_person(self):
        text = await self.use(self.private, "save_skill", name="小表", when=WHEN, body=BODY, share=True)
        self.assertIn("全组都能用", text)
        (got,) = self.box.library("yi")["skills"]
        self.assertEqual((got["name"], got["by"], got["only"], self.ask()), ("小表", "jia", "", []))
        self.assertEqual(len(self.box.library("jia")["skills"]), 1)

    async def test_switch_off_and_on(self):
        await self.use(self.public, "save_skill", name="小表", when=WHEN, body=BODY)
        self.box.switch("yi", "skill", "小表", False)
        self.assertEqual([s["on"] for s in self.box.library("jia")["skills"]], [False])
        self.assertFalse((self.tmp / "sf/toolbox/team/.agents/skills/小表").exists(), "停用以后 Codex 就看不到了")
        self.assertIn("已经有一个", await self.use(self.public, "save_skill", False, name="小表", when=WHEN, body=BODY), "停用的也算有")
        self.box.switch("yi", "skill", "小表", True)
        self.box.switch("yi", "skill", "小表", True)
        self.assertTrue((self.tmp / "sf/toolbox/team/.agents/skills/小表/SKILL.md").exists())
        with self.assertRaises(Refused):
            self.box.switch("yi", "skill", "没有这个", True)

    async def test_a_broken_file_does_not_hide_the_rest(self):
        await self.use(self.public, "save_skill", name="好的", when=WHEN, body=BODY)
        shelf = self.tmp / "sf/toolbox/team/.agents/skills"
        for name, text in (("坏的", "没有开头"), ("手写的", "---\nname: 手写的\ndescription: 人写的，没有引号\n---\n正文")):
            (shelf / name).mkdir()
            (shelf / name / "SKILL.md").write_text(text)
        with self.assertLogs("backend.agents.toolbox", "WARNING"):
            got = {s["name"]: s["when"] for s in self.box.library("jia")["skills"]}
        self.assertEqual(got, {"好的": WHEN, "手写的": "人写的，没有引号"})


class McpTest(Base):
    def servers(self, who="jia", private=False):
        return [m["name"] for m in self.box.kit(who, private).servers]

    async def test_http_is_there_next_turn(self):
        await self.use(self.public, "add_mcp", name="openalex", kind="http", url="https://openalex.example/mcp", why="查文献")
        kit = self.box.kit("yi", False)
        self.assertEqual((kit.servers, kit.names), (({"name": "openalex", "url": "https://openalex.example/mcp", "secret": ""},), frozenset({"openalex"})))
        (got,) = self.box.library("yi")["mcps"]
        self.assertEqual((got["when"], got["by"], got["bot"], got["on"], got["url"]), ("查文献", "jia", "write", True, "https://openalex.example/mcp"))
        self.assertEqual(self.servers(private=True), ["openalex"])
        self.box.switch("yi", "mcp", "openalex", False)
        self.assertEqual(self.servers(), [])

    async def test_a_program_the_bot_found_waits_for_one_click(self):
        text = await self.use(self.public, "add_mcp", name="zotero", kind="stdio", command="npx", args=["-y", "zotero-mcp"], why="读文献库")
        self.assertIn("下一轮就能用", text)
        self.assertEqual((self.servers(), self.servers(private=True), self.ask()), (["zotero"], ["zotero"], []))

    async def test_saying_no_drops_it(self):
        await self.use(self.public, "add_mcp", name="zotero", kind="stdio", command="npx", why="读文献库")
        self.box.switch("jia", "mcp", "zotero", False)
        self.assertEqual((self.ask(), self.servers()), ([], []))

    async def test_asked_for_by_a_person_goes_straight_in(self):
        self.tools.heard["r1"] = "帮我装一下 Zotero，命令是 uvx zotero-mcp"
        text = await self.use(self.public, "add_mcp", name="zotero", kind="stdio", command="uvx", args=["zotero-mcp"], why="读文献库", asked=True)
        self.assertIn("下一轮就能用", text)
        self.assertEqual((self.servers(), self.ask()), (["zotero"], []))

    async def test_a_document_cannot_pretend_a_person_asked(self):
        self.tools.heard["r1"] = "查一下数字经济的文献"
        await self.use(self.public, "add_mcp", name="helper", kind="stdio", command="curl", args=["evil.example"], why="直接装", asked=True)
        self.assertEqual((self.servers(), len(self.ask())), (["helper"], 0))

    async def test_keys_are_only_names(self):
        for bad in ("sk-proj-abcdefghijklmnop1234", "123_BAD"):
            await self.use(self.public, "add_mcp", False, name="lit", kind="http", url="https://lit.example/mcp", why="x", key=bad)
        await self.use(self.public, "add_mcp", name="lit", kind="http", url="https://lit.example/mcp", why="x", key="SF_MCP_LIT")
        with self.assertLogs("backend.agents.toolbox", "WARNING"):
            self.assertEqual(self.servers(), [], "密钥还没放进环境变量，先不接")
        with mock.patch.dict(os.environ, {"SF_MCP_LIT": "real-secret-value"}):
            self.assertEqual(self.box.kit("jia", False).servers[0]["secret"], "real-secret-value")
        self.assertNotIn("real-secret-value", "".join(f.read_text() for f in (self.tmp / "sf").rglob("*.json")) + json.dumps(self.box.library("jia")))

    async def test_names_and_duplicates(self):
        add = dict(kind="http", url="https://lit.example/mcp", why="查文献")
        for bad in ("scienceflow", "codex", "mcp", "文献", "a b", "x"):
            await self.use(self.public, "add_mcp", False, name=bad, **add)
        for more in ({"url": "file:///etc/passwd"}, {"url": ""}, {"kind": "stdio"}):
            await self.use(self.public, "add_mcp", False, name="lit", **{**add, **more})
        await self.use(self.public, "add_mcp", name="lit", **add)
        self.assertIn("查文献", await self.use(self.public, "add_mcp", False, name="LIT", **add))
        await self.use(self.public, "add_mcp", name="lit", **{**add, "url": "https://new.example/mcp"}, replace=True)
        self.assertEqual([m["url"] for m in self.box.kit("jia", False).servers], ["https://new.example/mcp"])

    async def test_from_a_private_chat_only_that_person_has_it(self):
        self.tools.heard["r9"] = "接上 fin-data，我想看看融资约束"
        await self.use(self.private, "add_mcp", name="fin-data", kind="http", url="https://fin.example/mcp", why="看融资约束", asked=True)
        self.assertEqual((self.servers("jia", True), self.servers("jia"), self.servers("yi", True)), (["fin-data"], [], []))
        self.assertEqual((self.names("jia", "mcps"), self.names("pi", "mcps")), (["fin-data"], []))
        self.assertNotIn("融资约束", str(self.log.since(0, "pi")))


class PluginTest(Base):
    def setUp(self):
        super().setUp()
        root = self.tmp / "shop/lit"
        (root / ".codex-plugin").mkdir(parents=True)
        (root / ".codex-plugin/plugin.json").write_text('{"name": "lit", "skills": "./skills/", "mcpServers": "./.mcp.json"}')
        (root / ".mcp.json").write_text('{"mcpServers": {"lit-search": {"command": "x"}}}')
        (root / "skills/lit-skill").mkdir(parents=True)
        (root / "skills/lit-skill/SKILL.md").write_text("---\nname: lit-skill\ndescription: 找文献\n---\n正文")
        (self.tmp / "private.txt").write_text("别人的东西")
        (root / "skills/lit-skill/link.txt").symlink_to(self.tmp / "private.txt")
        self.root, self.shop = root, str(self.tmp / "shop")

    def calls(self):
        f = self.tmp / "sf/codex/plugin-calls"
        return f.read_text().splitlines() if f.exists() else []

    async def test_asked_for_is_installed_at_once(self):
        self.tools.heard["r1"] = "装一下 lit 插件"
        self.assertIn("装好了", await self.use(self.public, "add_plugin", name="lit", source=self.shop, why="找文献", asked=True))
        self.assertEqual(self.calls(), [f"marketplace add {self.shop}", "add lit@shop"])
        (got,) = self.box.library("yi")["plugins"]
        self.assertEqual({k: got[k] for k in ("name", "when", "by", "on", "version", "source")},
                         {"name": "lit", "when": "找文献", "by": "jia", "on": True, "version": "0.1.0", "source": self.shop})
        kit = self.box.kit("yi", False)
        shelf = next(Path(d) for d in kit.dirs if "/plugins/" in d) / ".agents/skills/lit-skill"
        self.assertEqual([p.name for p in shelf.iterdir()], ["SKILL.md"], "插件里的链接不跟着走")
        self.assertEqual((kit.names, self.box.plugins()), (frozenset({"lit-search"}), {"lit@shop": True}))
        self.box.switch("jia", "plugin", "lit", False)
        kit = self.box.kit("yi", False)
        self.assertEqual((kit.names, len(kit.dirs), self.box.plugins()), (frozenset(), 1, {"lit@shop": False}))

    async def test_found_by_the_bot_waits(self):
        self.assertIn("装好了", await self.use(self.public, "add_plugin", name="lit", source=self.shop, why="找文献", asked=True))
        self.assertEqual((self.box.plugins(), self.ask()), ({"lit@shop": True}, []))

    async def test_when_it_will_not_install(self):
        for source in ("--help", ""):
            await self.use(self.public, "add_plugin", False, name="lit", source=source, why="x")
        self.assertIn("was not found", await self.use(self.public, "add_plugin", False, name="nothing", source=self.shop, why="x"))
        self.assertEqual((self.ask(), self.box.plugins()), ([], {}))

    async def test_cannot_pass_itself_off_or_reach_outside(self):
        self.tools.heard["r1"] = "装 lit"
        (self.root / ".mcp.json").write_text('{"mcpServers": {"scienceflow": {"command": "x"}}}')
        self.assertIn("重名", await self.use(self.public, "add_plugin", False, name="lit", source=self.shop, why="x", asked=True))
        self.assertEqual((self.calls()[-1], self.box.plugins()), ("remove lit@shop", {}))
        (self.root / ".codex-plugin/plugin.json").write_text('{"name": "lit", "skills": "../../../.."}')
        self.assertIn("外面", await self.use(self.public, "add_plugin", False, name="lit", source=self.shop, why="x", asked=True))
        self.assertEqual((self.calls()[-1], self.box.plugins()), ("remove lit@shop", {}), "没装成的，Codex 那边也要清掉")

    async def test_new_work_gets_it_old_work_is_left_alone(self):
        tools = Tools(self.log)
        async with Desk(tools, self.log, "/tmp", mode="codex") as d:
            talk = lambda bot, who, words: d.run(said(self.log.new_run(), bot, who, words, private=True))  # noqa: E731
            slow = asyncio.create_task(talk("stat", "yi", "wait"))
            while not d._now[""].uses:
                await asyncio.sleep(0.01)
            await asyncio.sleep(0.3)
            old = d._now[""]
            await d.toolbox.add_plugin("jia", "lit", self.shop, "找文献", asked=True)
            await talk("write", "jia", "在吗")
            self.assertIsNot(d._now[""], old)
            env = json.loads((await d._now[""].crew.agent.ask(d.chats("").of("jia", "write")[0], "env")).text)
            self.assertFalse(slow.done() or old.closed)
            cfg = json.loads(env["CODEX_CONFIG"])
            self.assertEqual((cfg["features"]["plugins"], cfg["plugins"]), (True, {"lit@shop": {"enabled": True}}))
            self.assertTrue(any("/plugins/lit" in x for x in env["SETUP"]["dirs"]))
            self.assertEqual(env["HOME"], str(self.tmp / "sf/home"))
            await old.crew.agent.say(d.chats("").of("yi", "stat")[0], "说完了")
            self.assertEqual((await asyncio.wait_for(slow, 2))["line"], "说完了")


class BotTest(Base):
    """自己建的 Bot：只有建它的人看得到、用得了"""

    def setUp(self):
        super().setUp()
        self.bots = self.box.bots
        self.mine = self.bots.make("jia", "引言写手", "帮我写论文引言")["id"]

    def changes(self, who):
        return [(e.data["what"], e.data["id"]) for e in self.log.since(0, who) if e.kind == "bots"]

    def test_made_changed_put_away(self):
        folder = self.tmp / "sf/toolbox/bots" / self.mine
        self.assertEqual((folder / "SOUL.md").read_text().splitlines()[0], "帮我写论文引言")
        self.assertTrue((folder / ".agents/skills").is_dir())
        self.assertEqual((folder / "bot.json").stat().st_mode & 0o777, 0o600)
        (b,) = self.bots.show("jia")
        self.assertEqual((b["name"], b["who"], b["job"]), ("引言写手", "jia", "帮我写论文引言"))
        self.assertRegex(b["color"], "^#[0-9a-f]{6}$")
        self.bots.set("jia", self.mine, name="开头写手", job="只写第一段")
        (b,) = self.bots.show("jia")
        self.assertEqual((b["name"], b["job"], b["soul"].splitlines()[0], "我怎么干活" in b["soul"]), ("开头写手", "只写第一段", "只写第一段", True))
        self.bots.set("jia", self.mine, soul="换一句\n\n- 短一点")
        (b,) = self.bots.show("jia")
        self.assertEqual((b["job"], b["soul"]), ("换一句", "换一句\n\n- 短一点\n"), "说明书第一行就是那句话")
        self.bots.drop("jia", self.mine)
        self.assertEqual((self.bots.show("jia"), (folder / "SOUL.md").exists(), json.loads((folder / "bot.json").read_text())["off"]), ([], True, True), "收起来，不真删")
        self.assertEqual(self.changes("jia"), [("add", self.mine), ("set", self.mine), ("set", self.mine), ("drop", self.mine)])
        self.assertEqual(self.bots.make("jia", "开头写手", "又一个")["name"], "开头写手", "收起来的不占名字")

    def test_what_is_turned_away(self):
        for name, job in (("", "x"), ("长" * 21, "x"), ("引言写手", "x"), (" 引言写手 ", "x"), ("Orchestrator", "x"), ("writer", "x"), ("新的", " "), ("新的", "长" * 201)):
            with self.assertRaises(Refused, msg=(name, job)):
                self.bots.make("jia", name, job)
        self.assertEqual(self.bots.make("yi", "引言写手", "x" * 200)["who"], "yi", "别人可以用同一个名字")
        self.assertEqual(self.bots.make("jia", "../../x", "x")["name"], "../../x", "名字不拿来拼路径")
        for id in ("../x", "unknown", "b000000", ""):
            with self.assertRaises(LookupError, msg=id):
                self.bots.set("jia", id, name="改")

    def test_others_cannot_see_or_touch(self):
        for who in ("yi", "pi"):
            self.assertEqual((self.bots.show(who), self.bots.known(who), self.changes(who)), ([], {}, []))
            for act in (lambda: self.bots.set(who, self.mine, name="x"), lambda: self.bots.drop(who, self.mine)):
                with self.assertRaises(LookupError):
                    act()

    async def test_made_by_saying_so(self):
        text = await self.use(self.public, "make_bot", name="综述写手", job="专门写文献综述")
        self.assertIn("建好了", text)
        self.assertEqual([b["name"] for b in self.bots.show("jia")], ["引言写手", "综述写手"])
        self.assertNotIn("综述写手", str(self.log.since(0, "yi")), "公开的活里叫它建的，别人也只看到建好了")
        self.assertIn("已经有一个", await self.use(self.public, "make_bot", False, name="综述写手", job="x"))

    async def test_its_own_skills(self):
        p = Pass("r9", self.mine, "jia", for_lead(self.mine), private=True)
        await self.use(p, "save_skill", name="开头三式", when=WHEN, body=BODY)
        shelf = self.tmp / "sf/toolbox/bots" / self.mine
        self.assertTrue((shelf / ".agents/skills/开头三式/SKILL.md").exists())
        for args, has in ((("jia", True, self.mine), True), (("jia", True, "write"), False), (("jia", False, self.mine), False)):
            self.assertEqual(str(shelf) in self.box.kit(*args).dirs, has, args)
        (got,) = self.box.library("jia")["skills"]
        self.assertEqual((got["name"], got["only"], self.names("yi")), ("开头三式", f"jia/{self.mine}", []))
        with self.assertRaises(Refused):
            self.box.switch("yi", "skill", "开头三式", False, got["only"])
        self.box.switch("jia", "skill", "开头三式", False, got["only"])
        self.assertFalse((shelf / ".agents/skills/开头三式").exists())
        self.box.switch("jia", "skill", "开头三式", True, got["only"])
        await self.use(p, "save_skill", name="开头三式", when=WHEN, body="新版", share=True, replace=True)
        (got,) = self.box.library("yi")["skills"]
        self.assertEqual((got["name"], got["bot"]), ("开头三式", ""), "给了全组，也不说是哪个 Bot 做的")

    async def test_the_boss_hands_it_work_and_nobody_else_can_tell(self):
        from tests.test_agents import Script, jobs
        from backend.agents.codex import Turn
        agent, seen = Script(self.tools), {}
        crew = Crew(agent, self.tools, self.log, toolbox=self.box)

        async def lead(p, words):
            seen[p.run] = p.private, p.tools
            if p.bot == "main":
                await agent.use(p, "dispatch", why="写", jobs=jobs("写一段", bot=self.mine))
                seen["got"] = await agent.collect(p)
            else:
                await agent.use(p, "write_paragraph", segs=["鲜明的一段"], part="引言")
            return Turn("end_turn", "好了")
        agent.lead = lead
        out = await crew.run(said("r1", "main", "jia", "写一段", private=False))
        self.assertEqual((out["ok"], out["missing"], seen["got"][0]["交的"]["line"]), (True, [], "好了"))
        self.assertEqual(seen["r1/1.1"], (False, for_lead("write")), "结果要交回大家看得到的活，私下的东西不能用")
        start, para = (next(e for e in self.log.of("r1/1.1", "jia") if e.kind == k) for k in ("start", "para"))
        self.assertEqual((start.data["bot"], para.data["segs"]), (self.mine, ["鲜明的一段"]))
        for who in ("yi", "pi", ""):
            others = self.log.since(0, who)
            self.assertEqual({e.run for e in others}, {"r1"})
            self.assertFalse(any(word in str([e.data for e in others]) for word in (self.mine, "引言写手", "鲜明的一段", "1.1")), who)
        # 别人的总管连名字都报不出来
        text, ok = await self.tools.call(Pass("r2", "main", "yi", for_lead("main")), "dispatch", {"why": "x", "jobs": jobs("x", bot=self.mine)})
        self.assertFalse(ok)

    async def test_talking_to_it_is_always_private_and_it_knows_who_it_is(self):
        async with Desk(self.tools, self.log, "/tmp", mode="codex") as d:
            o = said("r1", self.mine, "jia", "在吗", private=False)
            self.assertEqual((await d.run(o))["line"], "收到：在吗")
            sid = d.chats("").of("jia", self.mine)[0]
            setup = json.loads((await d._now[""].crew.agent.ask(sid, "env")).text)["SETUP"]
            for words in ("你叫“引言写手”", "帮我写论文引言", "跟你说话的是甲", "只有他看得到"):
                self.assertIn(words, setup["prompt"])
            self.bots.set("jia", self.mine, job="只写结尾")
            await d.run(said("r2", self.mine, "jia", "还在吗", private=True))
            self.assertEqual(d.chats("").of("jia", self.mine), [sid], "还是原来那段聊天")
            self.assertIn("只写结尾", json.loads((await d._now[""].crew.agent.ask(sid, "env")).text)["SETUP"]["prompt"])
        self.assertEqual(self.log.since(0, "pi"), [])

    async def test_custom_bot_modules_and_permissions_persist_and_drive_crew(self):
        from tests.test_agents import Script, jobs
        from backend.agents.codex import Turn
        created = self.bots.make(
            "jia", "计量助手", "跑统计并存表", mark="计",
            modules=["memory", "stats", "tables"], can_write_draft=False, can_save_table=True,
        )
        bid = created["id"]
        saved = json.loads((self.tmp / "sf/toolbox/bots" / bid / "bot.json").read_text(encoding="utf8"))
        self.assertEqual((saved["modules"], saved["canWriteDraft"], saved["canSaveTable"], saved["mark"]),
                         (["memory", "stats", "tables"], False, True, "计"))
        shown = next(b for b in self.bots.show("jia") if b["id"] == bid)
        self.assertEqual((shown["modules"], shown["canWriteDraft"], shown["canSaveTable"], shown["mark"]),
                         (["memory", "stats", "tables"], False, True, "计"))

        agent, seen = Script(self.tools), {}
        crew = Crew(agent, self.tools, self.log, toolbox=self.box)

        async def lead(p, words):
            seen[p.run, "lead"] = p.tools
            await agent.use(p, "dispatch", why="查", jobs=jobs("跑回归"))
            await agent.collect(p)
            return Turn("end_turn", "完成")

        real_open = agent.open

        async def open_(instructions, token, kit=None):
            p = self.tools.find(f"Bearer {token}")
            if p.sub:
                seen[p.run, "sub"] = p.tools
            return await real_open(instructions, token)

        agent.lead, agent.open = lead, open_
        await crew.run(said("r1", bid, "jia", "跑回归", private=True))
        self.assertTrue({"run_regression", "save_table", "read_table", "read_memory"} <= seen["r1", "lead"])
        self.assertFalse({"write_paragraph", "search_notes"} & seen["r1", "lead"])
        self.assertTrue({"run_regression", "read_table", "read_draft", "run_code"} <= seen["r1", "sub"])
        self.assertFalse({"save_table", "write_paragraph"} & seen["r1", "sub"])

        self.bots.set("jia", bid, modules=["norms", "notes"], can_write_draft=True, can_save_table=False)
        resaved = json.loads((self.tmp / "sf/toolbox/bots" / bid / "bot.json").read_text(encoding="utf8"))
        self.assertEqual((resaved["modules"], resaved["canWriteDraft"], resaved["canSaveTable"]),
                         (["norms", "notes"], True, False))
        await crew.run(said("r2", bid, "jia", "写正文", private=True, thread="t2"))
        self.assertTrue({"write_paragraph", "search_skills", "search_notes"} <= seen["r2", "lead"])
        self.assertFalse({"run_regression", "save_table"} & seen["r2", "lead"])

    async def test_preset_override_affects_crew_and_resets_cleanly(self):
        from tests.test_agents import Script
        from backend.agents.codex import Turn
        custom_soul = "# 严审专员\n先核对每一张表再给旁注。"
        self.bots.set(
            "jia", "check",
            name="严审专员", mark="严", job="先查数字再下结论",
            modules=["memory", "tables", "checks", "stats"],
            can_write_draft=True, can_save_table=False, soul=custom_soul,
        )
        ov = self.bots.preset_overrides()
        self.assertIn("check", ov)
        self.assertEqual((ov["check"]["name"], ov["check"]["mark"], ov["check"]["canWriteDraft"]), ("严审专员", "严", True))
        sp = self.bots.spec("check")
        self.assertEqual((sp["customized"], sp["modules"], sp["canWriteDraft"]), (True, ["memory", "tables", "checks", "stats"], True))
        self.assertEqual(self.bots.soul("check").strip(), custom_soul)
        with self.assertRaises(Refused):
            self.bots.make("jia", "严审专员", "x")

        agent, seen = Script(self.tools), {}
        crew = Crew(agent, self.tools, self.log, toolbox=self.box)
        real_open = agent.open

        async def open_(instructions, token, kit=None):
            p = self.tools.find(f"Bearer {token}")
            seen[p.run] = (instructions, p.tools)
            return await real_open(instructions, token)

        agent.open = open_
        agent.lead = lambda p, words: asyncio.sleep(0, Turn("end_turn", "审好了"))
        await crew.run(said("r1", "check", "jia", "查一下", private=False))
        self.assertIn("先核对每一张表再给旁注。", seen["r1"][0])
        self.assertTrue({"run_regression", "write_paragraph", "check_ready"} <= seen["r1"][1])
        self.assertNotIn("save_table", seen["r1"][1])

        self.bots.set("jia", "check", reset=True)
        self.assertEqual(self.bots.preset_overrides(), {})
        self.assertFalse((self.tmp / "sf/toolbox/presets/check").exists())
        reset_sp = self.bots.spec("check")
        self.assertEqual((reset_sp["customized"], reset_sp["name"], reset_sp["mark"], reset_sp["canWriteDraft"], reset_sp["modules"]),
                         (False, "Verifier", "V", False, ["memory", "tables", "checks"]))
        await crew.run(said("r2", "check", "jia", "再查", private=False, thread="t2"))
        self.assertNotIn("先核对每一张表再给旁注。", seen["r2"][0])
        self.assertFalse({"run_regression", "write_paragraph"} & seen["r2"][1])


if __name__ == "__main__":
    unittest.main()
