"""Research project authorization and durable workflow, in a disposable database."""
import base64
import io
import json
import os
import runpy
import secrets
import tempfile
import unittest
from contextlib import contextmanager, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

from backend.agents import lock
from backend.agents.codex import Turn, split_command
from backend.team.client import Said
from backend.team.research import endpoint
from services.common.identity import person
from services.common.web import No
from services.files.research import execute


class Research(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "files.db"
        self.project = self.call("create", members=["student"], title="观测", direction="样区")

    def call(self, op, uid="mentor", group="A", project=None, **data):
        actor = person(uid, uid, "mentor" if uid == "mentor" else "member")
        roster = [dict(id=x, name=x, me=x == uid) for x in ("mentor", "student", "other")]
        p = project or getattr(self, "project", {})
        response = execute(self.path, group, actor, roster, dict(
            op=op, rev=p.get("rev"), project=p.get("id") if op != "create" else None, **data))
        if op == "download":
            return response.body
        return json.loads(response.body)["project"]

    def test_access(self):
        for op, uid, group in [("list", "other", "A"), ("list", "mentor", "B"),
                               ("anchor", "student", "A"), ("edit", "student", "A")]:
            with self.subTest(op=op, uid=uid), self.assertRaises(No):
                self.call(op, uid, group)
        self.assertEqual(self.call("list", "student")["anchors"], [])
        stale = self.project
        self.project = self.call("anchor", kind="", text="")
        with self.assertRaises(No):
            self.call("message", project=stale, text="过期")
        self.project = self.call("edit", members=[], title="重命名")
        with self.assertRaises(No):
            self.call("list", "student")

    def test_files(self):
        for name in ("..", "../outside", "D:\\outside", "a/b"):
            with self.assertRaises(No):
                self.call("upload", name=name, content="")
        self.project = self.call("folders", names=["实验"])
        folder = self.project["folders"][0]["id"]
        for raw in (b"root-1", b"root-2"):
            self.project = self.call("upload", "student", name="a.csv", folder="",
                                     content=base64.b64encode(raw).decode())
        for raw in (b"first", b"second"):
            self.project = self.call("upload", "student", name="a.csv", folder=folder,
                                     content=base64.b64encode(raw).decode())
        self.project = self.call("rename", id=folder, name="实验记录")
        self.project = self.call("removeFolder", id=folder)
        self.project = self.call("upload", "student", name="a.csv", folder="",
                                 content=base64.b64encode(b"root-3").decode())
        self.project = self.call("edit", title="重命名", members=["student"])
        self.assertEqual([f["version"] for f in self.project["files"]], [1, 2, 1, 2, 3])
        one, two = self.project["files"][2], self.project["files"][3]
        self.assertEqual(self.call("download", id=one["id"]), b"first")
        self.assertEqual(self.call("download", "student", id=two["id"]), b"second")
        self.assertEqual(self.call("download", "student", id=self.project["files"][-1]["id"]), b"root-3")
        another = self.call("create", title="新项目", members=["student"])
        self.assertFalse(another["files"])
        with self.assertRaises(No):
            self.call("download", project=another, id=two["id"])
        with self.assertRaises(No):
            self.call("download", "other", id=one["id"])

    def test_task(self):
        self.project = self.call("anchor", kind="方法")
        self.project = self.call("assign", title="复核", anchor=self.project["anchors"][0]["id"])
        key = self.project["tasks"][0]["id"]
        self.project = self.call("claim", "student", id=key)
        with self.assertRaises(No):
            self.call("submit", "student", files=["foreign"], id=key)
        for op in ("progress", "submit", "return", "submit", "final"):
            uid = "mentor" if op in ("final", "return") else "student"
            if uid == "mentor":
                with self.assertRaises(No):
                    self.call(op, "student", id=key)
            self.project = self.call(op, uid, id=key)
        self.assertEqual(self.call("list", "student")["tasks"][0]["state"], "已定稿")

    def test_command(self):
        path = str(Path("D:/test dir") / "adapter.py")
        self.assertEqual(split_command(f'python "{path}"'), ["python", path])
        if os.name == "nt":
            self.assertEqual(split_command(r"D:\test\python.exe app.py")[0], r"D:\test\python.exe")


class ResearchProxyTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db_path = self.root / "files.db"
        self.codex_home = self.root / "local" / "codex"
        self.ids = {"pi": "1" * 32, "20269999": "2" * 32}
        self.env = patch.dict(os.environ, SF_CODEX_HOME=str(self.codex_home), SF_AGENT="replay")
        self.env.start()
        self.addCleanup(self.env.stop)
        for k in ("CODEX_API_KEY", "OPENAI_API_KEY"):
            if k in os.environ:
                p = patch.dict(os.environ, {k: ""})
                p.start()
                self.addCleanup(p.stop)

    def _app_for(self, user, group="alpha"):
        db_path, ids = self.db_path, self.ids

        class FakeClient:
            def _mine(self):
                return {}

            def _run(self, payload):
                actor = person(user, user, "mentor" if user == "pi" else "member")
                roster = [dict(id=ids[u], name=u, me=u == user) for u in ids]
                try:
                    return execute(db_path, group, actor, roster, payload)
                except No as e:
                    raise Said(e.status, str(e)) from None

            def ask(self, method, path, payload, timeout=90):
                return json.loads(self._run(payload).body)

            @contextmanager
            def _send(self, method, path, payload, headers, timeout=90):
                resp = self._run(json.loads(payload))
                yield SimpleNamespace(read=lambda: resp.body, headers={"content-disposition": resp.headers["content-disposition"]})

        class _No(Exception):
            def __init__(self, status, why):
                self.status, self.why = status, why

        def who(r):
            return r.query_params["as"]

        async def body(r, **want):
            return json.loads(await r.body())

        app = Starlette(
            exception_handlers={_No: lambda _, e: JSONResponse({"error": e.why}, e.status)},
            routes=[Route("/api/research", endpoint(who, body, _No), methods=["POST"])],
        )
        app.state.link = SimpleNamespace(client=FakeClient(), who=user, note={"group": group})
        return app

    async def test_personal_bot_isolation_and_ai_guards(self):
        mentor_app = self._app_for("pi")
        student_app = self._app_for("20269999")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=mentor_app), base_url="http://127.0.0.1") as mentor, \
                   httpx.AsyncClient(transport=httpx.ASGITransport(app=student_app), base_url="http://127.0.0.1") as student:
            p1 = (await mentor.post("/api/research?group=alpha&as=pi", json=dict(
                op="create", title="湿地观测", direction="春季水位", members=[self.ids["20269999"]]))).json()["project"]
            p2 = (await mentor.post("/api/research?group=alpha&as=pi", json=dict(
                op="create", title="林地调查", direction="样方", members=[self.ids["20269999"]]))).json()["project"]
            p1 = (await mentor.post("/api/research?group=alpha&as=pi", json=dict(
                op="anchor", project=p1["id"], rev=p1["rev"], kind="研究问题", text="浅滩面积与停留时间"))).json()["project"]
            txt = (await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="upload", project=p1["id"], rev=p1["rev"], folder="", name="notes.csv",
                content=base64.b64encode("plot,n\nA,5\n".encode()).decode()))).json()["project"]
            fid_txt = txt["files"][0]["id"]
            bin_p = (await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="upload", project=p1["id"], rev=txt["rev"], folder="", name="raw.bin",
                content=base64.b64encode(b"\xff\xfe\x00\x01").decode()))).json()["project"]
            fid_bin = bin_p["files"][1]["id"]
            big_p = (await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="upload", project=p1["id"], rev=bin_p["rev"], folder="", name="big.txt",
                content=base64.b64encode(b"x" * 70000).decode()))).json()["project"]
            fid_big = big_p["files"][2]["id"]

            # Student (real student ID, not jia/yi) creates a personal Bot in p1
            created = await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="bot", project=p1["id"], rev=big_p["rev"], name=" 统计核对助手 ", job="核对字段和单位"))
            self.assertEqual(created.status_code, 200)
            bot_id = created.json()["bots"][0]["id"]
            self.assertEqual(created.json()["bots"][0]["name"], "统计核对助手")

            # Isolated from p2 and from mentor
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="list", project=p2["id"]))).json()["bots"], [])
            self.assertEqual((await mentor.post("/api/research?group=alpha&as=pi", json=dict(
                op="list", project=p1["id"]))).json()["bots"], [])

            # Consent, stale rev, binary, oversized, >5 files, foreign file all rejected
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, question="检查", files=[fid_txt]))).status_code, 409)
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=0, id=bot_id, consent=True, question="检查", files=[fid_txt]))).status_code, 409)
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, consent=True, question="检查", files=[fid_bin]))).status_code, 422)
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, consent=True, question="检查", files=[fid_big]))).status_code, 422)
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, consent=True, question="检查", files=["missing"]))).status_code, 422)
            self.assertEqual((await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, consent=True, question="检查", files=[fid_txt] * 6))).status_code, 422)

            # Unconfigured model returns explicit 503 with manual fallback, no fake answer
            no_model = await student.post("/api/research?group=alpha&as=20269999", json=dict(
                op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, consent=True, question="请复核", files=[fid_txt]))
            self.assertEqual(no_model.status_code, 503)
            self.assertIn("未配置模型", no_model.json()["error"])
            self.assertIn("手动", no_model.json()["error"])

            # Configured Codex bridge receives anchors + selected file and stores chat locally only
            captured = {}

            class StubCodex:
                def __init__(self, mcp_url, who=""):
                    captured["mcp_url"] = mcp_url
                    captured["who"] = who

                async def __aenter__(self):
                    return self

                async def __aexit__(self, *_):
                    return None

                async def open(self, instructions, token):
                    captured["instructions"] = instructions
                    return "sess-1"

                async def ask(self, session, prompt):
                    captured["prompt"] = json.loads(prompt)
                    return Turn("end_turn", "复核完成：字段完整。")

            lock.write(lock.home("20269999").parent / "api_key.json", json.dumps({"key": "sk-" + "a" * 30}))
            with patch.dict(os.environ, SF_AGENT="codex"), patch("backend.team.research.Codex", StubCodex):
                ok = await student.post("/api/research?group=alpha&as=20269999", json=dict(
                    op="ask", project=p1["id"], rev=big_p["rev"], id=bot_id, consent=True, question="请复核数据", files=[fid_txt]))
            self.assertEqual(ok.status_code, 200)
            self.assertEqual(ok.json()["chat"][-1], {"question": "请复核数据", "answer": "复核完成：字段完整。", "bot": "统计核对助手"})
            self.assertEqual(captured["who"], "20269999")
            self.assertEqual(captured["prompt"]["title"], "湿地观测")
            self.assertEqual(captured["prompt"]["锚点"], [["研究问题", "浅滩面积与停留时间"]])
            self.assertEqual(captured["prompt"]["资料"], [["notes.csv", "plot,n\nA,5\n"]])
            # Private chat never enters server SQLite or mentor view
            self.assertNotIn("请复核数据", self.db_path.read_bytes().decode("utf-8", errors="ignore"))
            self.assertEqual((await mentor.post("/api/research?group=alpha&as=pi", json=dict(
                op="list", project=p1["id"]))).json()["chat"], [])

    async def test_auth_research_roster_opaque_ids(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch.dict(os.environ, SF_SERVER_DATA=folder, SF_GROUP_ID="alpha"):
                with redirect_stdout(io.StringIO()):
                    service = runpy.run_module("services.auth.main")
                from services.auth.invite import create
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=service["app"]), base_url="http://local") as client:
                    reg = await client.post("/auth/register", json=dict(
                        group="alpha", person="20268888", password=secrets.token_urlsafe(16), invite=create(), name="周同学"))
                    self.assertEqual(reg.status_code, 200)
                    token = reg.json()["token"]
                    headers = {"Authorization": f"Bearer {token}"}
                    r1 = await client.get("/auth/research?group=alpha", headers=headers)
                    r2 = await client.get("/auth/research?group=alpha", headers=headers)
                    self.assertEqual(r1.status_code, 200)
                    self.assertNotIn("20268888", r1.text)
                    self.assertEqual(r1.json(), r2.json())
                    me = next(m for m in r1.json()["members"] if m["me"])
                    self.assertEqual(len(me["id"]), 32)
                    self.assertEqual((await client.get("/auth/research?group=beta", headers=headers)).status_code, 403)
                    await client.post("/auth/logout", json={"refresh": reg.json()["refresh"]})
                    self.assertEqual((await client.get("/auth/research?group=alpha", headers=headers)).status_code, 401)
