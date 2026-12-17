"""验证专业数据分析留痕（manifest.json 原地修改前后 SHA256 / 沙箱过滤环境变量 / .sfignore / 大文件引用 / SF_RUN_TIMEOUT）、
6 个预置科研 SKILL.md 自动种子化、toolbox 审批与 SF_MCP_* 约束，以及两套科研软硬件 MCP 模板在 mcp 2.3.0 下的真实 stdio 通信。"""
import asyncio
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from mcp import ClientSession, StdioServerParameters  # noqa: E402
from mcp.client.stdio import stdio_client  # noqa: E402

from backend.agents import lab  # noqa: E402
from backend.agents.events import Log  # noqa: E402
from backend.agents.files import Files  # noqa: E402
from backend.agents.toolbox import Toolbox  # noqa: E402
from backend.tools import Pass, Refused, Tools  # noqa: E402
from backend.tools.sci_templates.async_job_mcp import AsyncJobManager  # noqa: E402
from backend.tools.sci_templates.instrument_gateway_mcp import InstrumentGateway  # noqa: E402

PLAIN = [sys.executable, "-c", "import subprocess, sys; sys.exit(subprocess.call(sys.argv[sys.argv.index('--') + 1:]))"]

EXPECTED_BUILTIN_SKILLS = {
    "stat-analysis",
    "pub-figures-tables",
    "lit-review-citation",
    "experiment-repro",
    "sci-software-hpc",
    "sci-hardware-gateway",
}


class LabProvenanceTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name).resolve()
        for p in (
            mock.patch.dict(os.environ, {"SF_CODEX_HOME": f"{self.tmp}/data/codex", "SF_TEST_HOST_SECRET": "top-secret-host-value"}),
            mock.patch.object(lab, "cli", lambda: PLAIN),
        ):
            p.start()
            self.addCleanup(p.stop)
        self.work = self.tmp / "exp"
        self.work.mkdir()
        self.log = Log()
        self.tools = Tools(self.log)
        self.files = Files(self.log)
        self.lab = lab.Lab(self.tools, self.files)
        self.lab.plug_into(self.tools)
        self.lab.pick("jia", "stat", [str(self.work)])
        run = self.log.new_run()
        self.log.only(run, "jia", "")
        self.log.add(run, "start", bot="stat", by="jia", who="jia")
        self.p = Pass(run, "stat", "jia", frozenset(("run_code", "list_files")), private=True)

    async def test_manifest_json_pre_run_input_hash_differs_on_inplace_modify(self):
        (self.work / "raw.csv").write_text("x,y\n1,2\n", encoding="utf8")
        text, ok = await self.tools.call(
            self.p,
            "run_code",
            {
                "title": "复现与原地修改测试",
                "code": (
                    "import os\n"
                    "print('DPI', os.environ.get('SF_PUB_DPI'))\n"
                    "open('raw.csv', 'a', encoding='utf8').write('3,4\\n')\n"
                    "open('summary.csv', 'w', encoding='utf8').write('k,v\\na,1\\n')\n"
                ),
            },
        )
        self.assertTrue(ok, text)
        data = json.loads(text)
        self.assertIn("DPI 300", data["输出"])
        self.assertIn("复现清单", data)
        # 工作目录保持干净，不写入 manifest.json
        self.assertEqual(sorted(x.name for x in self.work.iterdir()), ["raw.csv", "summary.csv"])

        key = self.lab._place(self.p)[0]
        mf = self.lab.latest_manifest(key)
        self.assertIsNotNone(mf)
        self.assertEqual(mf["run_id"], self.p.run)
        self.assertEqual(mf["returncode"], 0)
        self.assertTrue(mf["ok"])
        self.assertEqual(len(mf["script_sha256"]), 64)
        self.assertTrue(mf["python_version"])
        self.assertIsInstance(mf["packages"], dict)
        self.assertGreaterEqual(mf["duration_ms"], 0)
        in_names = {x["name"]: x for x in mf["inputs"]}
        out_names = {x["name"]: x for x in mf["outputs"]}
        self.assertIn("raw.csv", in_names)
        self.assertIn("raw.csv", out_names)
        self.assertNotEqual(
            in_names["raw.csv"]["sha256"],
            out_names["raw.csv"]["sha256"],
            "原地修改文件时，执行前 inputs SHA256 必须不同于执行后 outputs SHA256",
        )
        self.assertIn("summary.csv", out_names)
        self.assertEqual(len(out_names["summary.csv"]["sha256"]), 64)
        self.assertTrue(out_names["summary.csv"]["archived"])

    async def test_sfignore_and_default_heavy_artifacts_are_skipped(self):
        (self.work / ".sfignore").write_text("# 注释\n*.scratch\ncache_dir/\n", encoding="utf8")
        text, ok = await self.tools.call(
            self.p,
            "run_code",
            {
                "title": "忽略大产物",
                "code": (
                    "from pathlib import Path\n"
                    "Path('model.pt').write_bytes(b'weights')\n"
                    "Path('run.ckpt').write_bytes(b'ckpt')\n"
                    "Path('reads.bam').write_bytes(b'bam')\n"
                    "Path('temp.scratch').write_text('tmp')\n"
                    "Path('cache_dir').mkdir(exist_ok=True)\n"
                    "Path('cache_dir/a.txt').write_text('cached')\n"
                    "Path('clean_table.csv').write_text('a,b\\n1,2\\n')\n"
                ),
            },
        )
        self.assertTrue(ok, text)
        data = json.loads(text)
        self.assertEqual(data["存下的文件"], ["clean_table.csv"])

    async def test_large_file_returns_sha256_reference_without_copying(self):
        with mock.patch.object(lab, "MOST", 16):
            text, ok = await self.tools.call(
                self.p,
                "run_code",
                {
                    "title": "大文件引用",
                    "code": "open('big_matrix.bin', 'wb').write(b'0123456789abcdefghij')\n",
                },
            )
        self.assertTrue(ok, text)
        data = json.loads(text)
        self.assertEqual(data["存下的文件"], [])
        self.assertIn("大文件引用", data)
        ref = data["大文件引用"][0]
        self.assertEqual(ref["name"], "big_matrix.bin")
        self.assertEqual(ref["size"], 20)
        self.assertEqual(len(ref["sha256"]), 64)
        self.assertEqual(self.files.all(), [])

        key = self.lab._place(self.p)[0]
        mf = self.lab.latest_manifest(key)
        self.assertEqual(len(mf["outputs"]), 1)
        self.assertTrue(mf["outputs"][0]["largeRef"])
        self.assertFalse(mf["outputs"][0]["archived"])

    def test_sf_run_timeout_env_override(self):
        with mock.patch.dict(os.environ, {"SF_RUN_TIMEOUT": "1800"}):
            self.assertEqual(lab.run_timeout(), 1800.0)
        with mock.patch.dict(os.environ, {"SF_RUN_TIMEOUT": "invalid"}):
            self.assertEqual(lab.run_timeout(), float(lab.LIMIT))


class BuiltinSkillsAndToolboxTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name).resolve()
        p = mock.patch.dict(os.environ, {"SF_CODEX_HOME": f"{self.tmp}/sf/codex"})
        p.start()
        self.addCleanup(p.stop)

    def test_six_builtin_skills_seed_and_do_not_overwrite_user_edits(self):
        box = Toolbox(seed_builtins=True)
        names = {s["name"] for s in box.library("jia")["skills"]}
        self.assertTrue(EXPECTED_BUILTIN_SKILLS <= names, f"缺少预置技能：{EXPECTED_BUILTIN_SKILLS - names}")

        target = box.path / "team/.agents/skills/stat-analysis/SKILL.md"
        custom_marker = "USER_CUSTOM_OVERRIDE_LINE"
        target.write_text(target.read_text(encoding="utf8") + f"\n{custom_marker}\n", encoding="utf8")
        seeded_again = box.seed_builtin_skills()
        self.assertEqual(seeded_again, [])
        self.assertIn(custom_marker, target.read_text(encoding="utf8"))

    def test_mcp_any_valid_env_key_and_keys_fallback_works(self):
        box = Toolbox(seed_builtins=False)
        box.add_mcp("jia", "zotero", "http", "查文献", url="https://zotero.example/mcp", key="ZOTERO_API_KEY")
        os.environ.pop("ZOTERO_API_KEY", None)
        lib_before = box.library("jia")["mcps"][0]
        self.assertTrue(lib_before.get("missingKey"))

        # 写入成员 api_key.json 的 mcpKeys 回退后，无需环境变量也能解析
        key_file = self.tmp / "sf/people/jia/api_key.json"
        key_file.parent.mkdir(parents=True, exist_ok=True)
        key_file.write_text(json.dumps({"mcpKeys": {"ZOTERO_API_KEY": "fallback-secret-123"}}), encoding="utf8")
        kit = box.kit("jia", True)
        self.assertEqual(kit.servers[0]["secret"], "fallback-secret-123")
        lib_after = box.library("jia")["mcps"][0]
        self.assertNotIn("missingKey", lib_after)


class SciTemplatesTest(unittest.IsolatedAsyncioTestCase):
    def test_async_job_mcp_demo_failure_cancel_and_path_confinement(self):
        with tempfile.TemporaryDirectory() as d:
            state = Path(d) / "state"
            mgr = AsyncJobManager(state)
            submitted = mgr.submit_job("demo", "panel-bootstrap", name="demo-run")
            self.assertEqual(submitted["engine"], "demo")
            job_id = submitted["job_id"]

            polled = {}
            for _ in range(40):
                polled = mgr.poll_job(job_id)
                if polled["status"] == "completed":
                    break
                time.sleep(0.05)
            self.assertEqual(polled["status"], "completed", polled)
            self.assertEqual(polled["returncode"], 0)
            self.assertIn("DEMO_DONE", polled["log_tail"])
            self.assertTrue(any(a["name"] == "result.json" and len(a["sha256"]) == 64 for a in polled["artifacts"]))

            # 真实非零退出 -> status == "failed"
            fail_job = mgr.submit_job("python", "import sys; print('boom'); sys.exit(3)", name="fail-run")
            fail_polled = {}
            for _ in range(40):
                fail_polled = mgr.poll_job(fail_job["job_id"])
                if fail_polled["status"] != "running":
                    break
                time.sleep(0.05)
            self.assertEqual(fail_polled["status"], "failed")
            self.assertEqual(fail_polled["returncode"], 3)

            # 取消长任务 -> 确认退出并标记 cancelled
            long_job = mgr.submit_job("python", "import time; time.sleep(30)", name="long-run")
            cancelled = mgr.cancel_job(long_job["job_id"])
            self.assertEqual(cancelled["status"], "cancelled")
            self.assertTrue(cancelled["cancelled"])
            self.assertIsNotNone(cancelled["returncode"])
            self.assertGreaterEqual(len(mgr.list_jobs()), 3)

            # 支持自定义工作目录，并校验非法 job_id
            custom_dir = Path(d) / "workspace_a"
            custom_job = mgr.submit_job("demo", "custom-dir", cwd=str(custom_dir))
            self.assertEqual(Path(custom_job["cwd"]), custom_dir.resolve())
            for _ in range(40):
                if mgr.poll_job(custom_job["job_id"])["status"] != "running":
                    break
                time.sleep(0.05)
            with self.assertRaises(ValueError):
                mgr.poll_job("../etc")

    def test_slurm_cancel_reports_failure_when_scancel_missing_or_errors(self):
        with tempfile.TemporaryDirectory() as d:
            mgr = AsyncJobManager(Path(d))
            job_id = "job-a1b2c3d4"
            jdir = mgr._job_dir(job_id)
            jdir.mkdir(parents=True, exist_ok=True)
            mgr._write_meta(job_id, {
                "job_id": job_id,
                "name": "slurm-test",
                "engine": "slurm",
                "status": "running",
                "cwd": str(jdir),
                "command": ["sbatch"],
                "submitted_at": "2026-12-17T00:00:00+00:00",
                "finished_at": "",
                "returncode": None,
                "pid": None,
                "slurm_id": "12345",
                "log": str(jdir / "output.log"),
            })
            # 1. scancel 缺失（shutil.which 返回 None）-> 明确返回 cancelled=False，不误标 cancelled
            with mock.patch("backend.tools.sci_templates.async_job_mcp.shutil.which", return_value=None):
                res1 = mgr.cancel_job(job_id)
            self.assertFalse(res1["cancelled"])
            self.assertEqual(res1["status"], "running")
            self.assertIn("scancel", res1["error"])

            # 2. scancel 抛 FileNotFoundError -> 明确返回 cancelled=False
            with mock.patch("backend.tools.sci_templates.async_job_mcp.shutil.which", side_effect=lambda name: "/usr/bin/scancel" if name == "scancel" else None), \
                 mock.patch("backend.tools.sci_templates.async_job_mcp.subprocess.run", side_effect=FileNotFoundError("no scancel")):
                res2 = mgr.cancel_job(job_id)
            self.assertFalse(res2["cancelled"])
            self.assertEqual(res2["status"], "running")
            self.assertIn("scancel", res2["error"])

            # 3. scancel 返回非零退出码 -> 明确返回 cancelled=False 与报错详情
            fake_fail = mock.Mock(returncode=1, stderr="Invalid job id specified", stdout="")
            with mock.patch("backend.tools.sci_templates.async_job_mcp.shutil.which", side_effect=lambda name: "/usr/bin/scancel" if name == "scancel" else None), \
                 mock.patch("backend.tools.sci_templates.async_job_mcp.subprocess.run", return_value=fake_fail):
                res3 = mgr.cancel_job(job_id)
            self.assertFalse(res3["cancelled"])
            self.assertEqual(res3["status"], "running")
            self.assertIn("Invalid job id", res3["error"])

    def test_instrument_gateway_mcp_safety_and_dry_run(self):
        gw = InstrumentGateway()
        insts = gw.list_instruments()
        self.assertEqual(len(insts), 3)

        reading = gw.read_sensor("sim-temp-01", "sensor_temp_k")
        self.assertEqual(reading["unit"], "K")

        dry = gw.set_parameter("sim-temp-01", "target_temp_k", 320.0, reason="预热验证")
        self.assertTrue(dry["dry_run"])
        self.assertFalse(dry["applied"])
        self.assertEqual(dry["current"], 300.0)

        live = gw.set_parameter("sim-temp-01", "target_temp_k", 320.0, dry_run=False, reason="人工确认后设定")
        self.assertTrue(live["applied"])
        self.assertEqual(live["current"], 320.0)

        with self.assertRaises(ValueError):
            gw.set_parameter("sim-temp-01", "target_temp_k", 999.0, dry_run=False)

        with self.assertRaises(PermissionError):
            gw.set_parameter("sim-temp-01", "sensor_temp_k", 300.0, dry_run=False)

    async def test_live_mcp_230_stdio_async_job_and_instrument_gateway(self):
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "SF_JOB_STATE_DIR": d, "SF_JOB_ALLOWED_ROOT": d}
            async_params = StdioServerParameters(
                command=sys.executable,
                args=[str(ROOT / "backend/tools/sci_templates/async_job_mcp.py")],
                env=env,
            )
            async with stdio_client(async_params) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    tools_res = await session.list_tools()
                    names = {t.name for t in tools_res.tools}
                    self.assertEqual(names, {"submit_job", "poll_job", "cancel_job", "list_jobs"})
                    sub_res = await session.call_tool("submit_job", {"engine": "demo", "script": "mcp-live"})
                    self.assertFalse(sub_res.is_error)
                    sub_data = json.loads(sub_res.content[0].text)
                    self.assertTrue(sub_data["job_id"].startswith("job-"))
                    bad_res = await session.call_tool("poll_job", {"job_id": "../etc"})
                    self.assertTrue(bad_res.is_error)

            inst_params = StdioServerParameters(
                command=sys.executable,
                args=[str(ROOT / "backend/tools/sci_templates/instrument_gateway_mcp.py")],
            )
            async with stdio_client(inst_params) as (read, write):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    tools_res = await session.list_tools()
                    names = {t.name for t in tools_res.tools}
                    self.assertEqual(names, {"list_instruments", "read_sensor", "set_parameter"})
                    list_res = await session.call_tool("list_instruments", {})
                    self.assertFalse(list_res.is_error)
                    self.assertEqual(len(json.loads(list_res.content[0].text)), 3)
                    dry_res = await session.call_tool("set_parameter", {"instrument_id": "sim-temp-01", "parameter": "target_temp_k", "value": 310.0})
                    self.assertFalse(dry_res.is_error)
                    self.assertTrue(json.loads(dry_res.content[0].text)["dry_run"])
                    oom_res = await session.call_tool("set_parameter", {"instrument_id": "sim-temp-01", "parameter": "target_temp_k", "value": 999.0})
                    self.assertTrue(oom_res.is_error)


if __name__ == "__main__":
    unittest.main()
