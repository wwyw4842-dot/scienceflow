"""三台电脑连一台服务器：真的开起来，走一遍登录、发 key、传文件、同步、权限、断网补发。"""
import importlib.util
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KEY = "sk-test-" + "a" * 30
READY = all(importlib.util.find_spec(x) for x in ("jwt", "httpx", "cryptography", "uvicorn", "starlette"))


def free() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@unittest.skipUnless(READY, "没装 services/requirements.txt")
class MemberRoutes(unittest.IsolatedAsyncioTestCase):
    async def test_late_members(self):
        from types import SimpleNamespace
        import httpx
        from starlette.applications import Starlette
        from starlette.exceptions import HTTPException
        from backend.team.web import routes

        async def ask(method, path):
            self.assertEqual((method, path), ("GET", "/auth/members?group=alpha"))
            if switch:
                link.note["group"] = "beta"
                link.client = object()
            return {"members": [{"name": "组内代号"}]}

        app = Starlette(routes=routes(lambda r: None, lambda r: "jia", None, None, HTTPException))
        link = app.state.link = SimpleNamespace(client=object(), note={"group": "alpha"}, who="jia", ask=ask)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
            path = "/api/team/members?group=alpha"
            switch = False
            self.assertEqual((await client.get(path)).status_code, 200)
            switch = True
            late = await client.get(path)
            self.assertEqual(late.status_code, 409)
            self.assertNotIn("组内代号", late.text)
            self.assertEqual((await client.get(path)).status_code, 403)
            link.client = None
            self.assertEqual((await client.get("/api/team/members?group=beta")).status_code, 403)


class Placed(unittest.TestCase):
    def test_own_paragraph_takes_the_servers_place(self):
        """自己写的一段，从服务器转回来时记一笔排在哪；别的不记"""
        from backend.agents.events import Log
        from backend.team.link import Link
        log = Log()
        link = Link.__new__(Link)
        link.log, link.note = log, {"person": {"id": "jia"}, "refresh": "x", "machine": "3f2a"}
        para = log.add("r1", "para", n=1, how="add", segs=["一"])
        log.add("r1", "talk", text="好")
        for kind, seq in (("para", para.seq), ("talk", 2)):
            link._take({"seq": 1, "id": "x", "who": "jia", "kind": "event", "at": "", "data": {"run": "jia-3f2a-r1", "kind": kind, "at": "", "data": {}, "from": "3f2a", "seq": seq}})
        self.assertEqual([(e.run, e.kind, e.data) for e in log.events[2:]], [("r1", "placed", {"seq": para.seq})])


@unittest.skipUnless(READY, "没装 services/requirements.txt")
class Team(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp, cls.up = Path(tempfile.mkdtemp()), []
        cls.addClassCleanup(shutil.rmtree, cls.tmp, ignore_errors=True)
        cls.addClassCleanup(lambda: [cls.off(p) for p in cls.up])
        names = ("gateway", "auth", "vault", "files", "relay")
        cls.ports = {n: free() for n in (*names, "pi", "jia", "yi")}
        cls.env = {**os.environ, "SF_SERVER_DATA": str(cls.tmp / "srv"), "PYTHONUTF8": "1", **{f"SF_{n.upper()}_URL": f"http://127.0.0.1:{cls.ports[n]}" for n in names}}
        cls.env["SF_GROUP_ID"] = "test"
        cls.env["SF_GROUPS"] = json.dumps({"test": cls.env["SF_GATEWAY_URL"], "mismatch": cls.env["SF_GATEWAY_URL"]})
        cls.env.pop("CODEX_API_KEY", None)
        for n in names:
            cls.serve(n)
        for p in ("pi", "jia", "yi"):
            cls.up.append(subprocess.Popen([sys.executable, "-m", "backend.agents.page"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                           env={**cls.env, "SF_AGENT": "replay", "SF_PORT": str(cls.ports[p]), "SF_CODEX_HOME": str(cls.tmp / p / "codex")}))
        cls.until(lambda: cls.ask("pi", "GET", "/health", at="gateway")[0] == 200 and all(cls.ask(p, "GET", "/api/team")[0] == 200 for p in ("pi", "jia", "yi")), 40)
        for p in ("pi", "jia", "yi"):
            code, got = cls.ask(p, "POST", "/api/team/login", {"group": "test", "person": p, "password": "x"})
            assert code == 200, got

    @classmethod
    def serve(cls, n):
        p = subprocess.Popen([sys.executable, "-m", "uvicorn", f"services.{'auth_fake' if n == 'auth' else n}.main:app", "--port", str(cls.ports[n]), "--log-level", "error"],
                             cwd=ROOT, env=cls.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.up.append(p)
        return p

    @staticmethod
    def off(p):
        p.send_signal(signal.SIGTERM)
        try:
            p.wait(8)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()

    @classmethod
    def ask(cls, who, method, path, b=None, raw=None, at=None):
        data = raw if raw is not None else None if b is None else json.dumps(b).encode()
        url = f"http://127.0.0.1:{cls.ports[at or who]}{path}{'&' if '?' in path else '?'}as={who}"
        r = urllib.request.Request(url, data, {"content-type": "application/json" if raw is None else "application/octet-stream"}, method=method)
        try:
            with urllib.request.urlopen(r, timeout=20) as x:
                got, code = x.read(), x.status
        except urllib.error.HTTPError as e:
            with e:
                got, code = e.read(), e.code
        except OSError:
            return 0, {}
        try:
            return code, json.loads(got)
        except ValueError:
            return code, got

    @staticmethod
    def until(fine, most=15):
        end = time.monotonic() + most
        while not fine():
            if time.monotonic() > end:
                raise AssertionError("等太久了")
            time.sleep(0.1)

    def act(self, who, act, **more):
        id = str(uuid.uuid4())
        self.assertEqual(self.ask(who, "POST", "/api/act", {"id": id, "act": act, **more})[0], 200)
        return id

    def seen(self, who):
        """这台电脑上记着的动作"""
        rows = (json.loads(x) for x in (self.tmp / who / "events.jsonl").read_text(encoding="utf8").splitlines())
        return {e["data"]["id"]: e["data"] for e in rows if e["kind"] == "act"}

    def test_trusted_group(self):
        for group, status in [("unknown", 404), ("http://127.0.0.1", 404), ("mismatch", 403), ("test", 200)]:
            self.assertEqual(self.ask("jia", "POST", "/api/team/group", {"group": group})[0], status)
        self.assertEqual(self.ask("jia", "GET", "/api/team")[1]["group"], "test")

    def test_same_order_everywhere(self):
        ids = [self.act(p, {"type": "assign", "to": "yi", "text": f"{p}{i}"}) for i in range(3) for p in ("pi", "jia", "yi")]
        self.until(lambda: all(set(ids) <= set(self.seen(p)) for p in ("pi", "jia", "yi")))
        order = [[i for i in self.seen(p) if i in ids] for p in ("pi", "jia", "yi")]
        self.assertEqual(order[0], order[1])
        self.assertEqual(order[1], order[2])

    def test_private_stays_here(self):
        secret = self.act("jia", {"type": "chat", "bot": "write", "text": "只有我知道的话"}, private=True)
        note = self.act("jia", {"type": "message", "to": "pi", "text": "只给张老师的话"}, to="pi")
        self.until(lambda: note in self.seen("pi") and note in self.seen("yi"))
        self.assertEqual(self.seen("pi")[note]["act"]["text"], "只给张老师的话")
        self.assertEqual(self.seen("yi")[note]["act"], {"type": "hidden", "as": "jia"})
        self.assertIn(secret, self.seen("jia"))
        self.assertNotIn(secret, {**self.seen("pi"), **self.seen("yi")})
        self.assertNotIn("只有我知道的话".encode(), b"".join(x.read_bytes() for x in (self.tmp / "srv").rglob("*") if x.is_file()))

    def test_only_teacher_decides(self):
        no = [self.act("jia", {"type": "signoff"}), self.act("jia", {"type": "changeAnchor", "anchor": "sample", "value": "x", "reason": ""})]
        yes = self.act("pi", {"type": "signoff"})
        self.until(lambda: yes in self.seen("jia") and set(no) <= set(self.seen("jia")))
        self.assertEqual({self.seen("jia")[i]["refused"] for i in no}, {"只有张老师能做这件事"})
        self.assertFalse(set(no) & set(self.seen("pi")))
        self.assertEqual(self.ask("jia", "PUT", "/api/team/keys", {"person": "jia", "key": KEY})[0], 403)
        self.assertEqual(self.ask("pi", "GET", "/api/library", at="jia")[0], 403, "甲的电脑上不能当张老师")

    def test_key_arrives_and_leaves(self):
        self.assertEqual(self.ask("pi", "PUT", "/api/team/keys", {"person": "jia", "key": KEY})[0], 200)
        mine = lambda: self.ask("jia", "GET", "/api/key")[1]
        self.until(lambda: mine().get("team") and mine()["tail"] == KEY[-4:], 25)
        self.assertNotIn(KEY, json.dumps(self.ask("pi", "GET", "/api/team/keys")[1]))
        self.assertNotIn(KEY.encode(), b"".join(x.read_bytes() for x in (self.tmp / "srv").rglob("*") if x.is_file()))
        self.ask("pi", "DELETE", "/api/team/keys", {"person": "jia"})
        self.until(lambda: mine()["set"] is False, 25)

    def test_offline_then_catches_up(self):
        relay = self.up[4]
        self.off(relay)
        data = os.urandom(300_000)
        code, row = self.ask("jia", "POST", "/api/files?name=a.csv", raw=data)
        self.assertEqual(code, 200)
        late = self.act("jia", {"type": "assign", "to": "yi", "text": "断网时派的"})
        time.sleep(1)
        self.assertNotIn(late, self.seen("yi"))
        self.up[4] = self.serve("relay")
        self.until(lambda: late in self.seen("yi") and self.ask("yi", "GET", f"/api/file/{row['id']}")[1] == data, 45)
        self.assertEqual(self.ask("yi", "POST", "/api/files/drop", {"id": row["id"]})[0], 403)
        self.ask("jia", "POST", "/api/files/drop", {"id": row["id"]})
        self.until(lambda: not any(x["id"] == row["id"] for x in self.ask("yi", "GET", "/api/files")[1]["files"]))


if __name__ == "__main__":
    unittest.main()
