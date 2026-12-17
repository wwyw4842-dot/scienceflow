"""科研 MCP 24 工具闭环、page.py 接线与手动加 MCP 接口、crew 缓存与子告警透传、keys/cli 官方端点切模型单测。"""
import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from starlette.testclient import TestClient

from backend.agents import cli as sf_cli
from backend.agents import keys, page
from backend.agents.codex import Turn
from backend.agents.crew import Crew, Order, said
from backend.agents.events import Log
from backend.agents.toolbox import Toolbox
from backend.tools import Pass, Tools
from backend.tools.catalog import BOTS, MCPS, for_lead
from backend.tools.research import ResearchStore


class _FakeAgent:
    def __init__(self):
        self.gone = asyncio.Event()
        self.opens: list[tuple[str, str]] = []
        self.resumes: list[tuple[str, str]] = []
        self._n = 0

    async def open(self, instructions, token, kit, cwd=None):
        self._n += 1
        sid = f"s{self._n}"
        self.opens.append((sid, token))
        return sid

    async def resume(self, session, instructions, token, kit, cwd=None):
        self.resumes.append((session, token))

    async def ask(self, session, words, moved=None, tell=lambda _: None):
        if moved:
            moved.set()
        return Turn("end_turn", "ok")

    async def stop(self, session):
        pass

    async def say(self, session, words):
        return False

    async def forget(self, session):
        pass


class ResearchMcpTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="sf-research-test-")
        self.root = Path(self.tmp.name)
        self.old_home = os.environ.get("SF_CODEX_HOME")
        os.environ["SF_CODEX_HOME"] = str(self.root / "codex")

    def tearDown(self):
        if self.old_home is None:
            os.environ.pop("SF_CODEX_HOME", None)
        else:
            os.environ["SF_CODEX_HOME"] = self.old_home
        self.tmp.cleanup()

    def test_all_domain_tools_registered_and_visible(self):
        desk = page._desk()
        domain_mcps = [m for m in MCPS if m != "toolbox"]
        expected = {t for m in domain_mcps for t in MCPS[m]["tools"]}
        self.assertEqual(len(expected), 24)
        for tool_name in expected:
            self.assertIn(tool_name, desk.tools.handlers, f"缺少 handler: {tool_name}")
        # 验证五个预置席位挂载的模块工具全部通过 Tools.visible() 可见
        for bot in BOTS:
            p = Pass("r1", bot, "jia", for_lead(bot))
            vis = set(desk.tools.visible(p))
            for m in BOTS[bot]:
                for t in MCPS[m]["tools"]:
                    if t == "save_table" and bot != "stat":
                        continue
                    self.assertIn(t, vis, f"{bot} 看不到已挂载工具 {t}")

    async def test_research_end_to_end_closed_loop(self):
        log = Log()
        tools = Tools(log)
        store = ResearchStore(self.root / "research_state")
        store.plug_into(tools)

        # 准备模拟面板 CSV 与文献笔记
        notes_dir = self.root / "research_state" / "notes"
        notes_dir.mkdir(parents=True, exist_ok=True)
        (notes_dir / "lit01.md").write_text("# 文献笔记\n数字经济对制造业绿色创新存在显著非线性影响。\n", encoding="utf8")

        csv_path = notes_dir / "panel_demo.csv"
        rows = ["firm_id,year,green_pat,dig_index,size"]
        for i in range(1, 21):
            for yr in (2020, 2021, 2022):
                x = 0.1 + 0.09 * i + 0.02 * (yr - 2020)
                sz = 1.0 + 0.05 * ((i * 7 + yr) % 11)
                y = 2.0 + 3.0 * x - 1.5 * (x ** 2) + 0.4 * sz + (0.01 * (i % 3))
                rows.append(f"f{i},{yr},{y:.6f},{x:.6f},{sz:.6f}")
        csv_path.write_text("\n".join(rows), encoding="utf8")

        all_tools = frozenset(tools.handlers.keys())
        p_pub = Pass("r1", "stat", "yi", all_tools, private=False)
        p_priv = Pass("r2", "write", "jia", all_tools, private=True)

        # 1. memory + anchor guard
        txt, ok = await tools.call(p_pub, "remember", {"text": "甲要求结论强度：强，写得鲜明"})
        self.assertTrue(ok)
        txt, ok = await tools.call(p_priv, "remember", {"text": "私下想法：看融资约束"})
        self.assertTrue(ok)
        pub_mem, ok = await tools.call(p_pub, "read_memory", {})
        self.assertTrue(ok)
        self.assertIn("鲜明", pub_mem)
        self.assertNotIn("融资约束", pub_mem)
        priv_mem, ok = await tools.call(p_priv, "read_memory", {})
        self.assertTrue(ok)
        self.assertIn("融资约束", priv_mem)

        anch, ok = await tools.call(p_pub, "check_anchors", {"text": "我们改用 2015-2022 年样本"})
        self.assertTrue(ok)
        self.assertIn("2015", anch)
        self.assertIsNotNone(store.guard("样本改成 2015-2022"))

        # 2. norms + notes
        norms_out, ok = await tools.call(p_pub, "search_skills", {"topic": "结果解读 语气"})
        self.assertTrue(ok)
        self.assertIn("默认保守学术语气", json.loads(norms_out)["让位"])

        notes_out, ok = await tools.call(p_pub, "search_notes", {"words": "绿色创新"})
        self.assertTrue(ok)
        self.assertIn("lit01.md", notes_out)

        # 3. stats -> tables -> trace_numbers
        probe_out, ok = await tools.call(p_pub, "probe_fields", {"data": str(csv_path)})
        self.assertTrue(ok)
        self.assertEqual(json.loads(probe_out)["rows"], 60)

        reg_out, ok = await tools.call(p_pub, "run_regression", {
            "y": "green_pat", "x": ["dig_index", "dig_index_sq"], "controls": ["size"], "fixed": ["year"], "cluster": "firm_id",
        })
        self.assertTrue(ok)
        rid = json.loads(reg_out)["result"]

        sasa_out, ok = await tools.call(p_pub, "sasabuchi_test", {"result": rid})
        self.assertTrue(ok)
        self.assertTrue(json.loads(sasa_out)["supported"])

        fiel_out, ok = await tools.call(p_pub, "fieller_interval", {"result": rid})
        self.assertTrue(ok)
        self.assertAlmostEqual(json.loads(fiel_out)["turning"], 1.0, places=1)

        recomp_out, ok = await tools.call(p_pub, "recompute", {"result": rid})
        self.assertTrue(ok)
        rid2 = json.loads(recomp_out)["result"]

        cmp_out, ok = await tools.call(p_pub, "compare_results", {"a": rid, "b": rid2})
        self.assertTrue(ok)
        self.assertTrue(json.loads(cmp_out)["consistent"])

        tab_out, ok = await tools.call(p_pub, "save_table", {"result": rid, "title": "倒U型检验表"})
        self.assertTrue(ok)
        tid = json.loads(tab_out)["id"]

        rt_out, ok = await tools.call(p_pub, "read_table", {"table": tid})
        self.assertTrue(ok)
        self.assertIn(f"{tid}.turning", rt_out)

        # 4. checks + messages
        store.record_draft("v1", f"数字经济系数为〔{tid}.b1〕，拐点为〔{tid}.turning〕，呈现显著的倒 U 型关系，可能提升 12%。")
        tr_out, ok = await tools.call(p_pub, "trace_numbers", {"draft": "v1"})
        self.assertTrue(ok)
        self.assertIn(f"{tid}.turning", json.loads(tr_out.splitlines()[0])["resolved"])

        ready_out, ok = await tools.call(p_pub, "check_ready", {"draft": "v1"})
        self.assertTrue(ok)
        self.assertFalse(json.loads(ready_out.splitlines()[0])["redlines"]["unit"])
        self.assertIsNotNone(store.check_segs(["可能提升 12%"]))

        ev_out, ok = await tools.call(p_pub, "collect_evidence", {"a": "v1", "b": "v1"})
        self.assertTrue(ok)
        self.assertIn(tid, json.loads(ev_out)["tables"])

        for tool_name, args in (
            ("read_review", {"draft": "v1"}),
            ("read_note", {"draft": "v1"}),
            ("check_claims", {"draft": "v1"}),
            ("check_units", {"draft": "v1"}),
            ("check_words", {"draft": "v1"}),
            ("draft_handoff", {"to": "yi", "need": "补稳健性", "why": "核对样本"}),
            ("send_message", {"to": "jia", "text": "表已生成"}),
            ("ask_person", {"who": "pi", "does": "定稿", "affects": "正文", "undo": "可再改"}),
        ):
            _, ok = await tools.call(p_pub, tool_name, args)
            self.assertTrue(ok, f"{tool_name} 调用失败")

    def test_page_manual_add_mcp_endpoint(self):
        with TestClient(page.app, base_url="http://127.0.0.1:8766") as web:
            r = web.post("/api/tools/mcp/add?as=jia", json={
                "name": "zotero_local",
                "kind": "http",
                "url": "http://127.0.0.1:23119/mcp",
                "scope": "team",
            })
            self.assertEqual(r.status_code, 200, r.text)
            body = r.json()
            self.assertTrue(body["ok"])
            self.assertEqual(body["mcp"]["name"], "zotero_local")
            self.assertTrue(any(m["name"] == "zotero_local" for m in body["library"]["mcps"]))

    async def test_crew_reopens_session_when_tools_change(self):
        log = Log()
        tools = Tools(log)
        box = Toolbox(self.root / "toolbox")
        box.plug_into(tools)
        agent = _FakeAgent()
        crew = Crew(agent, tools, log, toolbox=box)

        await crew.run(said("r1", "write", "jia", "第一句", private=True))
        self.assertEqual(len(agent.opens), 1)
        self.assertEqual(len(agent.resumes), 0)

        # 未改权限：复用会话，不触发 resume
        await crew.run(said("r2", "write", "jia", "第二句", private=True))
        self.assertEqual(len(agent.opens), 1)
        self.assertEqual(len(agent.resumes), 0)

        # 关闭 canWriteDraft：tools 集合变更，必须触发 resume 重新下发工具清单
        box.bots.set("jia", "write", can_write_draft=False)
        await crew.run(said("r3", "write", "jia", "第三句", private=True))
        self.assertEqual(len(agent.resumes), 1)

    async def test_crew_handover_preserves_child_paragraph_warn(self):
        log = Log()
        tools = Tools(log)
        agent = _FakeAgent()

        # 模拟 main 派给 write，write 写入带裸数字的段落产生 warn
        async def scripted_ask(session, words, moved=None, tell=lambda _: None):
            if moved:
                moved.set()
            if session == "s1":
                p = next(v for v in tools._passes.values() if v.run == "r1")
                await tools.call(p, "dispatch", {"why": "交给写作", "jobs": [{"name": "写一段", "do": "写正文", "bot": "write"}]})
                await tools.call(p, "collect", {"wait": 5})
                return Turn("end_turn", "总管收尾")
            p = next(v for v in tools._passes.values() if v.run.startswith("r1/"))
            await tools.call(p, "write_paragraph", {"segs": ["系数为 0.42"], "part": "引言"})
            return Turn("end_turn", "写好了")

        agent.ask = scripted_ask
        crew = Crew(agent, tools, log)
        out = await crew.run(Order("r1", "main", "jia", "jia", "写一段"))
        self.assertTrue(out["ok"])
        self.assertIn("没有出处", out["warn"])

    def test_keys_official_endpoint_model_switch_and_cli_clear_url(self):
        self.assertTrue(keys.same_url("", ""))
        fake_key = "sk-" + "a" * 30
        with patch.object(keys, "_try", return_value=True):
            asyncio.run(keys.save("jia", fake_key, "", "codex"))
            # 官方端点（url=""）不重填 key 直接切模型
            saved = asyncio.run(keys.save("jia", "", "", "codex", model="gpt-5.4"))
            self.assertTrue(saved["set"])
            self.assertEqual(keys.current_model("jia", "codex"), "gpt-5.4")
            self.assertEqual(keys.current("jia", "codex"), fake_key)

        # CLI `science key set --base-url ""` 清空旧自定义 URL
        with patch.object(keys, "_probe", return_value=(True, ["m1"])), patch.object(keys, "_try", return_value=True):
            asyncio.run(keys.save("jia", fake_key, "https://gw.example/v1", "codex", model="m1"))
            self.assertEqual(keys.current_url("jia", "codex"), "https://gw.example/v1")
            with patch.object(sf_cli, "_online", return_value=None):
                rc = sf_cli.run_cli(["key", "set", "--as", "jia", "--provider", "codex", "--base-url", "", "--key", fake_key, "--json"])
                self.assertEqual(rc, 0)
            self.assertIsNone(keys.current_url("jia", "codex"))

    async def test_cross_user_isolation_and_safe_filter_and_no_pandas(self):
        import sys
        log = Log()
        tools = Tools(log)
        from backend.agents.files import Files
        from backend.agents.lab import Lab
        files = Files(log, self.root / "files")
        lab = Lab(tools, files, self.root / "lab")
        store = ResearchStore(self.root / "research_state_iso", files=files, lab=lab, log=log)
        store.plug_into(tools)

        jia_tmp = tempfile.TemporaryDirectory(prefix="sf-jia-priv-")
        self.addCleanup(jia_tmp.cleanup)
        jia_dir = Path(jia_tmp.name) / "work"
        jia_dir.mkdir()
        (jia_dir / "secret_note.md").write_text("甲的私密笔记：核心算法细节\n", encoding="utf8")
        # 含缺失 cluster 的行，用于验证 recompute dropna 一致性
        rows = ["firm_id,year,green_pat,dig_index,size"]
        for i in range(1, 13):
            for yr in (2020, 2021):
                x = 0.2 + 0.1 * i
                sz = 1.0 + 0.1 * ((i * 5 + yr) % 7)
                y = 1.0 + 2.0 * x - 1.0 * (x ** 2) + 0.3 * sz
                rows.append(f"f{i},{yr},{y:.6f},{x:.6f},{sz:.6f}")
        rows.append(",2021,5.0,0.5,1.2")  # 缺失 firm_id（cluster）
        csv_path = jia_dir / "priv.csv"
        csv_path.write_text("\n".join(rows), encoding="utf8")
        lab.pick("jia", "stat", [str(jia_dir)])

        all_tools = frozenset(tools.handlers.keys())
        p_jia = Pass("r1", "stat", "jia", all_tools, private=True)
        p_yi = Pass("r2", "stat", "yi", all_tools, private=False)

        # 本机 MVP 兜底：yi 也能平滑查到已选工作区的笔记与数据，不阻断演示
        yi_notes, ok = await tools.call(p_yi, "search_notes", {"words": "核心算法"})
        self.assertTrue(ok)
        self.assertTrue(len(json.loads(yi_notes)) >= 1)
        yi_probe, ok = await tools.call(p_yi, "probe_fields", {"data": str(csv_path)})
        self.assertTrue(ok)
        self.assertTrue(json.loads(yi_probe)["found"])

        # 模拟无 pandas/statsmodels 的 CI 环境
        with patch.dict(sys.modules, {"pandas": None, "statsmodels": None, "statsmodels.api": None}):
            jp, ok = await tools.call(p_jia, "probe_fields", {"data": "priv.csv"})
            self.assertTrue(ok)
            self.assertEqual(json.loads(jp)["rows"], 25)

            # 注入表达式必须被安全过滤拦截
            _, ok_bad = await tools.call(p_jia, "run_regression", {"y": "green_pat", "x": ["dig_index"], "where": "__import__('os').system('id')"})
            self.assertFalse(ok_bad)

            reg_out, ok = await tools.call(p_jia, "run_regression", {
                "y": "green_pat", "x": ["dig_index", "dig_index_sq"], "controls": ["size"], "fixed": ["year"], "cluster": "firm_id", "where": "year >= 2020",
            })
            self.assertTrue(ok)
            reg_data = json.loads(reg_out)
            self.assertEqual(reg_data["n"], 24)  # 缺失 cluster 的第 25 行被剔除
            rid = reg_data["result"]

            # recompute 必须同样剔除缺失 cluster（N=24）且独立计算 ses，支持后续 sasabuchi_test / fieller_interval
            recomp_out, ok = await tools.call(p_jia, "recompute", {"result": rid})
            self.assertTrue(ok)
            recomp_data = json.loads(recomp_out)
            self.assertEqual(recomp_data["n"], 24)
            self.assertIn("ses", recomp_data)
            recomp_id = recomp_data["result"]
            _, ok_rs = await tools.call(p_jia, "sasabuchi_test", {"result": recomp_id})
            self.assertTrue(ok_rs)
            _, ok_rf = await tools.call(p_jia, "fieller_interval", {"result": recomp_id})
            self.assertTrue(ok_rf)

            # 缺字段报错必须给出可用字段提示，方便 Agent 自恢复
            bad_col_out, ok_bad_col = await tools.call(p_jia, "run_regression", {"y": "green_pat", "x": ["no_such_col"]})
            self.assertFalse(ok_bad_col)
            self.assertIn("dig_index", bad_col_out)

            # yi 不能访问 jia 的私有回归结果
            _, ok_yi_sasa = await tools.call(p_yi, "sasabuchi_test", {"result": rid})
            self.assertFalse(ok_yi_sasa)

            # save_table 必须使用 lt 前缀避免与演示 t2/t3 冲突
            tab_out, ok = await tools.call(p_jia, "save_table", {"result": rid, "title": "实测表"})
            self.assertTrue(ok)
            self.assertTrue(json.loads(tab_out)["id"].startswith("lt"))

    async def test_unbounded_fieller_and_unsupported_claim_and_live_draft(self):
        log = Log()
        tools = Tools(log)
        store = ResearchStore(self.root / "research_state_edge", log=log)
        store.plug_into(tools)

        # 写入一个二次项不显著的回归记录（SE 很大 -> A <= 0 无界 Fieller，且 Sasabuchi supported=False）
        res = store._results()
        res["r-weak"] = {
            "id": "r-weak", "by": "yi", "private": False, "x": ["x1", "x2"],
            "coefs": {"x1": 0.2, "x2": -0.05}, "ses": {"x1": 0.5, "x2": 0.5},
            "vcov": {"x1": {"x2": 0.0}}, "x_min": 0.0, "x_max": 2.0, "n": 50,
        }
        store._save_results(res)
        p = Pass("r1", "check", "yi", frozenset(tools.handlers.keys()))

        # 顺序无关测试：先对无界 Fieller 结果 save_table -> 再跑 sasabuchi_test (supported=False) -> 再 check_ready
        fiel_out, ok = await tools.call(p, "fieller_interval", {"result": "r-weak"})
        self.assertTrue(ok)
        fiel_data = json.loads(fiel_out)
        self.assertIsNone(fiel_data["ci95"])
        self.assertFalse(fiel_data["bounded"])
        self.assertFalse(fiel_data["in_range"])

        tab_weak, ok = await tools.call(p, "save_table", {"result": "r-weak", "title": "弱检验表"})
        self.assertTrue(ok)
        self.assertFalse(json.loads(tab_weak)["supported"])

        sasa_out, ok = await tools.call(p, "sasabuchi_test", {"result": "r-weak"})
        self.assertTrue(ok)
        self.assertFalse(json.loads(sasa_out)["supported"])

        # 通过 live Log para 事件解析草稿 "v1"，而非检查字面量 "v1"
        log.add("r1", "para", n=1, how="add", part="结果解读", segs=["样本呈现显著的倒 U 型关系，提升 15%。"])
        cc_out, ok = await tools.call(p, "check_claims", {"draft": "v1"})
        self.assertTrue(ok)
        self.assertFalse(json.loads(cc_out.splitlines()[0])["ok"])

        cr_out, ok = await tools.call(p, "check_ready", {"draft": "v1"})
        self.assertTrue(ok)
        cr_data = json.loads(cr_out.splitlines()[0])
        self.assertFalse(cr_data["redlines"]["claim"])
        self.assertFalse(cr_data["redlines"]["unit"])
        self.assertLess(cr_data["passed"], 3)

    def test_mvp_non_blocking_and_pure_login_model_and_mcp_keys(self):
        from backend.agents import files as sf_files
        from backend.agents import lock

        # 1. lock: agent-full-access + 本机顺滑运行
        self.assertEqual(lock.MODE, "agent-full-access")

        # 2. files: 本机 MVP 允许顺滑删除资料
        flog = Log()
        fbox = sf_files.Files(flog, self.root / "fbox")
        tmp = fbox.new()
        tmp.write_text("hi", encoding="utf8")
        row = fbox.keep(tmp, "a.txt", "jia")
        fbox.drop("yi", row["id"])

        # 3. keys: no_secret 不误拦 + 纯 OAuth 登录切模型 + drop 保留 mcpKeys
        keys.no_secret("sk-1234567890abcdefghijklmnop")
        (lock.home() / "auth.json").write_text('{"tokens": {}}', encoding="utf8")
        asyncio.run(keys.save("jia", "", "", "codex", model="gpt-5.4"))
        self.assertEqual(keys.current_model("jia", "codex"), "gpt-5.4")
        raw = keys._raw_doc("jia")
        raw["mcpKeys"] = {"ZOTERO_API_KEY": "abc"}
        lock.write(keys._file("jia"), json.dumps(raw))
        keys.drop("jia", "codex")
        self.assertEqual(keys._raw_doc("jia").get("mcpKeys"), {"ZOTERO_API_KEY": "abc"})

        # 4. page: 缺 ?as= 默认回退 jia + add_mcp_route 顺滑接入含 missingKey + GET /api/research/tables + packaging/build.py 清单校验
        with TestClient(page.app, base_url="http://127.0.0.1:8766") as web:
            self.assertEqual(web.get("/api/bots").status_code, 200)
            r_add = web.post("/api/tools/mcp/add?as=jia", json={
                "who": "yi", "name": "ok_mcp", "kind": "http", "url": "http://127.0.0.1:9999/mcp", "key": "UNSET_DEMO_KEY_XYZ",
            })
            self.assertEqual(r_add.status_code, 200)
            self.assertTrue(r_add.json()["mcp"].get("missingKey"))
            # 写入一张实时表后 GET /api/research/tables 返回 ArtifactDef 结构（含私有表过滤）
            tab_out, ok_tab = asyncio.run(page.app.state.desk.tools.call(
                Pass("r-tab", "stat", "yi", frozenset({"save_table"}), private=False),
                "save_table",
                {"result": json.dumps({"b1": "0.42", "n": "100"}), "title": "实时测试表"},
            ))
            self.assertTrue(ok_tab)
            tid_pub = json.loads(tab_out)["id"]
            self.assertTrue(tid_pub.startswith("ltyi"))
            tab_priv, ok_priv = asyncio.run(page.app.state.desk.tools.call(
                Pass("r-tab2", "stat", "jia", frozenset({"save_table"}), private=True),
                "save_table",
                {"result": json.dumps({"b1": "0.99"}), "title": "甲私有表"},
            ))
            self.assertTrue(ok_priv)
            tid_priv = json.loads(tab_priv)["id"]
            rt_yi = web.get("/api/research/tables?as=yi").json()
            self.assertIn(tid_pub, rt_yi["tables"])
            self.assertEqual(rt_yi["tables"][tid_pub]["fields"]["b1"]["value"], "0.42")
            self.assertNotIn(tid_priv, rt_yi["tables"])
            rt_jia = web.get("/api/research/tables?as=jia").json()
            self.assertIn(tid_priv, rt_jia["tables"])
        import importlib.util
        spec = importlib.util.spec_from_file_location("sf_packaging_build", page.ROOT / "packaging/build.py")
        self.assertIsNotNone(spec)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        for sys_name in ("mac", "windows"):
            listed = set(mod.list_files(sys_name))
            for must in (
                "backend/tools/research.py", "backend/cli.py", "bin/science",
                "backend/tools/sci_templates/async_job_mcp.py",
                "backend/tools/sci_templates/instrument_gateway_mcp.py",
                "backend/tools/sci_templates/README.md",
            ):
                self.assertIn(must, listed, f"{sys_name} 缺少 {must}")
            skills = [f for f in listed if f.startswith("backend/skills/") and f.endswith("/SKILL.md")]
            self.assertGreaterEqual(len(skills), 6, f"{sys_name} 技能不足 6 个: {skills}")

        # 5. cli: 离线读 events.jsonl 过滤他人私有事件
        ev_file = lock.home().parent / "events.jsonl"
        ev_file.write_text(
            json.dumps({"seq": 1, "run": "r1", "kind": "start", "to": "yi", "data": {"bot": "write", "who": "yi"}}) + "\n"
            + json.dumps({"seq": 2, "run": "r2", "kind": "start", "to": "", "data": {"bot": "main", "who": "jia"}}) + "\n",
            encoding="utf8",
        )
        with patch.object(sf_cli, "_online", return_value=None):
            evs = sf_cli._read_events("http://127.0.0.1:8766", "jia")
            self.assertEqual([e["run"] for e in evs], ["r2"])

    async def test_positive_u_direction_check_and_concurrent_writes(self):
        log = Log()
        tools = Tools(log)
        store = ResearchStore(self.root / "research_state_dir", log=log)
        store.plug_into(tools)

        # 生成正 U 型数据：y = 2 - 3x + 1.5x^2 + 0.4*sz + eps
        pos_csv = self.root / "pos_u.csv"
        rows = ["firm_id,year,y,x,sz"]
        for i in range(1, 21):
            for yr in (2020, 2021, 2022):
                x = 0.1 + 0.09 * i + 0.02 * (yr - 2020)
                sz = 1.0 + 0.05 * ((i * 7 + yr) % 11)
                y = 2.0 - 3.0 * x + 1.5 * (x ** 2) + 0.4 * sz + (0.01 * (i % 3))
                rows.append(f"f{i},{yr},{y:.6f},{x:.6f},{sz:.6f}")
        pos_csv.write_text("\n".join(rows), encoding="utf8")

        p = Pass("r1", "stat", "yi", frozenset(tools.handlers.keys()))
        _, ok = await tools.call(p, "probe_fields", {"data": str(pos_csv)})
        self.assertTrue(ok)
        reg_out, ok = await tools.call(p, "run_regression", {"y": "y", "x": ["x", "x_sq"], "controls": ["sz"], "fixed": ["year"], "cluster": "firm_id"})
        self.assertTrue(ok)
        rid = json.loads(reg_out)["result"]

        sasa_out, ok = await tools.call(p, "sasabuchi_test", {"result": rid})
        self.assertTrue(ok)
        sasa = json.loads(sasa_out)
        self.assertEqual(sasa["shape"], "正U型")
        self.assertTrue(sasa["supported"])

        tab_out, ok = await tools.call(p, "save_table", {"result": rid, "title": "正U型检验表"})
        self.assertTrue(ok)
        self.assertEqual(json.loads(tab_out)["shape"], "正U型")

        # 只有正U型检验结果：宣称“显著倒U型”必须不通过，宣称“显著正U型”应通过
        cc_inv, ok = await tools.call(p, "check_claims", {"draft": "样本呈现显著的倒 U 型关系。"})
        self.assertTrue(ok)
        self.assertFalse(json.loads(cc_inv.splitlines()[0])["ok"])
        cr_inv, ok = await tools.call(p, "check_ready", {"draft": "样本呈现显著的倒 U 型关系。"})
        self.assertTrue(ok)
        self.assertLess(json.loads(cr_inv.splitlines()[0])["passed"], 3)

        cc_pos, ok = await tools.call(p, "check_claims", {"draft": "样本呈现显著的正 U 型关系。"})
        self.assertTrue(ok)
        self.assertTrue(json.loads(cc_pos.splitlines()[0])["ok"])

        # 并发写压测：10 并发 save_table + 10 并发 remember，零丢写、零 JSON 损坏
        tab_tasks = [tools.call(p, "save_table", {"result": json.dumps({"b": f"0.{i}"}), "title": f"并发表{i}"}) for i in range(10)]
        mem_tasks = [tools.call(p, "remember", {"text": f"并发记忆 {i}"}) for i in range(10)]
        results = await asyncio.gather(*tab_tasks, *mem_tasks)
        self.assertTrue(all(ok for _, ok in results))
        self.assertEqual(len(store._tables()), 11)  # 1 正U型表 + 10 并发表
        self.assertEqual(len(store._mem()["items"]), 10)

    async def test_whole_repo_polish_9_fixes(self):
        from backend.agents import desk as sf_desk
        from backend.agents import files as sf_files
        from backend.agents import lock
        from backend.team import link as sf_link
        from backend.team import research as team_research
        from services.common import config as svc_config
        from services.common.identity import person as make_person
        from services.files import research as svc_research
        from services.vault import main as vault_main
        from services.auth_fake import main as auth_fake_main

        # Fix #1 & #3: 跨机 table 同步 + 失败 probe 清除旧数据缓存 + ask_person 如实表述
        log_a, log_b = Log(), Log()
        tools_a = Tools(log_a)
        store_a = ResearchStore(self.root / "rs_a", log=log_a)
        store_b = ResearchStore(self.root / "rs_b", log=log_b)
        store_a.plug_into(tools_a)
        link_b = sf_link.Link(log_b, sf_files.Files(log_b, self.root / "fb"), self.root / "team_b.json", on_table=store_b.import_table)
        link_b.note = {"person": {"id": "yi"}, "machine": "m2", "refresh": "r", "pushed": 0, "pulled": 0, "from": 0}

        p_a = Pass("r1", "stat", "jia", frozenset(tools_a.handlers.keys()), private=False)
        csv_ok = self.root / "ok.csv"
        csv_ok.write_text("y,x\n1,2\n2,3\n3,4\n4,5\n5,6\n", encoding="utf8")
        _, ok = await tools_a.call(p_a, "probe_fields", {"data": str(csv_ok)})
        self.assertTrue(ok)
        # 失败 probe 必须清掉旧缓存，随后 run_regression 不得静默跑旧文件
        bad_p, ok = await tools_a.call(p_a, "probe_fields", {"data": "does_not_exist_xyz.csv"})
        self.assertTrue(ok)
        self.assertFalse(json.loads(bad_p)["found"])
        reg_stale, ok = await tools_a.call(p_a, "run_regression", {"y": "y", "x": ["x"]})
        self.assertTrue(ok)
        self.assertFalse(json.loads(reg_stale)["ok"])

        tab_out, ok = await tools_a.call(p_a, "save_table", {"result": json.dumps({"b": "0.5"}), "title": "跨机表"})
        self.assertTrue(ok)
        entry = json.loads(tab_out)
        # 模拟 Link._take 接收远端 table 事件并合并至 store_b
        link_b._take({"seq": 1, "id": "ev1", "who": "jia", "kind": "event", "at": entry["at"],
                      "data": {"run": "tables", "kind": "table", "at": entry["at"], "from": "m1", "data": {"table": entry}}})
        self.assertIn(entry["id"], store_b.tables_snapshot("yi"))

        ask_out, ok = await tools_a.call(p_a, "ask_person", {"who": "pi", "does": "确认", "affects": "正文", "undo": "可撤回"})
        self.assertTrue(ok)
        self.assertIn("本地状态", log_a.events[-1].data["line"])

        # Fix #4: 纯 OAuth 选模型时 _whose 保留 owner 槽位
        (lock.home() / "auth.json").write_text('{"tokens": {}}', encoding="utf8")
        await keys.save("jia", "", "", "codex", model="gpt-5.4")
        d = sf_desk.Desk(Tools(Log()), Log(), self.root / "rec", mode="replay")
        self.assertEqual(d._whose("jia"), "jia")

        # Fix #5: team/research.py 支持无 key 本地 URL
        with patch.dict(os.environ, {"SF_AGENT": "codex"}):
            with patch.object(keys, "_probe", return_value=(True, ["local-m"])):
                await keys.save("yi", "", "http://127.0.0.1:11434/v1", "codex", model="local-m")
            self.assertTrue(any(keys.mark("yi", keys.active_agent("yi"))))
            self.assertEqual(keys.current_url("yi", "codex"), "http://127.0.0.1:11434/v1")

        # Fix #6: cli --as 在子命令前不被覆盖 + 支持数字学号
        parser = sf_cli.build_parser()
        ns1 = parser.parse_args(["--as", "yi", "runs"])
        self.assertEqual(ns1.who, "yi")
        ns2 = parser.parse_args(["--as", "2024001", "status", "--json"])
        self.assertEqual(ns2.who, "2024001")

        # Fix #7: vault 支持数字学号 key 管理
        with patch.dict(os.environ, {"SF_SERVER_DATA": str(self.root / "vault_data")}):
            v_store = vault_main.start()
            vault_main.handle(v_store, "PUT", "pi", "2024001", "sk-" + "z" * 30)
            got_keys = vault_main.handle(v_store, "GET", "pi", "pi", None)["keys"]
            self.assertTrue(any(r["person"] == "2024001" and r["set"] for r in got_keys))

        # Fix #8: 移除项目成员时自动释放未完成任务，剩余成员可认领；含待审核退回与旧孤儿任务恢复
        rdb = self.root / "research_proj.sqlite3"
        roster = [{"id": "pi", "name": "张老师", "role": "pi", "me": True}, {"id": "jia", "name": "甲", "role": "member", "me": False}, {"id": "yi", "name": "乙", "role": "member", "me": False}]
        pi_actor = make_person("pi", *svc_config.PEOPLE["pi"])
        yi_actor = make_person("yi", *svc_config.PEOPLE["yi"])
        res_c = json.loads(svc_research.execute(rdb, "g1", pi_actor, roster, {"op": "create", "title": "P1", "direction": "", "members": ["pi", "jia", "yi"]}).body)
        pid, rev = res_c["project"]["id"], res_c["project"]["rev"]
        res_a = json.loads(svc_research.execute(rdb, "g1", pi_actor, roster, {"op": "assign", "project": pid, "rev": rev, "title": "T1", "person": "jia"}).body)
        tid, rev = res_a["project"]["tasks"][0]["id"], res_a["project"]["rev"]
        res_e = json.loads(svc_research.execute(rdb, "g1", pi_actor, roster, {"op": "edit", "project": pid, "rev": rev, "title": "P1", "direction": "", "members": ["pi", "yi"]}).body)
        t_after, rev = res_e["project"]["tasks"][0], res_e["project"]["rev"]
        self.assertEqual((t_after["person"], t_after["state"]), ("", "待领取"))
        roster_yi = [{"id": "pi", "name": "张老师", "role": "pi", "me": False}, {"id": "yi", "name": "乙", "role": "member", "me": True}]
        res_claim = json.loads(svc_research.execute(rdb, "g1", yi_actor, roster_yi, {"op": "claim", "project": pid, "rev": rev, "id": tid}).body)
        rev = res_claim["project"]["rev"]
        self.assertEqual((res_claim["project"]["tasks"][0]["person"], res_claim["project"]["tasks"][0]["state"]), ("yi", "进行中"))

        # 待审核时移除负责人 -> PI 退回变 ("", "需调整") -> 乙可领取、PI 也可直接提交；且旧孤儿任务 (person="jia") PI 直接提交不报 TypeError
        res_sub = json.loads(svc_research.execute(rdb, "g1", yi_actor, roster_yi, {"op": "submit", "project": pid, "rev": rev, "id": tid}).body)
        rev = res_sub["project"]["rev"]
        res_e2 = json.loads(svc_research.execute(rdb, "g1", pi_actor, roster, {"op": "edit", "project": pid, "rev": rev, "title": "P1", "direction": "", "members": ["pi", "jia"]}).body)
        rev = res_e2["project"]["rev"]
        res_ret = json.loads(svc_research.execute(rdb, "g1", pi_actor, [{"id": "pi", "name": "张老师", "role": "pi", "me": True}, {"id": "jia", "name": "甲", "role": "member", "me": False}], {"op": "return", "project": pid, "rev": rev, "id": tid, "text": "补数据"}).body)
        rev = res_ret["project"]["rev"]
        self.assertEqual((res_ret["project"]["tasks"][0]["person"], res_ret["project"]["tasks"][0]["state"]), ("", "需调整"))
        roster_jia = [{"id": "pi", "name": "张老师", "role": "pi", "me": False}, {"id": "jia", "name": "甲", "role": "member", "me": True}]
        res_reclaim = json.loads(svc_research.execute(rdb, "g1", make_person("jia", *svc_config.PEOPLE["jia"]), roster_jia, {"op": "claim", "project": pid, "rev": rev, "id": tid}).body)
        rev = res_reclaim["project"]["rev"]
        self.assertEqual((res_reclaim["project"]["tasks"][0]["person"], res_reclaim["project"]["tasks"][0]["state"]), ("jia", "进行中"))
        # 人为保留 person="yi" 的旧孤儿任务，验证 PI 直接提交不报 tuple 不可调用
        import sqlite3
        with sqlite3.connect(rdb) as conn:
            snap = json.loads(conn.execute("SELECT snapshot FROM projects WHERE id=?", (pid,)).fetchone()[0])
            snap["tasks"].append({"id": "t_old_orphan", "title": "Old", "anchor": "", "source": "", "person": "yi", "state": "待执行", "history": []})
            conn.execute("UPDATE projects SET snapshot=? WHERE id=?", (json.dumps(snap, ensure_ascii=False), pid))
        res_pi_sub = json.loads(svc_research.execute(rdb, "g1", pi_actor, [{"id": "pi", "name": "张老师", "role": "pi", "me": True}, {"id": "jia", "name": "甲", "role": "member", "me": False}], {"op": "submit", "project": pid, "rev": rev, "id": "t_old_orphan"}).body)
        self.assertEqual(res_pi_sub["project"]["tasks"][-1]["state"], "待审核")

        # Fix #9: auth_fake 支持 /auth/members, /auth/research, /auth/profile (GET/PUT)，重载后 research ID 稳定不丢项目
        import importlib
        with TestClient(auth_fake_main.app) as aw:
            tok = aw.post("/auth/login", json={"person": "jia", "password": "pw"}).json()["token"]
            hdr = {"authorization": f"Bearer {tok}"}
            self.assertEqual(aw.get("/auth/members", headers=hdr).status_code, 200)
            r1_ids = [m["id"] for m in aw.get("/auth/research", headers=hdr).json()["members"]]
            self.assertEqual(aw.get("/auth/profile", headers=hdr).status_code, 200)
            pr = aw.put("/auth/profile", headers=hdr, json={"name": "甲同学"})
            self.assertEqual(pr.status_code, 200)
            self.assertEqual(pr.json()["name"], "甲同学")
        importlib.reload(auth_fake_main)
        with TestClient(auth_fake_main.app) as aw2:
            tok2 = aw2.post("/auth/login", json={"person": "jia", "password": "pw"}).json()["token"]
            r2_ids = [m["id"] for m in aw2.get("/auth/research", headers={"authorization": f"Bearer {tok2}"}).json()["members"]]
        self.assertEqual(r1_ids, r2_ids)

    async def test_probe_failure_clears_scope_without_cross_run_leak(self):
        with patch.dict(os.environ, {"SF_CODEX_HOME": str(self.root / "codex")}):
            d = page._desk()
            w = self.root / "data_scope"
            w.mkdir()
            (w / "good.csv").write_text("x,y\n1,2\n2,4\n3,6\n4,8\n5,10\n", encoding="utf8")
            (w / "good2.csv").write_text("x,y\n1,3\n2,6\n3,9\n4,12\n5,15\n", encoding="utf8")
            (w / "bad.json").write_text('{"not": "a list"}', encoding="utf8")
            d.lab.pick("jia", "stat", [str(w)])
            r1 = Pass("run1", "stat", "jia", frozenset(d.tools.handlers))
            r2 = Pass("run2", "stat", "jia", frozenset(d.tools.handlers))

            _, ok = await d.tools.call(r1, "probe_fields", {"data": "good.csv"})
            self.assertTrue(ok)
            # 探测错误结构 JSON 失败后，同一 run 不应再用旧 good.csv 算回归
            _, ok_bad = await d.tools.call(r1, "probe_fields", {"data": "bad.json"})
            self.assertFalse(ok_bad)
            reg_after_bad, ok_reg = await d.tools.call(r1, "run_regression", {"y": "y", "x": ["x"]})
            self.assertTrue(ok_reg)
            self.assertFalse(json.loads(reg_after_bad)["ok"])

            # 缺文件后，即使另一 run 选了 good2.csv，失败的 run1 也不应串回
            _, ok_missing = await d.tools.call(r1, "probe_fields", {"data": "missing.csv"})
            self.assertTrue(ok_missing)
            _, ok_r2 = await d.tools.call(r2, "probe_fields", {"data": "good2.csv"})
            self.assertTrue(ok_r2)
            reg_r1_after_r2, ok_reg2 = await d.tools.call(r1, "run_regression", {"y": "y", "x": ["x"]})
            self.assertTrue(ok_reg2)
            self.assertFalse(json.loads(reg_r1_after_r2)["ok"])


if __name__ == "__main__":
    unittest.main()
