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
PEOPLE = {"pi": "张老师", "jia": "甲", "yi": "乙"}
OWNER = {"write": "jia", "stat": "yi", "gate": "pi"}     # 哪个 Bot 归谁。总管和检查 Bot 没有主人

# Bot 自带的，不归哪个 MCP，由 crew 接。开工是聊天用的，其余是组长用的，子 Agent 都用不了
BUILT_IN = frozenset(_DATA["built_in"])
START, DISPATCH, COLLECT, MERGE, PARAGRAPH = _DATA["built_in"]


def tools_of(bot: str) -> frozenset:
    """这个 Bot 挂了的 MCP 里的全部工具"""
    return frozenset(t for m in BOTS[bot] for t in MCPS[m]["tools"])


def for_lead(bot: str) -> frozenset:
    return tools_of(bot) | BUILT_IN - {START} - (set() if bot == "write" else {PARAGRAPH})


def for_sub(bot: str) -> frozenset:
    """子 Agent 只查不写，也不能找人、不能再往下派"""
    return tools_of(bot) - WRITES - frozenset(MCPS["messages"]["tools"])


def for_chat(bot: str) -> frozenset:
    """私下聊天：能查，能开工，能做技能、接 MCP、装插件"""
    return for_sub(bot) | {START, *MCPS["toolbox"]["tools"]}


def _obj(need: str = "", /, **props) -> dict:
    return {"type": "object", "properties": props, "required": need.split(), "additionalProperties": False}


def _s(what: str) -> dict:
    return {"type": "string", "description": what}


def _list(item: dict, what: str, **more) -> dict:
    return {"type": "array", "items": item, "description": what, **more}


_DRAFT = _s("哪一稿，比如 v1")
_TEXT = _s("正文")
_RESULT = _s("哪次计算的编号")
_REF = _obj("ref", ref=_s("表里的数字，比如 t2.b"))
_BOT = {"type": "string", "enum": sorted(BOTS)}
_YES = {"type": "boolean"}
_ASKED = {**_YES, "description": "人点名要的填 true，名字照人说的写。你自己找来的不填"}


def _about(tool: str) -> str:
    return _DATA["about"][tool]["does"]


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
    START: (_about(START), _obj(
        "bot line task", bot={**_BOT, "description": "交给谁。拿不准就交给总管 main"}, line=_s("给人看的一句话"),
        task=_s("要做什么，把需要的材料和对方的原话都写上，单看这一段就能懂"))),
    DISPATCH: (_about(DISPATCH), _obj(
        "why jobs", why=_s("为什么这样安排，一句话"),
        jobs=_list(_obj("name do", name=_s("几个字的名字"), do=_s("做什么，给它需要的材料"), done=_s("怎样算做好"),
                        bot={**_BOT, "description": "交给哪个 Bot 的小组。只有总管能填，不填就是自己的子 Agent"},
                        n={"type": "integer", "description": "让第几个接着改。新的活不填"}), "一件一条，互不影响的一起派"))),
    COLLECT: (_about(COLLECT), _obj(wait={"type": "number", "description": "最多等几秒，不填就是 50"})),
    MERGE: (_about(MERGE), _obj(
        "results", results=_list(_obj("n ok", n={"type": "integer", "description": "第几个"}, ok=_YES, why=_s("不能用的原因")), "一份一条"))),
    PARAGRAPH: (_about(PARAGRAPH), _obj(
        "segs", segs=_list({"anyOf": [{"type": "string"}, _REF]}, "一段一段的，文字和引用交替。数字写 {\"ref\": \"t2.b\"}", minItems=1))),
    "save_skill": (_about("save_skill"), _obj(
        "name when body", name=_s("短名字，一看就知道做什么"), when={**_s("什么时候用，一句话"), "maxLength": 500},
        body={**_s("正文：分几步，每步做什么，怎样算做好。只写做法，不写私下的话，不写密钥"), "maxLength": 20000},
        share={**_YES, "description": "给不给全组用。不填：私下做的只给本人，公开的活里做的给全组"},
        replace={**_YES, "description": "存成同名那个的新版，旧版留着"})),
    "add_mcp": (_about("add_mcp"), _obj(
        "name kind why", name=_s("英文短名字"), kind={"type": "string", "enum": ["http", "stdio"]}, url=_s("http 的填地址"),
        command=_s("stdio 的填命令"), args=_list(_s("一个参数"), "stdio 的参数"), why=_s("接来做什么，一句话"),
        key=_s("要用密钥的，只写引用名，SF_MCP_ 开头。不写密钥本身"), asked=_ASKED, replace={**_YES, "description": "换掉同名的那个"})),
    "add_plugin": (_about("add_plugin"), _obj(
        "name source why", name=_s("插件名"), source=_s("从哪里装：owner/repo、https 地址，或本机文件夹"), why=_s("装来做什么，一句话"), asked=_ASKED)),
}
