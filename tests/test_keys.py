"""填 key 的后端：只用假的 key 和假的 OpenAI。"""
import asyncio
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.agents import keys, lock  # noqa: E402
from backend.agents.page import app  # noqa: E402

GOOD, WRONG, LIMITED = "sk-test-good-0000000000WXYZ", "sk-test-wrong-000000000000", "sk-test-limited-00000000000"


class OpenAI(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response({GOOD: 200, LIMITED: 403}.get(self.headers["Authorization"].removeprefix("Bearer "), 401))
        self.end_headers()

    def log_message(self, *_):
        pass


class KeysTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.home = Path(d.name) / "codex"
        web = HTTPServer(("127.0.0.1", 0), OpenAI)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        self.addCleanup(web.server_close)
        self.addCleanup(web.shutdown)
        for p in (mock.patch.dict(os.environ, {"SF_CODEX_HOME": str(self.home)}), mock.patch.object(keys, "URL", f"http://127.0.0.1:{web.server_port}/")):
            p.start()
            self.addCleanup(p.stop)
        os.environ.pop("CODEX_API_KEY", None)
        self.web = TestClient(app, base_url="http://127.0.0.1:8766")

    def put(self, key, **more):
        return self.web.put("/api/key?as=pi", json={"key": key}, **more)

    def test_fill_use_and_drop(self):
        self.assertEqual(self.web.get("/api/key?as=pi").json(), {"set": False, "env": False})
        r = self.put(f"  {GOOD}\n")
        self.assertEqual((r.status_code, r.json()["tail"], r.json()["checked"]), (200, "WXYZ", True))
        self.assertNotIn(GOOD, r.text + self.web.get("/api/key?as=pi").text)
        file = self.home.parent / "people/pi/api_key.json"
        self.assertEqual(file.stat().st_mode & 0o777, 0o600)
        self.assertEqual([p.name for p in file.parent.iterdir() if p.is_file()], ["api_key.json"])
        self.assertEqual(lock.env(self.home, None, keys.current("pi"))["CODEX_API_KEY"], GOOD)
        self.assertEqual(self.web.request("DELETE", "/api/key?as=pi", json={}).json(), {"set": False, "env": False})
        self.assertIsNone(keys.current("pi"))

    def test_wrong_key_keeps_the_old_one(self):
        self.put(GOOD)
        r = self.put(WRONG)
        self.assertEqual(r.status_code, 422)
        self.assertNotIn(WRONG, r.text)
        self.assertEqual(keys.current("pi"), GOOD)
        for bad in ("", "sk-短", "two words in one key here", "x" * 500):
            self.assertEqual(self.put(bad).status_code, 422, bad)
        self.assertEqual(self.web.put("/api/key?as=pi", json={"key": 3}).status_code, 400)

    def test_saved_but_not_sure(self):
        self.assertIs(self.put(LIMITED).json()["checked"], False)
        with mock.patch.object(keys, "URL", "http://127.0.0.1:1/"):
            self.assertIs(self.put(GOOD).json()["checked"], False)
        self.assertEqual(keys.current("pi"), GOOD)

    def test_environment_wins(self):
        self.put(GOOD)
        with mock.patch.dict(os.environ, {"CODEX_API_KEY": "sk-from-env-000000000000ENVX"}):
            self.assertEqual(self.web.get("/api/key?as=pi").json(), {"set": True, "tail": "ENVX", "env": True})
            self.assertEqual(self.put(GOOD).status_code, 422)

    def test_only_your_own(self):
        self.put(GOOD)
        self.assertEqual(self.web.get("/api/key?as=jia").json(), {"set": False, "env": False}, "别人填没填、最后几位都看不到")
        self.web.request("DELETE", "/api/key?as=jia", json={})
        self.assertEqual((keys.current("pi"), keys.current("jia"), keys.current()), (GOOD, None, None))
        self.assertEqual(keys.every(), [GOOD])

    def test_only_this_computer(self):
        for who in ("?as=someone", "", "?as=pi&as=jia"):
            self.assertEqual(self.web.put(f"/api/key{who}", json={"key": GOOD}).status_code, 403, who)
        for h in ({"origin": "https://evil.example"}, {"host": "evil.example"}, {"sec-fetch-site": "cross-site"}, {"origin": "null"}):
            self.assertEqual(self.put(GOOD, headers=h).status_code, 403, h)
        self.assertEqual(self.web.put("/api/key?as=pi", content=json.dumps({"key": GOOD}), headers={"content-type": "text/plain"}).status_code, 415)
        self.assertIsNone(keys.current("pi"))

    def test_drop_also_clears_what_codex_kept(self):
        self.put(GOOD)
        auth = lock.home("pi") / "auth.json"
        auth.write_text(json.dumps({"OPENAI_API_KEY": GOOD}))
        keys.drop("pi")
        self.assertFalse(auth.exists())
        auth.write_text(json.dumps({"OPENAI_API_KEY": None, "tokens": {}}))   # 用账号登录的，不能误删
        keys.drop("pi")
        self.assertTrue(auth.exists())

    def test_broken_file_counts_as_empty(self):
        self.put(GOOD)
        (self.home.parent / "people/pi/api_key.json").write_text("{坏了")
        self.assertEqual((keys.current("pi"), keys.status("pi")["set"]), (None, False))


if __name__ == "__main__":
    unittest.main()
