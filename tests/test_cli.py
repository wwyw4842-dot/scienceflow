"""`science` CLI 单元测试：模型切换、引擎切换、全局技能文档与自动注册。"""
import contextlib
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.agents import cli, keys  # noqa: E402


class _MockGateway(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/v1/models":
            body = json.dumps({
                "object": "list",
                "data": [{"id": "Deepseek-v4.1-flash"}, {"id": "qwen3.7-plus"}, {"id": "Qwen3.8-flash"}],
            }).encode("utf8")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_response(404)
        self.end_headers()

    def log_message(self, *_):
        pass


class ScienceCliTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name)
        self.home = self.tmp / "sf/codex"
        gw = HTTPServer(("127.0.0.1", 0), _MockGateway)
        threading.Thread(target=gw.serve_forever, daemon=True).start()
        self.addCleanup(gw.server_close)
        self.addCleanup(gw.shutdown)
        self.gw_url = f"http://127.0.0.1:{gw.server_port}/v1"

        p = mock.patch.dict(os.environ, {
            "SF_CODEX_HOME": str(self.home),
            "SCIENCE_URL": "http://127.0.0.1:1",
        })
        p.start()
        self.addCleanup(p.stop)
        for k in ("CODEX_API_KEY", "OPENAI_BASE_URL", "CODEBUDDY_API_KEY", "CODEBUDDY_BASE_URL", "CODEBUDDY_MODEL", "SF_MODEL"):
            os.environ.pop(k, None)

    def run_json(self, *argv: str, stdin_text: str = "") -> tuple[int, dict]:
        out = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO(stdin_text)), contextlib.redirect_stdout(out):
            rc = cli.run_cli([*argv, "--json"])
        return rc, json.loads(out.getvalue())

    def test_skills_get_and_toolbox_install(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rc = cli.run_cli(["skills", "get", "science-cli"])
        self.assertEqual(rc, 0)
        self.assertIn("Science CLI 完整操作指南", out.getvalue())
        self.assertIn("science model set", out.getvalue())

        info = cli.install_global_skill(cli.ROOT, host=False)
        skill_path = Path(info["toolboxSkill"])
        self.assertTrue(skill_path.is_file())
        self.assertIn("science-cli", skill_path.read_text(encoding="utf8"))

    def test_key_model_and_engine_switch_offline(self):
        with mock.patch.object(keys, "codebuddy_bin", return_value="/usr/local/bin/codebuddy"):
            rc, res = self.run_json(
                "key", "set", "--as", "jia", "--provider", "codebuddy",
                "--base-url", self.gw_url, "--key-stdin",
                stdin_text="sk-test-cli-000000000000CLIK\n",
            )
            self.assertEqual((rc, res["ok"]), (0, True))
            self.assertEqual(res["result"]["codebuddy"]["model"], "Deepseek-v4.1-flash")
            self.assertEqual(res["result"]["codebuddy"]["models"], ["Deepseek-v4.1-flash", "qwen3.7-plus", "Qwen3.8-flash"])

            rc2, mlist = self.run_json("model", "list", "--as", "jia")
            self.assertEqual((rc2, mlist["result"]["currentModel"]), (0, "Deepseek-v4.1-flash"))

            rc3, mset = self.run_json("model", "set", "qwen3.7-plus", "--provider", "codebuddy", "--as", "jia")
            self.assertEqual((rc3, mset["result"]["model"]), (0, "qwen3.7-plus"))
            self.assertEqual(keys.current_model("jia", "codebuddy"), "qwen3.7-plus")

            rc4, eset = self.run_json("engine", "set", "codex", "--as", "jia")
            self.assertEqual((rc4, eset["result"]["activeEngine"]), (0, "codex"))

            rc5, st = self.run_json("status", "--as", "jia")
            self.assertEqual((rc5, st["result"]["activeEngine"], st["result"]["running"]), (0, "codex", False))

    def test_bots_parser_and_api_payloads(self):
        parser = cli.build_parser()
        parsed_create = parser.parse_args([
            "bots", "create", "--name", "计量官", "--job", "跑回归", "--mark", "计",
            "--modules", "memory,stats,tables", "--no-write-draft", "--save-table",
        ])
        self.assertEqual(
            (parsed_create.cmd, parsed_create.action, parsed_create.modules, parsed_create.write_draft, parsed_create.save_table, parsed_create.mark),
            ("bots", "create", "memory,stats,tables", False, True, "计"),
        )
        parsed_default = parser.parse_args(["bots", "create", "--name", "默认", "--job", "写稿"])
        self.assertEqual((parsed_default.modules, parsed_default.write_draft, parsed_default.save_table), (None, True, False))
        parsed_set = parser.parse_args([
            "bots", "set", "--id", "check", "--name", "严审",
            "--modules", "memory,checks", "--no-write-draft", "--no-save-table",
        ])
        self.assertEqual(
            (parsed_set.id, parsed_set.name, parsed_set.modules, parsed_set.write_draft, parsed_set.save_table, parsed_set.reset),
            ("check", "严审", "memory,checks", False, False, False),
        )
        parsed_reset = parser.parse_args(["bots", "set", "--id", "check", "--reset"])
        self.assertEqual((parsed_reset.id, parsed_reset.reset, parsed_reset.modules, parsed_reset.write_draft, parsed_reset.save_table), ("check", True, None, None, None))

        calls = []

        def fake_http(base_url, method, path, body=None, **_):
            calls.append((method, path, body))
            if method == "GET" and path == "/api/bots?as=jia&all=1":
                return {"presets": [{"id": "main", "name": "Orchestrator"}], "custom": [{"id": "b123456", "name": "计量官"}]}
            return {"bots": [], "id": body.get("id", "b123456") if isinstance(body, dict) else ""}

        with mock.patch.object(cli, "_online", return_value={"agent": "codex"}), mock.patch.object(cli, "_http", side_effect=fake_http):
            rc_list, res_list = self.run_json("bots", "list", "--as", "jia")
            self.assertEqual((rc_list, res_list["ok"]), (0, True))
            self.assertEqual(res_list["result"], {"core": [{"id": "main", "name": "Orchestrator"}], "custom": [{"id": "b123456", "name": "计量官"}]})

            rc_create, res_create = self.run_json(
                "bots", "create", "--as", "jia", "--name", "计量官", "--job", "只做统计",
                "--mark", "计", "--modules", "memory, stats, tables", "--no-write-draft", "--save-table",
            )
            self.assertEqual((rc_create, res_create["ok"]), (0, True))
            self.assertEqual(calls[-1], ("POST", "/api/bots?as=jia", {
                "name": "计量官", "job": "只做统计", "color": "", "mark": "计",
                "modules": ["memory", "stats", "tables"], "canWriteDraft": False, "canSaveTable": True,
            }))

            rc_set, res_set = self.run_json(
                "bots", "set", "--as", "jia", "--id", "check", "--name", "严审",
                "--modules", "memory,checks", "--no-write-draft", "--save-table",
            )
            self.assertEqual((rc_set, res_set["ok"]), (0, True))
            self.assertEqual(calls[-1], ("POST", "/api/bots/set?as=jia", {
                "id": "check", "name": "严审",
                "modules": ["memory", "checks"], "canWriteDraft": False, "canSaveTable": True,
            }))

            rc_reset, res_reset = self.run_json("bots", "set", "--as", "jia", "--id", "check", "--reset")
            self.assertEqual((rc_reset, res_reset["ok"]), (0, True))
            self.assertEqual(calls[-1], ("POST", "/api/bots/set?as=jia", {"id": "check", "reset": True}))


if __name__ == "__main__":
    unittest.main()
