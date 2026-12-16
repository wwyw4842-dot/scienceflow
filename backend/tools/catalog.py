"""工具清单：有哪些工具、归哪个 MCP、哪个 Bot 能用、要给什么参数。

名字和归属在 catalog.json，和前端是同一份，`frontend/tests/catalog.test.ts` 会核对。
"""
import json
from pathlib import Path

_DATA = json.loads(Path(__file__).with_name("catalog.json").read_text(encoding="utf8"))
MCPS: dict = _DATA["mcps"]
BOTS: dict = _DATA["bots"]
WRITES = frozenset(_DATA["writes"])
MCP_OF = {t: m for m, x in MCPS.items() for t in x["tools"]}

# 组长交结果用的。算 Bot 自带，不归哪个 MCP，子 Agent 用不了
DISPATCH, MERGE, PARAGRAPH = "dispatch", "merge_results", "write_paragraph"
HAND_IN = frozenset({DISPATCH, MERGE, PARAGRAPH})


def tools_of(bot: str) -> frozenset:
    """这个 Bot 挂了的 MCP 里的全部工具"""
    return frozenset(t for m in BOTS[bot] for t in MCPS[m]["tools"])


def for_lead(bot: str) -> frozenset:
    return tools_of(bot) | (HAND_IN if bot == "write" else HAND_IN - {PARAGRAPH})


def for_sub(bot: str) -> frozenset:
    """子 Agent 只查不写，也不能找人、不能再往下派"""
    return tools_of(bot) - WRITES - frozenset(MCPS["messages"]["tools"])


def _obj(need: str = "", /, **props) -> dict:
    return {"type": "object", "properties": props, "required": need.split(), "additionalProperties": False}


def _s(what: str) -> dict:
    return {"type": "string", "description": what}


def _list(item: dict, what: str, **more) -> dict:
    return {"type": "array", "items": item, "description": what, **more}


_DRAFT = _s("哪一稿，比如 v1")
_TEXT = _s("正文")
_RESULT = _s("哪次计算的编号")
_REF = _obj("ref", ref={"type": "string", "pattern": r"^[a-z0-9]+\.[A-Za-z0-9]+$", "description": "表里的数字，比如 t2.b"})

# 工具名 → (说明, 参数)
INPUTS: dict[str, tuple[str, dict]] = {
    "read_memory": ("读在用的记忆和锚点", _obj()),
    "remember": ("记一条记忆。可能要主人批准才生效", _obj("text", text=_s("一条只记一件事"))),
    "check_anchors": ("看一句话和哪个锚点对不上", _obj("text", text=_s("要核对的话"))),
    "read_review": ("读复核意见原话", _obj("draft", draft=_DRAFT)),
    "read_note": ("读张老师的批注原话", _obj("draft", draft=_DRAFT)),
    "collect_evidence": ("收两个版本各自的原话、规范和数字来源", _obj("a b", a=_DRAFT, b=_DRAFT)),
    "search_skills": ("查这次该用哪些写作规范，哪些让位了，为什么", _obj("topic", topic=_s("写哪一类内容"))),
    "search_notes": ("查文献笔记", _obj("words", words=_s("关键词"))),
    "probe_fields": ("看数据有哪些字段、多少行、缺什么", _obj("data", data=_s("数据文件名"))),
    "run_regression": ("跑回归，返回计算编号", _obj(
        "y x", y=_s("被解释变量"), x=_list(_s("变量名"), "解释变量"), controls=_list(_s("变量名"), "控制变量"),
        fixed=_list(_s("变量名"), "固定效应"), cluster=_s("按什么聚类"), where=_s("只用哪部分样本"))),
    "sasabuchi_test": ("检验有没有倒 U 型", _obj("result", result=_RESULT)),
    "fieller_interval": ("算拐点和它的 95% 区间", _obj("result", result=_RESULT)),
    "recompute": ("用另一套算法再算一遍", _obj("result", result=_RESULT)),
    "compare_results": ("核对两次计算一不一致", _obj("a b", a=_RESULT, b=_RESULT)),
    "read_table": ("读统计表。只给引用名和含义，正文里写引用，不写数字", _obj("table", table=_s("哪张表，比如 t2"))),
    "trace_numbers": ("查正文里每个数字来自哪张表", _obj("draft", draft=_DRAFT)),
    "save_table": ("把一次计算存成表", _obj("result title", result=_RESULT, title=_s("表名"))),
    "check_claims": ("查哪句强论断还没有检验", _obj("draft", draft=_DRAFT)),
    "check_units": ("查有没有把没取对数的读成百分比", _obj("draft", draft=_DRAFT)),
    "check_words": ("对照原话，看哪里偏离了", _obj("draft", draft=_DRAFT)),
    "check_ready": ("三条红线各自过没过", _obj("draft", draft=_DRAFT)),
    "draft_handoff": ("起草交接单，不发出去", _obj("to need why", to=_s("谁能补"), need=_s("缺什么"), why=_s("为什么需要"))),
    "send_message": ("发一条消息。没有批准记录会先去问人", _obj("to text", to=_s("发给谁"), text=_s("内容"))),
    "ask_person": ("出一张批准卡片，等人决定", _obj(
        "who does affects undo", who=_s("问谁"), does=_s("要做什么"), affects=_s("会影响什么"), undo=_s("能不能撤回"))),
    DISPATCH: ("交出安排。互不影响的事，一件派一个子 Agent；小活不派，jobs 留空", _obj(
        "why jobs", why=_s("为什么这样安排，一句话"),
        jobs=_list(_obj("name do done", name=_s("几个字的名字"), do=_s("做什么，给它需要的材料"), done=_s("怎样算做好")),
                   "派给子 Agent 的活，最多 4 件", maxItems=4))),
    MERGE: ("验收子 Agent 交的活，每一份都要说收不收", _obj(
        "results", results=_list(_obj("n ok", n={"type": "integer", "description": "第几个子 Agent"},
                                      ok={"type": "boolean"}, why=_s("退回的原因，说清怎么改")), "每个子 Agent 一条"))),
    PARAGRAPH: ("交正文。遇到数字写 {\"ref\": \"t2.b\"}，不能写数字本身", _obj(
        "segs", segs=_list({"anyOf": [{"type": "string"}, _REF]}, "一段一段的，文字和引用交替", minItems=1))),
}
