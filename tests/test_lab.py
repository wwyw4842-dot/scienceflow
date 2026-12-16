"""跑代码、选文件夹、全组的资料。沙箱那几条要先打包过 codex/acp 才跑，别的不用。"""
import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.agents import codex, lab, page  # noqa: E402
from backend.agents.events import Log  # noqa: E402
from backend.agents.files import Files, clean  # noqa: E402
from backend.tools import Pass, Refused, Tools  # noqa: E402

PLAIN = [sys.executable, "-c", "import subprocess, sys; sys.exit(subprocess.call(sys.argv[sys.argv.index('--') + 1:]))"]     # 不隔开，直接跑


class LabTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name).resolve()
        for p in (mock.patch.dict(os.environ, {"SF_CODEX_HOME": f"{self.tmp}/data/codex"}), mock.patch.object(lab, "cli", lambda: PLAIN)):
            p.start()
            self.addCleanup(p.stop)
        self.mine = self.tmp / "我的 数据"
        self.mine.mkdir()
        self.log = Log()
        self.tools = Tools(self.log)
        self.files = Files(self.log)
        self.lab = lab.Lab(self.tools, self.files)
        self.lab.plug_into(self.tools)
        self.run = self.start("jia", "stat")

    def start(self, who, bot, thread=""):
        run = self.log.new_run()
        self.log.only(run, who, thread)
        self.log.add(run, "start", bot=bot, by=who, who=who)
        return Pass(run, bot, who, frozenset(("run_code", "list_files")), private=True)

    async def go(self, code, p=None, **more):
        return await self.tools.call(p or self.run, "run_code", {"title": "算一下", "code": code, **more})

    def kinds(self, kind):
        return [e for e in self.log.events if e.kind == kind]

    async def test_works_in_the_chosen_folder_and_shares_what_it_makes(self):
        (self.mine / "数据.csv").write_text("a\n1\n2\n")
        self.lab.pick("jia", "stat", [str(self.mine)])
        text, ok = await self.go("n = len(open('数据.csv').readlines()) - 1\nprint(n, '行')\nopen('结果.csv', 'w').write('n\\n2')")
        self.assertTrue(ok, text)
        self.assertEqual((self.mine / "结果.csv").read_text(), "n\n2", "就存在人选的文件夹里")
        self.assertEqual(sorted(x.name for x in self.mine.iterdir()), ["数据.csv", "结果.csv"], "不往里面放别的")
        run, ran, kept = self.kinds("run")[0], self.kinds("ran")[0], self.kinds("file")
        self.assertEqual((run.data["title"], run.to, ran.data["ok"], ran.data["out"]), ("算一下", "jia", True, "2 行"))
        self.assertEqual([(e.data["name"], e.data["who"], e.to) for e in kept], [("结果.csv", "jia", "")], "文件大家都看得到，没动过的原始数据不算")
        self.assertEqual(ran.data["files"], [{"id": kept[0].data["id"], "name": "结果.csv", "src": f"/api/file/{kept[0].data['id']}"}])
        self.assertEqual(self.files.at(kept[0].data["id"]).read_text(), "n\n2")

    async def test_failing_code_says_why_without_local_paths(self):
        text, ok = await self.go("raise ValueError('数据是空的')")
        self.assertTrue(ok, "工具没坏，是代码错了，让它自己改")
        self.assertIn("数据是空的", text)
        self.assertNotIn(str(self.tmp), text + str(self.log.events))
        self.assertIs(self.kinds("ran")[0].data["ok"], False)

    async def test_too_long_is_stopped(self):
        with mock.patch.object(lab, "LIMIT", 1):
            async with asyncio.timeout(15):
                await self.go("import time; print('开始', flush=True); time.sleep(60)")
        out = self.kinds("ran")[0].data
        self.assertIs(out["ok"], False)
        self.assertIn("开始", out["out"])

    async def test_takes_a_teammates_file_only_when_asked_and_never_over_yours(self):
        def put(text):
            t = self.files.new()
            t.write_text(text)
            return self.files.keep(t, "表.csv", "yi")
        put("旧的")
        put("乙的")
        self.lab.pick("jia", "stat", [str(self.mine)])
        await self.go("print(1)")
        self.assertEqual(list(self.mine.iterdir()), [])
        await self.go("print(open('表.csv').read())", need=["表.csv"])
        self.assertEqual(self.kinds("ran")[-1].data["out"], "乙的", "用最新的一版")
        (self.mine / "表.csv").write_text("我的")
        await self.go("print(open('表.csv').read())", need=["表.csv"])
        self.assertEqual(self.kinds("ran")[-1].data["out"], "我的")
        text, ok = await self.go("1", need=["没有.csv"])
        self.assertEqual((ok, "没有 没有.csv" in text), (False, True))

    async def test_talks_do_not_share_an_unchosen_folder(self):
        await self.go("open('a.txt', 'w').write('1')")
        other = self.start("jia", "stat", "t2")
        await self.go("import os; print(os.listdir('.'))", other)
        self.assertEqual(self.kinds("ran")[-1].data["out"], "[]")

    def test_pick_remembers_and_refuses_what_holds_logins(self):
        two = self.tmp / "第二个"
        two.mkdir()
        self.lab.pick("jia", "stat", [str(self.mine), str(two), str(self.mine)])
        self.assertEqual(self.lab.folders("jia", "stat"), [self.mine, two])
        self.assertEqual(self.lab.folders("jia", "write/t9"), [self.mine, two], "新对话先用上次选的")
        self.assertEqual(self.lab.folders("yi", "stat"), [], "别人的不带过来")
        self.lab.pick("jia", "stat", [])
        self.assertEqual(self.lab.folders("jia", "stat"), [])
        for bad in (str(self.tmp), str(self.tmp / "data/codex"), "/", str(self.tmp / "没有"), "相对路径"):
            with self.assertRaises(Refused, msg=bad):
                self.lab.pick("jia", "stat", [bad])

    def test_names(self):
        self.assertEqual([clean(x) for x in ("../../a.csv", r"C:\x\表 1.xlsx", ".hidden", "a:b?.png")], ["a.csv", "表 1.xlsx", "hidden", "a_b_.png"])
        for bad in ("", "..", "a/"):
            with self.assertRaises(Refused):
                clean(bad)

    @unittest.skipUnless(codex.BUILT.exists() and sys.platform == "darwin", "要先打包 codex/acp")
    async def test_real_sandbox_keeps_everything_else_out(self):
        secret = self.tmp / "data/secret.txt"
        secret.parent.mkdir(exist_ok=True)
        secret.write_text("看不到")
        self.lab.pick("jia", "stat", [str(self.mine)])
        code = f"""
import os, socket
def t(name, f):
    try: f(); print(name, '行')
    except OSError: print(name, '不行')
t('写这里', lambda: open('x.txt', 'w').write('1'))
t('看别处', lambda: open({str(secret)!r}).read())
t('写别处', lambda: open({str(self.tmp / 'y.txt')!r}, 'w'))
t('看家里', lambda: os.listdir({str(Path.home())!r}))
t('连本机', lambda: socket.create_connection(('127.0.0.1', {self.listen()}), 2))
"""
        with mock.patch.object(lab, "cli", codex.cli):
            os.environ.pop("SF_ACP_COMMAND", None)
            await self.go(code)
        self.assertEqual(self.kinds("ran")[0].data["out"].splitlines(), ["写这里 行", "看别处 不行", "写别处 不行", "看家里 不行", "连本机 不行"])

    def listen(self):
        import socket
        s = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(s.close)
        return s.getsockname()[1]


class FilesPageTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name).resolve()
        p = mock.patch.dict(os.environ, {"SF_CODEX_HOME": f"{self.tmp}/data/codex", "SF_AGENT": "replay"})
        p.start()
        self.addCleanup(p.stop)
        self.web = TestClient(page.app, base_url="http://127.0.0.1:8766")
        self.web.__enter__()
        self.addCleanup(self.web.__exit__, None, None, None)

    def put(self, who, name, data, **more):
        return self.web.post("/api/files", params={"as": who, "name": name}, content=data, headers={"content-type": "application/octet-stream", **more})

    def test_everyone_sees_files_and_only_the_owner_removes(self):
        one = self.put("jia", "表.csv", b"a").json()
        two = self.put("yi", "表.csv", b"<script>").json()
        self.assertEqual((one["v"], two["v"]), (1, 2))
        self.assertEqual([(x["name"], x["who"]) for x in self.web.get("/api/files?as=pi").json()["files"]], [("表.csv", "jia"), ("表.csv", "yi")])
        r = self.web.get(f"/api/file/{two['id']}")
        self.assertEqual((r.content, r.headers["x-content-type-options"], r.headers["content-security-policy"]), (b"<script>", "nosniff", "sandbox"))
        self.assertIn("attachment", r.headers["content-disposition"])
        self.assertEqual(self.web.post("/api/files/drop?as=jia", json={"id": two["id"]}).status_code, 403)
        self.assertEqual(self.web.post("/api/files/drop?as=yi", json={"id": two["id"]}).status_code, 200)
        self.assertEqual(self.web.get(f"/api/file/{two['id']}").status_code, 404)

    def test_refuses_bad_ones(self):
        with mock.patch.object(page, "MOST", 3):
            self.assertEqual(self.put("jia", "大.bin", b"1234").status_code, 413)
        self.assertEqual(self.put("jia", "..", b"1").status_code, 422)
        self.assertEqual(self.put("jia", "a", b"1", origin="https://evil.example").status_code, 403)
        for id in ("f000000000000", "x", "f0.."):
            self.assertEqual(self.web.get(f"/api/file/{id}").status_code, 404)
        self.assertEqual([x.name for x in (self.tmp / "data/files").iterdir()], [], "没收下的不留")

    def test_folder(self):
        mine = self.tmp / "数据"
        mine.mkdir()
        body = {"bot": "stat", "thread": ""}
        self.assertEqual(self.web.post("/api/folder?as=jia", json={**body, "paths": [str(mine)]}).json(), {"folders": [str(mine)]})
        self.assertEqual(self.web.get("/api/folder?as=jia&bot=stat").json(), {"folders": [str(mine)]})
        self.assertEqual(self.web.get("/api/folder?as=yi&bot=stat").json(), {"folders": []})
        self.assertEqual(self.web.post("/api/folder?as=jia", json={**body, "paths": ["/"]}).status_code, 422)
        self.assertEqual(self.web.post("/api/folder?as=jia", json={**body, "how": "drop", "path": str(mine)}).json(), {"folders": []})


if __name__ == "__main__":
    unittest.main()
