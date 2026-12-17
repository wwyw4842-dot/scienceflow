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
        self.send_response({GOOD: 200, LIMITED: 403}.get((self.headers.get("Authorization") or "").removeprefix("Bearer "), 401))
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
        self.port = web.server_port
        for p in (mock.patch.dict(os.environ, {"SF_CODEX_HOME": str(self.home)}), mock.patch.object(keys, "URL", f"http://127.0.0.1:{web.server_port}/")):
            p.start()
            self.addCleanup(p.stop)
        os.environ.pop("CODEX_API_KEY", None)
        os.environ.pop("OPENAI_BASE_URL", None)
        os.environ.pop("CODEBUDDY_API_KEY", None)
        os.environ.pop("CODEBUDDY_BASE_URL", None)
        os.environ.pop("CODEBUDDY_MODEL", None)
        os.environ.pop("SF_MODEL", None)
        self.web = TestClient(app, base_url="http://127.0.0.1:8766")

    def put(self, key, url="", **more):
        body = {"key": key, **({"url": url} if url else {})}
        return self.web.put("/api/key?as=pi", json=body, **more)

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
        for who in ("?as=someone", "?as=pi&as=jia"):
            self.assertEqual(self.web.put(f"/api/key{who}", json={"key": GOOD}).status_code, 403, who)
        self.assertIsNone(keys.current("pi"))
        self.assertEqual(self.put(GOOD, headers={"origin": "https://cli.local"}).status_code, 200)
        self.assertEqual(keys.current("pi"), GOOD)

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

    def test_custom_url_and_key_kept_only_for_same_endpoint(self):
        seen: list[tuple[str, str | None]] = []
        gw_key = "sk-gateway-valid-00000000GWOK"

        class Gateway(BaseHTTPRequestHandler):
            def do_GET(self):
                auth = self.headers.get("Authorization")
                seen.append((self.path, auth))
                ok = self.path == "/v1/models" and (auth in (f"Bearer {gw_key}", None))
                self.send_response(200 if ok else 401)
                self.end_headers()

            def log_message(self, *_):
                pass

        gw = HTTPServer(("127.0.0.1", 0), Gateway)
        threading.Thread(target=gw.serve_forever, daemon=True).start()
        self.addCleanup(gw.server_close)
        self.addCleanup(gw.shutdown)
        base = f"http://127.0.0.1:{gw.server_port}/v1"

        # 末尾多余斜杠或误贴 /models 自动裁回基础路径，并向自定义网关验活
        r = self.put(gw_key, url=f"  {base}/models/// ")
        self.assertEqual((r.status_code, r.json()["url"], r.json()["tail"], r.json()["checked"]), (200, base, "GWOK", True))
        self.assertEqual(seen[-1], ("/v1/models", f"Bearer {gw_key}"))
        self.assertEqual(keys.current_url("pi"), base)
        env = lock.env(self.home, None, keys.current("pi"), base_url=keys.current_url("pi"))
        cfg = json.loads(env["CODEX_CONFIG"])
        self.assertEqual(env["OPENAI_BASE_URL"], base)
        self.assertEqual(cfg["model_provider"], "custom")
        self.assertEqual(cfg["model_providers"]["custom"], {"name": "Custom", "base_url": base, "wire_api": "responses", "env_key": "CODEX_API_KEY"})

        # 同一端点未重填 key 时，保留已存 key
        r2 = self.put("", url=f"{base}/")
        self.assertEqual((r2.status_code, r2.json()["tail"], keys.current("pi")), (200, "GWOK", gw_key))

        # 切换到另一个远端地址且未重填 key 时，拒绝保存，绝不把旧 key 发往新地址
        r3 = self.put("", url="https://other-gateway.example/v1")
        self.assertEqual(r3.status_code, 422)
        self.assertEqual((keys.current("pi"), keys.current_url("pi")), (gw_key, base))

        # 自定义网关返回 401 时拒存并保留旧配置
        r4 = self.put(WRONG, url=base)
        self.assertEqual(r4.status_code, 422)
        self.assertNotIn(WRONG, r4.text)
        self.assertEqual((keys.current("pi"), keys.current_url("pi")), (gw_key, base))

    def test_local_url_without_key_and_bad_urls(self):
        local = f"http://localhost:{self.port}/v1"
        # 先模拟旧官方 key 留下的 auth.json，切成本机免密自定义地址时必须清理干净
        pi_auth = lock.home("pi") / "auth.json"
        pi_auth.write_text(json.dumps({"OPENAI_API_KEY": GOOD}))
        # 本机服务不填 key 也能存（假 OpenAI 无 Bearer 返回 401 会拒，换一个离线本机端口验证免密保存）
        offline_local = "http://127.0.0.1:1/v1"
        r = self.put("", url=offline_local)
        self.assertEqual((r.status_code, r.json()["set"], r.json()["url"], r.json()["checked"]), (200, True, offline_local, False))
        self.assertFalse(pi_auth.exists())
        self.assertNotIn("tail", r.json())
        self.assertIsNone(keys.current("pi"))
        self.assertEqual(keys.current_url("pi"), offline_local)
        cfg = json.loads(lock.env(self.home, None, keys.current("pi"), base_url=keys.current_url("pi"))["CODEX_CONFIG"])
        self.assertNotIn("env_key", cfg["model_providers"]["custom"])
        # 本机服务若明确返回 401，同样拒存并提示需要 key
        self.assertEqual(self.put("", url=local).status_code, 422)

        for bad in (
            "api.example.com/v1",
            "ftp://api.example.com/v1",
            "https://user:supersecret@api.example.com/v1",
            "https://api.example.com/v1?ak=1",
            "https://api.example.com/v1#frag",
            "https://api.example.com/v1 with space",
        ):
            res = self.put(GOOD, url=bad)
            self.assertEqual(res.status_code, 422, bad)
            self.assertNotIn("supersecret", res.text)
        self.assertEqual(self.web.put("/api/key?as=pi", json={"key": GOOD, "url": 9}).status_code, 400)
        self.assertEqual(self.web.put("/api/key?as=pi", json=[GOOD]).status_code, 400)

    def test_env_base_url(self):
        env_base = f"http://127.0.0.1:{self.port}"
        with mock.patch.dict(os.environ, {"OPENAI_BASE_URL": f"{env_base}/"}):
            st = self.web.get("/api/key?as=pi").json()
            self.assertEqual((st["url"], st["urlEnv"], st["set"]), (env_base, True, True))
            self.assertEqual(self.put(GOOD, url="https://another.example/v1").status_code, 422)
            r = self.put(GOOD)
            self.assertEqual((r.status_code, r.json()["tail"], r.json()["url"], r.json()["urlEnv"]), (200, "WXYZ", env_base, True))

    def test_codebuddy_panel_switch_and_install(self):
        hdr = {"x-sf-providers": "1"}
        cb_key = "cb-secret-key-0000000000CBKY"
        self.put(GOOD)
        with mock.patch.object(keys, "codebuddy_bin", return_value=None):
            p0 = self.web.get("/api/key?as=pi", headers=hdr).json()
            self.assertEqual((p0["active"], p0["codex"]["tail"], p0["codebuddy"]["installed"]), ("codex", "WXYZ", False))
            self.assertEqual(p0["codebuddy"]["downloadUrl"], "https://www.codebuddy.ai/cli")
            self.assertEqual(p0["codebuddy"]["installCmd"], "npm install -g @tencent-ai/codebuddy-code")
            # 未安装且没填凭证时，不能空切过去
            self.assertEqual(self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codebuddy", "useOnly": True}).status_code, 422)

            # 填入 CodeBuddy 官方 key（不会误发往 api.openai.com 报 401），自动切到 codebuddy 且保留原 Codex key
            r1 = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codebuddy", "key": cb_key})
            self.assertEqual((r1.status_code, r1.json()["active"], r1.json()["codebuddy"]["tail"], r1.json()["codex"]["tail"]), (200, "codebuddy", "CBKY", "WXYZ"))
            self.assertEqual(set(keys.every()), {GOOD, cb_key})

            # 自定义兼容网关（贴了 /chat/completions 后缀自动裁回基础路径），生成隔离 models.json
            gw_base = f"http://127.0.0.1:{self.port}/v1"
            r2 = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codebuddy", "key": GOOD, "url": f"{gw_base}/chat/completions"})
            self.assertEqual((r2.status_code, r2.json()["codebuddy"]["url"]), (200, gw_base))
            cb_home = lock.codebuddy_home("pi")
            cb_env = lock.codebuddy_env(cb_home, "glm-5.3", keys.current("pi", "codebuddy"), keys.current_url("pi", "codebuddy"))
            self.assertEqual((cb_env["CODEBUDDY_API_KEY"], cb_env["CODEBUDDY_BASE_URL"], cb_env["CODEBUDDY_MODEL"]), (GOOD, gw_base, "glm-5.3"))
            models = json.loads((cb_home / "models.json").read_text(encoding="utf8"))["models"][0]
            self.assertEqual((models["url"], models["apiKey"], (cb_home / "models.json").stat().st_mode & 0o777), (f"{gw_base}/chat/completions", GOOD, 0o600))

            # CodeBuddy 本机免密地址自动注入占位 key="local"，防止 CLI 因空 key 拒开会话
            local_env = lock.codebuddy_env(cb_home, None, None, "http://127.0.0.1:11434/v1")
            local_models = json.loads((cb_home / "models.json").read_text(encoding="utf8"))["models"][0]
            self.assertEqual((local_env["CODEBUDDY_API_KEY"], local_models["apiKey"]), ("local", "local"))

            # 一键切回 Codex，再删掉 CodeBuddy 凭证，models.json 一并清理，Codex 凭证完好
            r3 = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codex", "useOnly": True})
            self.assertEqual(r3.json()["active"], "codex")
            r4 = self.web.request("DELETE", "/api/key?as=pi", headers=hdr, json={"provider": "codebuddy"})
            self.assertEqual((r4.json()["codebuddy"]["set"], r4.json()["codex"]["tail"], (cb_home / "models.json").exists()), (False, "WXYZ", False))

        # 一键安装动作：成功、失败与超时清理都能准确回报
        class FakeProc:
            pid = 99999
            def __init__(self, rc, out=b"", hang=False):
                self.returncode, self._out, self._hang, self.waited = rc, out, hang, False
            async def communicate(self):
                if self._hang:
                    await asyncio.sleep(3600)
                return self._out, b""
            async def wait(self):
                self.waited = True
                return self.returncode

        with mock.patch("shutil.which", return_value="/usr/local/bin/npm"), \
             mock.patch("asyncio.create_subprocess_exec", return_value=FakeProc(0)) as spawn, \
             mock.patch.object(keys, "codebuddy_bin", return_value="/usr/local/bin/codebuddy"):
            ok_res = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codebuddy", "install": True})
            self.assertEqual((ok_res.status_code, ok_res.json()["codebuddy"]["installed"], ok_res.json()["active"]), (200, True, "codebuddy"))
            self.assertEqual(spawn.call_args.args, ("/usr/local/bin/npm", "install", "-g", "--no-audit", "--no-fund", "@tencent-ai/codebuddy-code"))
            self.assertTrue(spawn.call_args.kwargs.get("start_new_session"))

        with mock.patch("shutil.which", return_value="/usr/local/bin/npm"), \
             mock.patch("asyncio.create_subprocess_exec", return_value=FakeProc(1, b"EACCES permission denied")), \
             mock.patch.object(keys, "codebuddy_bin", return_value=None):
            bad_res = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codebuddy", "install": True})
            self.assertEqual(bad_res.status_code, 422)
            self.assertIn("EACCES", bad_res.json()["error"])

    def test_custom_gateway_model_autodiscovery_and_switch(self):
        hdr = {"x-sf-providers": "1"}
        gw_key = "sk-gateway-models-00000000MODL"

        class ModelGateway(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/v1/models" and self.headers.get("Authorization") == f"Bearer {gw_key}":
                    payload = json.dumps({
                        "object": "list",
                        "data": [
                            {"id": "bge-m3-embed"},
                            {"id": "Qwen3.8-flash"},
                            {"id": "Deepseek-v4.1-flash"},
                            {"id": "qwen3.7-plus"},
                        ],
                    }).encode("utf8")
                    self.send_response(200)
                    self.send_header("content-type", "application/json")
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                self.send_response(401)
                self.end_headers()

            def log_message(self, *_):
                pass

        gw = HTTPServer(("127.0.0.1", 0), ModelGateway)
        threading.Thread(target=gw.serve_forever, daemon=True).start()
        self.addCleanup(gw.server_close)
        self.addCleanup(gw.shutdown)
        base = f"http://127.0.0.1:{gw.server_port}/v1"

        # 未填模型时：自动跳过 embedding 模型并选中首个可用对话模型，同时带回完整可选模型列表
        r1 = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codex", "key": gw_key, "url": base, "model": ""})
        self.assertEqual(r1.status_code, 200)
        c1 = r1.json()["codex"]
        self.assertEqual((c1["model"], c1["models"]), ("Qwen3.8-flash", ["bge-m3-embed", "Qwen3.8-flash", "Deepseek-v4.1-flash", "qwen3.7-plus"]))
        self.assertEqual(keys.current_model("pi", "codex"), "Qwen3.8-flash")

        # 同一网关免重填 key 一键切换模型
        r2 = self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codex", "key": "", "url": base, "model": "qwen3.7-plus"})
        self.assertEqual((r2.status_code, r2.json()["codex"]["model"], r2.json()["codex"]["tail"]), (200, "qwen3.7-plus", "MODL"))
        self.assertEqual(keys.current_model("pi", "codex"), "qwen3.7-plus")
        cfg = json.loads(lock.env(self.home, keys.current_model("pi"), keys.current("pi"), base_url=keys.current_url("pi"))["CODEX_CONFIG"])
        self.assertEqual(cfg["model"], "qwen3.7-plus")

        # 非法模型名拒绝保存
        self.assertEqual(self.web.put("/api/key?as=pi", headers=hdr, json={"provider": "codex", "key": "", "url": base, "model": "bad model"}).status_code, 422)
        self.assertEqual(keys.current_model("pi", "codex"), "qwen3.7-plus")


if __name__ == "__main__":
    unittest.main()
