"""Pure AppState transitions for the main frontend.

Pass server-owned stats={"t2": {"b": ..., "se": ..., "n": ...},
"t3": {"b1": ..., "se1": ..., "b2": ..., "se2": ..., "n": ..., "turning": ...,
"ciLow": ..., "ciHigh": ..., "xMax": ..., "t": ..., "p": ..., "supported": bool}}.
Supply t2 at initialization, t3 at runUTest (or both to state_at).
Preserve the returned snapshot including stats. The adapter owns role resolution,
data identity, request deduplication, transactions, persistence and broadcasts.
On dataset replacement call invalidate_data, then reset with newly computed tables.
now is an optional display timestamp. duration_ms includes external compute when supplied.
"""

import json
import re
from copy import deepcopy
from pathlib import Path
from datetime import datetime, timezone
from time import perf_counter

from .replay import (
    LABELS,
    PI_NOTE,
    check_adherence,
    detect_slots,
    key,
    numeric,
    paragraph,
    pick,
    recorded,
    run_redlines,
    supported,
)

_DEMO = json.loads(Path(__file__).with_name("demo.json").read_text(encoding="utf8"))
_ORIGINAL = {x["id"]: x["value"] for x in _DEMO["seed"]["anchors"]}
_ROLES = ("jia", "yi", "pi")
_OWNER = {
    "jia": (
        "say",
        "markHypothesis",
        "draftHandoff",
        "editHandoff",
        "sendHandoff",
        "rewrite",
        "applyNote",
    ),
    "yi": (
        "declineRun",
        "addUTest",
        "runUTest",
        "returnHandoff",
        "approveDraft",
        "rejudge",
    ),
    "pi": (
        "hold",
        "decide",
        "signoff",
        "decideAnchor",
        "restoreAnchors",
        "changeAnchor",
    ),
}
_PHASES = {
    "hold": ("signoff",),
    "declineRun": ("blocked",),
    "say": ("empty", "unrecorded"),
    **{
        k: ("blocked",)
        for k in (
            "markHypothesis",
            "draftHandoff",
            "editHandoff",
            "sendHandoff",
            "returnHandoff",
            "rewrite",
        )
    },
    "approveDraft": ("passed",),
    "rejudge": ("passed",),
    "decide": ("forked",),
    "applyNote": ("decided",),
    "signoff": ("signoff",),
}


class WorkflowError(ValueError):
    """Rejected action. The input state is always unchanged."""


def require(ok, message="当前步骤不能执行此操作"):
    if not ok:
        raise WorkflowError(message)


def field(a, k, allow_empty=False):
    v = a.get(k)
    require(isinstance(v, str) and (allow_empty or v.strip()), f"{k} 必须是有效文本")
    return v


def get(items, id):
    row = next((x for x in items if x["id"] == id), None)
    require(row is not None, f"找不到 {id}")
    return row


def changed(s):
    return any(a["value"] != _ORIGINAL[a["id"]] for a in s["anchors"])


def initial_state(stats=None, *, now=None, duration_ms=None):
    s = deepcopy(_DEMO["seed"])
    s.update(stats={}, held=False, declined=False, messages=[])
    if stats is not None and "t2" in stats:
        tx = _Transition(s, "yi", now, duration_ms)
        tx.table(stats, "t2")
        tx.log(
            "code", "基准面板回归", "生成表 2", node="baseline", table=s["stats"]["t2"]
        )
        tx.finish()
    return s


def state_at(stage, stats=None, *, now=None):
    require(type(stage) is int and 0 <= stage < len(_DEMO["stages"]), "演示进度不存在")
    s = initial_state(stats, now=now)
    for actions in _DEMO["stages"][: stage + 1]:
        for a in actions:
            s = apply_action(s, a, a["as"], stats=stats, now=now)
    return s


def apply_action(state, action, actor, *, stats=None, now=None, duration_ms=None):
    require(isinstance(action, dict), "动作格式错误")
    require(actor in _ROLES and action.get("as", actor) == actor, "角色不匹配")
    op = field(action, "type")
    for role, ops in _OWNER.items():
        require(op not in ops or role == actor, "角色无权执行此操作")
    if op in _PHASES:
        require(
            state["phase"] in _PHASES[op], f"当前阶段 {state['phase']} 不能执行 {op}"
        )
    if op in (set(_PHASES) - {"say", "markHypothesis", "editHandoff"}) | {"runUTest"}:
        require(
            not changed(state) and not state.get("dataStale"),
            "上游已变更，旧结果可能过期",
        )
    tx = _Transition(deepcopy(state), actor, now, duration_ms)
    tx.run(op, deepcopy(action), stats)
    return tx.finish()


def invalidate_data(state, actor, *, now=None):
    """Adapter-only notification after replacing the active dataset."""
    require(actor in _ROLES, "未知角色")
    tx = _Transition(deepcopy(state), actor, now, None)
    tx.s["dataStale"] = True
    tx.invalidate()
    tx.log("wait", "数据已更新", "旧结果不能定稿", node="baseline")
    return tx.finish()


class _Transition:
    def __init__(self, s, actor, now, duration):
        self.s = s
        self.actor = actor
        self.start = perf_counter()
        self.duration = duration
        self.index = len(s["trace"])
        s["now"] = now or datetime.now(timezone.utc).isoformat(timespec="milliseconds")

    def finish(self):
        ms = (
            self.duration
            if self.duration is not None
            else round((perf_counter() - self.start) * 1000, 4)
        )
        require(numeric(ms) and ms >= 0, "耗时无效")
        for event in self.s["trace"][self.index :]:
            event["durationMs"] = ms
        return self.s

    def uid(self, prefix):
        self.s["seq"] += 1
        return prefix + str(self.s["seq"])

    def log(self, kind, title, detail="", node="interpret", branch="A", **extra):
        self.s["trace"].append(
            dict(
                id=self.uid("t"),
                kind=kind,
                node=node,
                branch=branch,
                by=self.actor,
                title=title,
                detail=detail,
                at=self.s["now"],
                **deepcopy(extra),
            )
        )

    def push(self, type, kind, to, title, body="", status="open", sender=None, **extra):
        self.s["cards"].append(
            dict(
                id=self.uid("c"),
                type=type,
                kind=kind,
                to=to,
                title=title,
                body=body,
                status=status,
                at=self.s["now"],
                **{"from": sender or self.actor},
                **extra,
            )
        )

    def find(self, kind, status="open"):
        return next(
            (c for c in self.s["cards"] if c["kind"] == kind and c["status"] == status),
            None,
        )

    def close(self, c, result):
        require(c, "缺少待处理卡片")
        c.update(status="done", result=result, doneAt=self.s["now"])

    def utter(self, text, where, slots=None, by=None, node="interpret", branch="A"):
        u = dict(
            id=self.uid("u"),
            text=text,
            where=where,
            slots=slots or [],
            by=by or self.actor,
            at=self.s["now"],
            confirmed=by is None,
            nodeId=node,
        )
        if by:
            u["relayedBy"] = self.actor
        self.s["utterances"].append(u)
        self.log(
            "say", where, quote=text, node=node, branch=branch, utteranceId=u["id"]
        )
        return u

    def table(self, stats, name):
        t = stats.get(name) if isinstance(stats, dict) else None
        require(isinstance(t, dict), f"缺少外部统计结果 {name}")
        fields = (
            "b se n"
            if name == "t2"
            else "b1 se1 b2 se2 n turning ciLow ciHigh xMax t p"
        )
        if name == "t3":
            require(type(t.get("supported")) is bool, "缺少检验支持标记")
        require(t.get("consistent", True) is True, "交叉复算不一致")
        if name == "t2" or t["supported"]:
            for k in fields.split():
                require(numeric(t.get(k)), f"{name}.{k} 缺失或无效")
        self.s["stats"][name] = deepcopy(t)

    def write(self, version, slots, decisions):
        s = self.s
        branch = "B" if version == "B" else "A"
        segs = paragraph(version, decisions)
        d = dict(
            id=version,
            branch=branch,
            at=s["now"],
            segs=segs,
            decisions=decisions,
            checks=run_redlines(segs, s["stats"]),
            adherence=check_adherence(segs, slots, decisions),
        )
        s["drafts"].append(d)
        passed = sum(c["ok"] for c in d["checks"])
        self.log("gate", "挑选规范", branch=branch, draft=version, decisions=decisions)
        self.log("write", "离线回放", version, branch=branch, draft=version)
        self.log(
            "recheck" if passed == 3 else "check",
            "红线检查",
            f"{passed}/3，原话遵从 {d['adherence']}",
            branch=branch,
            draft=version,
            checks=d["checks"],
        )
        if passed != 3:
            s["phase"] = "blocked"
        elif version == "v2":
            s.update(phase="passed", hypothesis=False)
            self.push(
                "review",
                "abReview",
                "yi",
                "复核「结果解读与成文」v2",
                "请核对数字、单位和论断强度。",
            )
            if self.find("handoffReturn"):
                self.close(self.find("handoffReturn"), "已重跑结果解读")
            if self.find("handoff", "done"):
                self.find("handoff", "done")["result"] = "已闭环，红线 3/3"
        return passed == 3

    def say(self, a):
        s = self.s
        text = field(a, "text")
        slots = a.get("slots", detect_slots(text))
        require(isinstance(slots, list), "标签格式错误")
        seen = set()
        for slot in slots:
            require(isinstance(slot, dict), "标签格式错误")
            k = field(slot, "id")
            require(k in LABELS and k not in seen, "未知或重复的标签")
            seen.add(k)
            slot["label"] = LABELS[k]
            field(slot, "value")
        self.utter(text, "结果解读与成文", slots)
        sample = get(s["anchors"], "sample")["value"]
        years = r"(20\d\d)\s*[-–—~至到]\s*(20\d\d)"
        said = re.search(years, text)
        old = re.search(years, sample)
        if said and old and said.groups() != old.groups():
            self.propose(
                "sample", re.sub(years, "–".join(said.groups()), sample), text, True
            )
            return
        hit = not changed(s) and not s.get("dataStale") and recorded(text, slots)
        decisions = pick(slots, hit)
        override = next((d for d in decisions if d.get("overridden")), None)
        if override and not self.find("override"):
            self.push(
                "review",
                "override",
                "yi",
                "原话覆盖了默认保守学术语气",
                override["reason"],
            )
        if not hit:
            s.update(phase="unrecorded", ruleDecisions=decisions)
            self.log("gate", "没有录制", "只保留规则结果", decisions=decisions)
            return
        s["ruleDecisions"] = None
        version = "v2" if s["utest"] == "done" else "v1"
        require(version == "v2" or "t2" in s["stats"], "缺少表 2")
        self.write(version, slots, decisions)

    def handoff(self, op, a, stats):
        s = self.s
        h = self.find("handoff", "draft")
        if op == "draftHandoff":
            require(s["utest"] != "done" and not h and not self.find("handoff"))
            self.push(
                "handoff",
                "handoff",
                "yi",
                "补跑非线性 U 型检验",
                "倒 U 型论断缺少检验，请补跑。",
                status="draft",
                note="",
            )
            self.log("wait", "起草交接卡")
        elif op in ("editHandoff", "sendHandoff"):
            require(h, "没有待发的交接草稿")
            if op == "editHandoff":
                h["note"] = field(a, "note", True)
                self.log("wait", "修改交接卡", h["note"])
            else:
                h.update(status="open", at=s["now"])
                self.log("wait", "交接给乙", h["note"])
        elif op == "addUTest":
            require(s["utest"] == "none")
            s["utest"] = "added"
            s["nodes"].append(
                dict(
                    id="utest",
                    title="非线性 U 型检验",
                    zone="verify",
                    owner="yi",
                    reviewer="jia",
                    x=320,
                    y=604,
                )
            )
            self.edge("utest", "interpret", "e-ut-int")
            if not self.reaches("utest", "baseline"):
                self.edge("baseline", "utest", "e-base-ut")
            self.log("decide", "新增 U 型检验", node="utest")
        elif op == "runUTest":
            require(s["utest"] == "added")
            self.table(stats, "t3")
            s.update(utest="done", declined=False)
            if h:
                s["cards"].remove(h)
            result = "支持倒 U 型" if supported(s["stats"]) else "不支持倒 U 型"
            for node in ("utest", "interpret"):
                self.log("code", "U 型检验", result, node=node, table=s["stats"]["t3"])
        elif op == "returnHandoff":
            require(s["utest"] == "done")
            self.close(self.find("handoff"), "已回传，等甲重跑后闭环")
            self.push(
                "handoff",
                "handoffReturn",
                "jia",
                "乙已补上 U 型检验",
                "请重跑结果解读。"
                if supported(s["stats"])
                else "检验不支持倒 U 型，强论断不能通过。",
            )
            self.log("wait", "回传表 3")
        else:
            require(
                s["utest"] == "done" and not self.find("handoff"),
                "需先完成检验并回传已发送的交接卡",
            )
            require(not any(d["id"] == "v2" for d in s["drafts"]), "已按本次结果重跑")
            words = next(
                u for u in reversed(s["utterances"]) if u["where"] == "结果解读与成文"
            )
            require(recorded(words["text"], words["slots"]), "没有录制")
            self.write("v2", words["slots"], pick(words["slots"], True))

    def review(self, op, a):
        s = self.s
        base = get(s["drafts"], "v2")
        words = next(
            u for u in reversed(s["utterances"]) if u["where"] == "结果解读与成文"
        )
        skipped = False
        if op == "approveDraft":
            self.close(self.find("abReview"), "已通过")
            s.update(adopted="v2", reviewedByPeer=True)
            self.log("decide", "乙复核通过")
        elif op == "rejudge":
            reason = field(a, "reason")
            require(
                a.get("snippet") == "conservative" and a.get("to") == "default",
                "没有录制此改判",
            )
            decisions = deepcopy(base["decisions"])
            tone = next(d for d in decisions if d["snippet"] == "conservative")
            tone.pop("overridden", None)
            tone.update(strength="default", by="human", reason=reason)
            self.utter(reason, "改判规范", branch="B")
            self.log("rejudge", "保守语气从建议改为挂载", branch="B", quote=reason)
            require(self.write("B", words["slots"], decisions), "B 版红线未通过")
            self.close(self.find("abReview"), "已改判，分出 B 版")
            self.push(
                "conflict",
                "abConflict",
                "pi",
                "结果解读用哪一版？",
                "仅改判保守语气，建议改为挂载。",
            )
            s["phase"] = "forked"
            return
        elif op == "decide":
            choice = a.get("choice")
            require(choice in ("A", "B"), "请选择 A 或 B")
            note = field(a, "note", True)
            s["adopted"] = "v2" if choice == "A" else "B"
            self.close(self.find("abConflict"), f"采用 {choice} 版")
            self.log("decide", f"采用 {choice} 版", branch=choice, quote=note)
            if note.strip():
                self.utter(note, "冲突裁决", branch=choice)
                self.push(
                    "review",
                    "applyNote",
                    "jia",
                    f"张老师采用 {choice} 版，并留了批注",
                    note,
                )
                s["phase"] = "decided"
                return
        elif op == "applyNote":
            note = next(
                u["text"] for u in reversed(s["utterances"]) if u["where"] == "冲突裁决"
            )
            skipped = s["adopted"] != "v2" or key(note) != key(PI_NOTE)
            if skipped:
                self.log(
                    "wait",
                    "批注没有录制",
                    "正文保持不变",
                    branch=get(s["drafts"], s["adopted"])["branch"],
                )
            else:
                decisions = deepcopy(base["decisions"])
                decision = next(d for d in decisions if d["snippet"] == "turningPoint")
                decision.update(
                    strength="default", by="code", reason="张老师要求补报拐点置信区间。"
                )
                require(self.write("v3", words["slots"], decisions), "批注版红线未通过")
                s["adopted"] = "v3"
            self.close(
                self.find("applyNote"),
                "批注已保存，正文未改" if skipped else "已按批注重写",
            )
        draft = get(s["drafts"], s["adopted"])
        require(
            supported(s["stats"])
            and all(c["ok"] for c in run_redlines(draft["segs"], s["stats"])),
            "证据不足，无法定稿",
        )
        if op == "signoff":
            self.close(self.find("signoff"), "已定稿")
            s.update(phase="final", held=False)
            for m in s.get("messages", []):
                if m.get("nodeId") == "interpret" and m.get("task") == "open":
                    m["task"] = "done"
            self.log("final", "张老师定稿", branch=draft["branch"], draft=s["adopted"])
        else:
            s["phase"] = "signoff"
            self.push(
                "signoff",
                "signoff",
                "pi",
                "结果解读请您定稿",
                "批注没有录制，正文未改。" if skipped else "三条红线已通过。",
                sender="jia",
            )

    def propose(self, id, value, reason, conflict=False):
        anchor = get(self.s["anchors"], id)
        require(value != anchor["value"], "锚点未变更")
        for c in self.s["cards"]:
            if (
                c["kind"] == "anchor"
                and c["status"] == "open"
                and c["change"]["anchor"] == id
            ):
                require(conflict, "已有待裁决提议")
                if c["from"] == self.actor:
                    self.close(c, "已被后一句原话替代")
        self.push(
            "conflict" if conflict else "signoff",
            "anchor",
            "pi",
            anchor["label"] + "变更",
            reason,
            change=dict(anchor=id, before=anchor["value"], after=value, reason=reason),
        )

    def invalidate(self, change=None):
        s = self.s
        for n in s["nodes"]:
            id = n["id"]
            if (
                n["zone"] != "verify"
                or n.get("custom")
                or (id == "interpret" and not s["drafts"])
                or (id == "utest" and s["utest"] != "done")
            ):
                continue
            flags = s["anchorStale"] if change else s["stale"]
            flags[id] = "check"
            for c in s["cards"]:
                if (
                    c["kind"] == "stale"
                    and c["status"] == "open"
                    and c.get("nodeId") == id
                    and bool(c.get("change")) == bool(change)
                ):
                    self.close(c, "上游再次更新")
            self.push(
                "stale",
                "stale",
                n["owner"],
                n["title"] + "可能过期",
                "上游已更新，不自动重跑。",
                nodeId=id,
                **({"change": change} if change else {}),
            )
            self.log("wait", "上游更新，产物可能过期", node=id)

    def set_anchor(self, change):
        s = self.s
        id = change["anchor"]
        anchor = get(s["anchors"], id)
        require(
            anchor["value"] == change["before"] != change["after"],
            "提议已过期或锚点未变更",
        )
        anchor.update(value=change["after"], confirmedAt=s["now"])
        self.log(
            "decide",
            "更新" + anchor["label"],
            change["after"],
            node="anchors",
            change=change,
        )
        for c in s["cards"]:
            if c["status"] != "open":
                continue
            if c["kind"] == "anchor" and c["change"]["anchor"] == id:
                self.close(c, "锚点已更新，需要时请重新提议")
            if c["kind"] == "stale" and c.get("change") and not changed(s):
                self.close(c, "锚点已改回")
        if changed(s):
            self.invalidate(change)
        else:
            s["anchorStale"] = {}

    def anchors(self, op, a):
        s = self.s
        if op == "restoreAnchors":
            require(changed(s))
            for x in s["anchors"]:
                value = _ORIGINAL[x["id"]]
                if x["value"] != value:
                    self.set_anchor(
                        dict(
                            anchor=x["id"],
                            before=x["value"],
                            after=value,
                            reason="恢复原锚点",
                        )
                    )
        elif op == "decideAnchor":
            c = get(s["cards"], field(a, "card"))
            require(c["kind"] == "anchor" and c["status"] == "open")
            choice = field(a, "choice")
            results = dict(
                keep="维持原锚点",
                parallel="留作稳健性支线",
                approve="已批准，下游已提醒",
            )
            require(choice in results, "未知裁决")
            self.close(c, results[choice])
            change = c["change"]
            self.log("decide", results[choice], node="anchors", change=change)
            if choice == "parallel":
                id = self.uid("n")
                s["nodes"].append(
                    dict(
                        id=id,
                        title="稳健性支线：" + change["after"],
                        zone="verify",
                        owner="yi",
                        reviewer="jia",
                        x=320,
                        y=760,
                        custom=True,
                    )
                )
                self.edge("robust", id)
            elif choice == "approve":
                self.set_anchor(change)
        else:
            id = field(a, "anchor")
            x = get(s["anchors"], id)
            value = field(a, "value").strip()
            reason = field(a, "reason", op == "changeAnchor")
            if reason.strip():
                self.utter(reason, x["label"] + "变更提议", node="anchors")
            if op == "changeAnchor":
                change = dict(
                    anchor=id,
                    before=x["value"],
                    after=value,
                    reason=reason,
                    beforeAt=x["confirmedAt"],
                    approvedAt=s["now"],
                )
                self.push("signoff", "anchor", "pi", x["label"] + "变更", change=change)
                self.close(s["cards"][-1], "张老师自己改的")
                self.set_anchor(change)
            else:
                require(self.actor != "pi", "只有甲乙可提议")
                self.propose(id, value, reason)

    def resolve(self, a):
        s = self.s
        c = get(s["cards"], field(a, "card"))
        require(
            c["status"] == "open" and c["to"] == self.actor,
            "卡片已处理或不属于当前角色",
        )
        result = field(a, "result")
        node = c.get("nodeId", "interpret")
        if c["kind"] == "relay":
            require(result in ("已确认", "不是原话，未生效"), "未知确认结果")
            u = get(s["utterances"], c["utteranceId"])
            require(u["by"] == self.actor)
            u["confirmed"] = result == "已确认"
            node = u["nodeId"]
        elif c["kind"] == "stale":
            flags = s["anchorStale"] if c.get("change") else s["stale"]
            if result == "标为待重跑":
                flags[node] = "rerun"
            else:
                require(
                    result == "核对过，不用重跑"
                    and not c.get("change")
                    and not s.get("dataStale"),
                    "旧结果不能继续使用",
                )
                flags.pop(node, None)
        else:
            require(
                c["kind"] == "override" and result == "已知悉", "请使用对应的业务动作"
            )
        self.close(c, result)
        self.log("decide", c["title"], result, node=node, card=c["id"])

    def reaches(self, start, target):
        seen = set()
        stack = [start]
        while stack:
            node = stack.pop()
            if node == target:
                return True
            if node not in seen:
                seen.add(node)
                stack.extend(
                    e["target"] for e in self.s["edges"] if e["source"] == node
                )
        return False

    def edge(self, source, target, id=None):
        edges = self.s["edges"]
        require(not self.reaches(target, source), "连线会形成环")
        require(
            not any(e["source"] == source and e["target"] == target for e in edges),
            "重复连线",
        )
        edges.append(dict(id=id or self.uid("e"), source=source, target=target))

    def graph(self, op, a):
        s = self.s
        if op == "addNode":
            zone = field(a, "zone")
            require(zone in ("explore", "verify"), "未知区域")
            count = sum(
                n.get("custom", False) and n["zone"] == zone for n in s["nodes"]
            )
            id = self.uid("n")
            explore = zone == "explore"
            s["nodes"].append(
                dict(
                    id=id,
                    zone=zone,
                    title=field(a, "title").strip(),
                    owner=self.actor,
                    reviewer="yi" if self.actor == "jia" else "jia",
                    custom=True,
                    x=(268 if explore else 556) + count * 24,
                    y=130 + count * 14 if explore else 660 + count * 24,
                )
            )
            self.edge(id, "anchors") if explore else self.edge("anchors", id)
        elif op == "addEdge":
            id = field(a, "source")
            target = field(a, "target")
            require(
                {id, target} <= {n["id"] for n in s["nodes"]} | {"anchors"},
                "连线端点不存在",
            )
            self.edge(id, target)
        elif op == "removeEdge":
            edge = get(s["edges"], field(a, "id"))
            id = edge["source"]
            s["edges"].remove(edge)
        else:
            id = field(a, "id")
            node = get(s["nodes"], id)
            if op == "moveNode":
                require(numeric(a.get("x")) and numeric(a.get("y")), "无效坐标")
                node.update(x=a["x"], y=a["y"])
            else:
                require(self.actor in (node["owner"], "pi"), "只有主责人和导师可以编辑")
                if op == "renameNode":
                    node["title"] = field(a, "title").strip()
                else:
                    require(node.get("custom"), "只能移除自建步骤")
                    s["nodes"].remove(node)
                    s["edges"] = [
                        e for e in s["edges"] if id not in (e["source"], e["target"])
                    ]
        self.log("decide", "编辑流程", op, node=id)

    def run(self, op, a, stats):
        s = self.s
        if op == "say":
            self.say(a)
        elif op in ("hold", "declineRun"):
            note = field(a, "note")
            message = {
                "id": self.uid("m"),
                "from": self.actor,
                "to": "jia",
                "text": note,
                "at": s["now"],
            }
            if op == "hold":
                require(not s.get("held"))
                s["held"] = True
                branch = get(s["drafts"], s["adopted"])["branch"]
                self.utter(note, "定稿意见", branch=branch)
                self.log("decide", "张老师先不定稿", quote=note, branch=branch)
                message.update(task="open", nodeId="interpret")
            else:
                require(
                    not s.get("declined")
                    and s["utest"] != "done"
                    and self.find("handoff")
                )
                s["declined"] = True
                self.log("decide", "没批准运行检验", quote=note)
            s.setdefault("messages", []).append(message)
        elif op == "relay":
            node = get(s["nodes"], field(a, "nodeId"))
            by = field(a, "by")
            require(by in _ROLES and by != self.actor, "只能代录其他成员")
            u = self.utter(field(a, "text"), "代录", by=by, node=node["id"])
            self.push(
                "review",
                "relay",
                by,
                "确认代录原话",
                node["title"],
                utteranceId=u["id"],
            )
        elif op == "markHypothesis":
            require(not s["hypothesis"])
            s["hypothesis"] = True
            for d in s["drafts"]:
                for c in d["checks"]:
                    if not c["ok"]:
                        c["deferred"] = True
            self.log("decide", "标为待检验假说", "红线仍未通过")
        elif op in (
            "draftHandoff",
            "sendHandoff",
            "editHandoff",
            "addUTest",
            "runUTest",
            "returnHandoff",
            "rewrite",
        ):
            self.handoff(op, a, stats)
        elif op in ("approveDraft", "rejudge", "decide", "applyNote", "signoff"):
            self.review(op, a)
        elif op in ("proposeAnchor", "decideAnchor", "restoreAnchors", "changeAnchor"):
            self.anchors(op, a)
        elif op == "resolveCard":
            self.resolve(a)
        elif op == "settleStale":
            id = field(a, "id")
            require(
                get(s["nodes"], id)["owner"] == self.actor
                and s["stale"].get(id) == "rerun"
                and not s.get("dataStale")
            )
            del s["stale"][id]
            self.log("decide", "已重跑", node=id)
        elif op in (
            "addNode",
            "renameNode",
            "removeNode",
            "moveNode",
            "addEdge",
            "removeEdge",
        ):
            self.graph(op, a)
        else:
            raise WorkflowError("未知动作")
