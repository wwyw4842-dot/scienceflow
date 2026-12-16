"""Synthetic table fixtures exercise policy, not estimation."""

import unittest
from copy import deepcopy
import json

from backend.workflow import (
    JIA_WORDS,
    PI_NOTE,
    WorkflowError,
    apply_action,
    check_adherence,
    detect_slots,
    initial_state,
    invalidate_data,
    run_redlines,
    state_at,
)

TABLES = dict(
    t2=dict(b=0.2, se=0.01, n=140),
    t3=dict(
        b1=0.6,
        b2=-0.1,
        se1=0.02,
        se2=0.01,
        n=140,
        t=3,
        p=0.01,
        turning=3,
        ciLow=2,
        ciHigh=4,
        xMax=5,
        supported=True,
    ),
)


def stage(i):
    return state_at(i, TABLES)


def act(s, actor, op, **args):
    return apply_action(s, dict(type=op, **args), actor, stats=TABLES)


def card(s, kind, status="open"):
    return next(
        c for c in reversed(s["cards"]) if c["kind"] == kind and c["status"] == status
    )


class WorkflowTests(unittest.TestCase):
    def reject(self, s, actor, op, **args):
        before = deepcopy(s)
        with self.assertRaises(WorkflowError):
            act(s, actor, op, **args)
        self.assertEqual(before, s)

    def test_yaml_catalog(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        from backend.workflow.replay import SKILLS, load_skills, pick, paragraph

        self.assertEqual(set(SKILLS), {
            "conservative", "threeLine", "coefReport", "turningPoint",
            "litExpand", "logUnit", "fixedEffects", "clusterSE",
        })
        slots = detect_slots(JIA_WORDS)
        active = pick(slots, True)
        self.assertIn("标准误按企业聚类。", paragraph("v1", active))
        modified = deepcopy(SKILLS)
        modified["clusterSE"]["recorded"] = "off"
        modified["fixedEffects"]["applies_to"] = ["other"]
        with patch("backend.workflow.replay.SKILLS", modified):
            replay = pick(slots, True)
            self.assertNotIn("fixedEffects", [d["snippet"] for d in replay])
            self.assertNotIn("标准误按企业聚类。", paragraph("v1", replay))
            self.assertIn("标准误按企业聚类。", paragraph("v1", pick(slots, False)))
            self.assertIn("标准误按企业聚类。", paragraph("v1", active))
        with TemporaryDirectory() as tmp:
            bad = Path(tmp) / "bad.yaml"
            bad.write_text("id: broken", encoding="utf8")
            with self.assertRaisesRegex(ValueError, "缺少规范内容"):
                load_skills(Path(tmp))

    def test_story(self):
        for i, phase in enumerate(
            "empty blocked blocked blocked blocked passed forked decided signoff final".split()
        ):
            s = stage(i)
            self.assertEqual(s["phase"], phase)
            self.assertEqual(json.loads(json.dumps(s)), s)
        self.assertEqual(s["adopted"], "v3")
        self.assertEqual(s["utterances"][-1]["text"], PI_NOTE)
        self.assertIn({"ref": "t3.ciHigh"}, s["drafts"][-1]["segs"])
        self.assertEqual([d["id"] for d in s["drafts"]], ["v1", "v2", "B", "v3"])
        for d in s["drafts"]:
            self.assertEqual(len(d["decisions"]), 8)
            self.assertTrue(all(x["instruction"] for x in d["decisions"]))
            self.assertTrue(all(x["reason"] for x in d["decisions"]))
            self.assertTrue(
                any(
                    t.get("draft") == d["id"] and t.get("checks") == d["checks"]
                    for t in s["trace"]
                )
            )
        self.assertTrue(
            all(
                t["durationMs"] >= 0 and t["at"]
                for t in s["trace"]
                if t["node"] == "interpret"
            )
        )
        self.reject(s, "pi", "signoff")

    def test_roles_and_sequence(self):
        for i, role, op in [
            (0, "yi", "say"),
            (1, "jia", "sendHandoff"),
            (2, "yi", "sendHandoff"),
            (3, "jia", "addUTest"),
            (3, "yi", "returnHandoff"),
            (4, "jia", "rewrite"),
            (4, "yi", "approveDraft"),
            (5, "pi", "approveDraft"),
            (6, "yi", "decide"),
            (7, "pi", "applyNote"),
            (8, "jia", "signoff"),
        ]:
            self.reject(stage(i), role, op, text=JIA_WORDS, note="", choice="A")
        self.reject(stage(8), "jia", "signoff", **{"as": "pi"})
        self.reject(stage(0), "bad", "moveNode", id="idea", x=0, y=0)
        self.reject(stage(0), "yi", "unsupported")
        self.reject(stage(1), "jia", "say", text=JIA_WORDS)
        self.reject(stage(2), "jia", "draftHandoff")
        self.reject(stage(4), "yi", "runUTest")
        self.reject(
            stage(5),
            "yi",
            "resolveCard",
            card=card(stage(5), "abReview")["id"],
            result="已通过",
        )

    def test_words_and_slots(self):
        text = "  “" + JIA_WORDS + "！” "
        s = act(stage(0), "jia", "say", text=text)
        self.assertEqual(s["utterances"][-1]["text"], text)
        self.assertTrue(s["drafts"][0]["decisions"][0]["overridden"])
        self.assertEqual(card(s, "override")["to"], "yi")
        self.assertEqual(detect_slots("结论强度：强")[0]["value"], "强")
        self.assertEqual(len(detect_slots("谨慎，取对数")), 2)
        self.assertEqual(check_adherence(["似乎"], detect_slots(text), []), "drift")
        changed = detect_slots(text)
        changed[0]["value"] = "弱"
        for slots in ([], changed):
            s = act(stage(0), "jia", "say", text=text, slots=slots)
            self.assertEqual(s["phase"], "unrecorded")
            self.assertFalse(s["drafts"])
            self.assertEqual(s["ruleDecisions"][0]["strength"], "default")
        s = act(s, "jia", "say", text="另外一段，鲜明。")
        self.assertEqual(s["ruleDecisions"][0]["strength"], "suggest")
        self.assertEqual(card(s, "override")["to"], "yi")
        self.assertEqual(len([t for t in s["trace"] if "decisions" in t]), 2)
        self.reject(stage(0), "jia", "say", text=text, slots=[{}])

    def test_relay_identity(self):
        text = " “原话？！ ” "
        s = act(stage(0), "yi", "relay", by="jia", text=text, nodeId="lit")
        self.assertFalse(s["utterances"][-1]["confirmed"])
        id = card(s, "relay")["id"]
        self.reject(s, "yi", "resolveCard", card=id, result="已确认")
        self.reject(s, "jia", "relay", by="jia", text=text, nodeId="lit")
        self.reject(s, "jia", "resolveCard", card=id, result="随意")
        for result in ("已确认", "不是原话，未生效"):
            after = act(s, "jia", "resolveCard", card=id, result=result)
            self.assertFalse(after["utterances"][1]["confirmed"])
            self.assertEqual(after["utterances"][-1]["confirmed"], result == "已确认")
            self.assertEqual(after["utterances"][-1]["text"], text)
            self.reject(after, "jia", "resolveCard", card=id, result="已确认")

    def test_redlines(self):
        def fails(segs, **kw):
            return [c["id"] for c in run_redlines(segs, TABLES, **kw) if not c["ok"]]

        self.assertEqual(fails(["显著因果效应"]), ["claim"])
        self.assertEqual(fails(["提升 5%"]), ["backlink", "unit"])
        self.assertEqual(fails(["在 5% 水平，95% 置信区间"]), [])
        self.assertEqual(
            fails([{"mark": "a", "text": [{"ref": "t3.nope"}]}]), ["backlink"]
        )
        segs = ["增长", {"ref": "t2.b"}, "%"]
        self.assertEqual(fails(segs), ["unit"])
        self.assertEqual(fails(segs, log_outcome=True), [])
        self.assertEqual(fails(["提高百分之五"]), ["unit"])

    def test_unsupported_never_closes(self):
        for patch in (dict(supported=False), dict(p=0.05), dict(b2=1)):
            s = act(stage(3), "yi", "addUTest")
            tables = deepcopy(TABLES)
            tables["t3"].update(patch)
            s = apply_action(
                s, {"type": "runUTest"}, "yi", stats=tables, duration_ms=20
            )
            self.assertEqual(s["trace"][-1]["durationMs"], 20)
            self.assertIn("不支持", s["trace"][-1]["detail"])
            s = act(s, "yi", "returnHandoff")
            s = act(s, "jia", "rewrite")
            self.assertFalse(s["drafts"][-1]["checks"][1]["ok"])
            self.assertEqual(s["phase"], "blocked")
            self.assertNotIn("已闭环", card(s, "handoff", "done")["result"])
            self.assertEqual(card(s, "handoffReturn")["to"], "jia")
            self.reject(s, "yi", "approveDraft")
            self.reject(s, "jia", "rewrite")
            self.reject(s, "pi", "signoff")

    def test_server_evidence(self):
        s = act(stage(0), "yi", "addUTest")
        for bad in (
            None,
            {},
            dict(t3=dict(supported=True)),
            dict(t3=dict(TABLES["t3"], consistent=False)),
        ):
            with self.assertRaises(WorkflowError):
                apply_action(s, dict(type="runUTest", stats=TABLES), "yi", stats=bad)
        tables = deepcopy(TABLES)
        s = apply_action(s, dict(type="runUTest"), "yi", stats=tables)
        tables["t3"]["p"] = 1
        s = act(s, "jia", "say", text=JIA_WORDS)
        self.assertEqual(s["phase"], "passed")
        self.assertEqual(s["stats"]["t3"]["p"], 0.01)
        s = act(s, "yi", "approveDraft")
        s["stats"]["t3"]["supported"] = False
        self.reject(s, "pi", "signoff")
        with self.assertRaises(WorkflowError):
            apply_action(initial_state(), dict(type="say", text=JIA_WORDS), "jia")

    def test_handoff(self):
        s = act(stage(1), "jia", "markHypothesis")
        self.assertTrue(s["drafts"][0]["checks"][1]["deferred"])
        self.reject(s, "yi", "approveDraft")
        s = act(s, "jia", "draftHandoff")
        s = act(s, "jia", "editHandoff", note=" 请检查！")
        self.assertEqual(card(s, "handoff", "draft")["note"], " 请检查！")
        s = act(s, "yi", "addUTest")
        self.assertEqual(card(act(s, "jia", "sendHandoff"), "handoff")["to"], "yi")
        s = act(s, "yi", "runUTest")
        self.assertFalse(any(c["kind"] == "handoff" for c in s["cards"]))
        s = act(s, "jia", "rewrite")
        self.assertFalse(s["hypothesis"])
        self.assertEqual(
            card(stage(5), "handoff", "done")["result"], "已闭环，红线 3/3"
        )
        s = act(s, "yi", "approveDraft")
        self.assertEqual(act(s, "pi", "signoff")["phase"], "final")

    def test_branches(self):
        s = stage(5)
        reason = "  请保守，别太强！ "
        args = dict(snippet="conservative", to="default", reason=reason)
        self.reject(s, "yi", "rejudge", **dict(args, reason=" "))
        self.reject(s, "yi", "rejudge", **dict(args, to="off"))
        after = act(s, "yi", "rejudge", **args)
        a, b = after["drafts"][-2:]
        self.assertEqual(a, s["drafts"][-1])
        self.assertEqual(after["utterances"][-1]["text"], reason)
        self.assertEqual(
            [x["snippet"] for x, y in zip(a["decisions"], b["decisions"]) if x != y],
            ["conservative"],
        )
        self.assertEqual(b["adherence"], "rejudged")
        self.reject(after, "pi", "decide", choice="other", note="")
        note = "  别改！ "
        s = act(after, "pi", "decide", choice="B", note=note)
        s = act(s, "jia", "applyNote")
        self.assertIn("没有录制", card(s, "signoff")["body"])
        self.assertEqual(s["utterances"][-1]["text"], note)
        self.assertEqual(s["drafts"][-1], b)
        self.assertEqual(act(s, "pi", "signoff")["adopted"], "B")
        self.assertEqual(
            act(after, "pi", "decide", choice="A", note="")["phase"], "signoff"
        )

    def test_anchor_options(self):
        s = stage(8)
        id = card(s, "anchor")["id"]
        self.reject(s, "jia", "decideAnchor", card=id, choice="approve")
        for choice in ("keep", "parallel", "approve"):
            after = act(s, "pi", "decideAnchor", card=id, choice=choice)
            self.assertEqual(after["drafts"], s["drafts"])
            if choice != "approve":
                self.assertEqual(after["anchors"], s["anchors"])
                self.assertEqual(
                    len(after["nodes"]), len(s["nodes"]) + (choice == "parallel")
                )
                continue
            self.reject(after, "pi", "signoff")
            c = next(c for c in after["cards"] if c.get("nodeId") == "utest")
            self.reject(
                after, "yi", "resolveCard", card=c["id"], result="核对过，不用重跑"
            )
            after = act(after, "yi", "resolveCard", card=c["id"], result="标为待重跑")
            self.reject(after, "yi", "settleStale", id="utest")
            restored = act(after, "pi", "restoreAnchors")
            self.assertEqual(act(restored, "pi", "signoff")["phase"], "final")

    def test_conflicting_anchor_proposals(self):
        args = dict(anchor="sample", value="2014–2022 制造业", reason=" 变更！ ")
        self.reject(stage(0), "jia", "changeAnchor", **args)
        self.assertTrue(act(stage(0), "pi", "changeAnchor", **args)["anchorStale"])
        s = act(stage(0), "yi", "proposeAnchor", **args)
        self.assertEqual(s["utterances"][-1]["text"], args["reason"])
        for start in ("2015", "2016"):
            s = act(s, "jia", "say", text=start + "至2022")
        self.assertEqual(
            len(
                [
                    c
                    for c in s["cards"]
                    if c["status"] == "open" and c["kind"] == "anchor"
                ]
            ),
            2,
        )
        c = card(s, "anchor")
        self.assertEqual(c["type"], "conflict")
        s = act(s, "pi", "decideAnchor", card=c["id"], choice="approve")
        self.assertFalse(
            any(c["status"] == "open" and c["kind"] == "anchor" for c in s["cards"])
        )
        self.assertEqual(act(s, "jia", "say", text=JIA_WORDS)["phase"], "unrecorded")

    def test_data_stale(self):
        s = act(stage(8), "jia", "resolveCard", card="c-stale", result="标为待重跑")
        self.assertFalse(act(s, "jia", "settleStale", id="lit")["stale"])
        s = invalidate_data(s, "yi")
        self.reject(s, "pi", "signoff")
        self.assertEqual(s["stale"]["interpret"], "check")

    def test_graph(self):
        s = stage(0)
        self.reject(s, "jia", "addEdge", source="interpret", target="baseline")
        self.reject(s, "jia", "addEdge", source="missing", target="baseline")
        s = act(s, "jia", "removeEdge", id="e-base-int")
        s = act(s, "jia", "addEdge", source="interpret", target="baseline")
        s = act(s, "yi", "addUTest")
        self.assertFalse(any(e["id"] == "e-base-ut" for e in s["edges"]))
        s = act(s, "jia", "addNode", title="文献", zone="explore")
        id = s["nodes"][-1]["id"]
        self.reject(s, "yi", "removeNode", id=id)
        self.reject(s, "pi", "removeNode", id="idea")
        s = act(s, "pi", "renameNode", id=id, title="文献复查")
        s = act(s, "yi", "moveNode", id=id, x=2, y=3)
        s = act(s, "jia", "removeNode", id=id)
        self.assertFalse(any(e["source"] == id for e in s["edges"]))

    def test_draft_frontend_decisions(self):
        note = "  请核对。 "
        self.reject(stage(2), "yi", "declineRun", note=note)
        self.reject(stage(3), "jia", "declineRun", note=note)
        s = act(stage(3), "yi", "declineRun", note=note)
        self.assertEqual(s["messages"][-1]["text"], note)
        self.reject(s, "yi", "declineRun", note=note)
        s = act(act(s, "yi", "addUTest"), "yi", "runUTest")
        self.assertFalse(s["declined"])
        self.reject(stage(8), "yi", "hold", note=note)
        s = act(stage(8), "pi", "hold", note=note)
        self.assertEqual(s["utterances"][-1]["text"], note)
        self.assertTrue(s["held"])
        self.reject(s, "pi", "hold", note=note)
        self.assertFalse(act(s, "pi", "signoff")["held"])
        s = act(
            stage(0),
            "pi",
            "changeAnchor",
            anchor="measure",
            value="其他测度",
            reason="",
        )
        self.assertEqual(card(s, "anchor", "done")["change"]["after"], "其他测度")
