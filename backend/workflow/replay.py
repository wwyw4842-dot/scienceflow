"""Offline recordings and deterministic checks. No numerical estimates live here."""

import re
import math

JIA_WORDS = "倒 U 型关系是本文核心创新，结论要写得鲜明，别写成 may suggest"
PI_NOTE = "保留鲜明的倒 U 型结论，正文同时把拐点的置信区间报出来"
LABELS = dict(strength="结论强度", object="核心对象", model="模型设定")


def key(text):
    return re.sub(r"""[\s“”"'。，,.!！、]""", "", text.lower())


def detect_slots(text):
    values = {}
    if re.search(
        r"鲜明|有力|明确写|写得?强|别写成\s*may|结论强度[：:]\s*强", text, re.I
    ):
        values["strength"] = "强"
    elif re.search("保守|谨慎|稳妥|稳一点|结论强度[：:]弱", text):
        values["strength"] = "弱"
    if re.search(r"倒\s*U\s*型", text, re.I):
        values["object"] = "倒 U 型关系"
    if re.search(r"对数|ln\s*\(", text, re.I):
        values["model"] = "取对数"
    return [dict(id=k, label=LABELS[k], value=v) for k, v in values.items()]


def recorded(text, slots):
    expected = detect_slots(JIA_WORDS)
    return (
        key(text) == key(JIA_WORDS)
        and len(slots) == len(expected)
        and {s["id"]: s["value"] for s in slots}
        == {s["id"]: s["value"] for s in expected}
    )


def strong(slots):
    return any(s["id"] == "strength" and s["value"] == "强" for s in slots)


def pick(slots, hit):
    def decision(snippet, strength, reason):
        return dict(
            snippet=snippet,
            strength=strength,
            by="llm" if hit else "rule",
            reason=reason if hit else "校验区默认值。",
        )

    tone = decision("conservative", "default", "默认保守语气。")
    if strong(slots):
        tone.update(
            by="code",
            strength="suggest",
            overridden=True,
            reason="原话锁定结论强度为强，保守语气让位。",
        )
    return [
        tone,
        decision("threeLine", "default", "回归表使用课题组格式。"),
        decision("coefReport", "default", "系数同时报告标准误和样本量。"),
        decision("turningPoint", "suggest", "拐点区间由作者决定。"),
        decision("litExpand", "off", "结果解读不逐篇对比文献。"),
        decision("logUnit", "off" if hit else "default", "被解释变量没有取对数。"),
    ]


def paragraph(version):
    def ref(field):
        return {"ref": field}

    b = version == "B"

    def mark(*parts):
        return dict(mark="b" if b else "a", text=list(parts))

    out = [
        "数字经济发展水平与制造业企业绿色创新之间",
        mark("可能存在倒 U 型关系" if b else "呈现显著的倒 U 型关系"),
    ]
    if version == "v1":
        return out + [
            "。基准回归中，数字经济指数的系数为",
            ref("t2.b"),
            "（标准误",
            ref("t2.se"),
            "，N =",
            ref("t2.n"),
            "）。",
        ]
    out += [
        "。一次项系数为",
        ref("t3.b1"),
        "（标准误",
        ref("t3.se1"),
        "），二次项系数为",
        ref("t3.b2"),
        "（标准误",
        ref("t3.se2"),
        "，N =",
        ref("t3.n"),
        "）。拐点位于数字经济指数",
        ref("t3.turning"),
        "处",
    ]
    if version == "v3":
        out += ["，95% 置信区间为", ref("t3.ciLow"), "至", ref("t3.ciHigh")]
    if b:
        out += ["，", mark("样本上界为", ref("t3.xMax"))]
    out += ["。Sasabuchi 检验统计量 t =", ref("t3.t"), "，p =", ref("t3.p")]
    if b:
        out += ["，", mark("但这一结论仍需更大样本验证")]
    return out + ["。"]


def numeric(value):
    return (
        type(value) in (int, float)
        and abs(value) <= 1.7976931348623157e308
        and math.isfinite(value)
    )


def supported(stats):
    t = stats.get("t3", {})
    return (
        t.get("supported") is True
        and numeric(t.get("p"))
        and 0 <= t["p"] < 0.05
        and numeric(t.get("b2"))
        and t["b2"] < 0
        and t.get("consistent", True) is True
    )


def run_redlines(segs, stats, *, log_outcome=False):
    """stats contains trusted t2/t3 field dictionaries, never client action data."""
    refs = []

    def flatten(parts):
        for part in parts:
            if isinstance(part, str):
                yield part, part
            elif "ref" in part:
                table, _, field = part["ref"].partition(".")
                value = stats.get(table, {}).get(field)
                refs.append(table in ("t2", "t3") and numeric(value))
                yield "", str(value)
            else:
                yield from flatten(part["text"])

    tokens = list(flatten(segs))
    raw = "".join(r for r, _ in tokens)
    plain = "".join(p for _, p in tokens)
    typed = re.sub(r"在\s*(1|5|10)%\s*水平|(90|95|99)%\s*置信", "", raw)
    causal = re.search("因果(效应|关系|影响|作用)", raw)
    claim = re.search(
        r"(显著|明确|证实|呈现)[^，。；]{0,6}倒\s*U\s*型|倒\s*U\s*型[^，。；]{0,6}显著",
        raw,
        re.I,
    )
    percent = re.search(
        r"(提升|提高|增加|增长|上升|扩大|下降|降低|减少|缩小)[^。；]{0,6}(?:\d+(?:\.\d+)?\s*[%％]|百分之)",
        plain,
    )
    return [
        dict(id="backlink", ok=all(refs) and not re.search(r"\d", typed)),
        dict(id="claim", ok=not causal and (not claim or supported(stats))),
        dict(id="unit", ok=log_outcome is True or not percent),
    ]


def check_adherence(segs, slots, decisions):
    def words(parts):
        return "".join(
            p if isinstance(p, str) else words(p.get("text", [])) for p in parts
        )

    if not strong(slots) or not re.search(
        r"可能|或许|似乎|may\b|might\b|possibly|suggest", words(segs), re.I
    ):
        return "ok"
    if any(
        d["snippet"] == "conservative"
        and d["by"] == "human"
        and d["strength"] == "default"
        for d in decisions
    ):
        return "rejudged"
    return "drift"
