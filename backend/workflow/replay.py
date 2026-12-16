"""Offline recordings and deterministic checks. No numerical estimates live here."""

import re
import math
from pathlib import Path

import yaml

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


def load_skills(directory):
    catalog = {}
    for path in sorted(directory.glob("*.yaml")):
        spec = yaml.safe_load(path.read_text(encoding="utf8"))
        if not isinstance(spec, dict) or not all(
            isinstance(spec.get(k), str) and spec[k].strip()
            for k in ("id", "slot", "instruction", "reason")
        ):
            raise ValueError(f"{path.name} 缺少规范内容")
        if spec["id"] in catalog:
            raise ValueError(f"{path.name} 规范编号重复")
        if not isinstance(spec.get("applies_to"), list) or any(
            spec.get(k) not in ("default", "suggest", "off")
            for k in ("explore", "verify", "recorded")
        ):
            raise ValueError(f"{path.name} 适用范围或强度无效")
        catalog[spec["id"]] = spec
    if not {"conservative", "turningPoint"} <= catalog.keys():
        raise ValueError("缺少改判或批注所需的规范")
    return catalog


SKILLS = load_skills(Path(__file__).resolve().parents[1] / "skills")


def pick(slots, hit):
    decisions = []
    for name, spec in SKILLS.items():
        if "interpret_result" not in spec["applies_to"]:
            continue
        item = dict(snippet=name, instruction=spec["instruction"])
        if "sentence" in spec:
            item["sentence"] = spec["sentence"]
        if any(spec.get("conflicts", {}).get(s["id"]) == s["value"] for s in slots):
            item.update(by="code", strength="suggest", overridden=True,
                        reason=f"原话锁定{spec['slot']}，冲突规范让位。")
        elif hit:
            item.update(by="llm", strength=spec["recorded"], reason=spec["reason"])
        else:
            item.update(by="rule", strength=spec["verify"], reason="校验区默认值。")
        decisions.append(item)
    return decisions


def paragraph(version, decisions):
    def ref(field):
        return {"ref": field}

    b = version == "B"

    def mark(*parts):
        return dict(mark="b" if b else "a", text=list(parts))

    context = [
        d["sentence"] for d in decisions
        if d["strength"] == "default" and d.get("sentence")
    ]
    out = context + [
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
