"""工具清单：有哪些工具、归哪个 MCP、哪个 Bot 能用、要给什么参数。

名字和归属在 catalog.json，和前端是同一份，`frontend/tests/catalog.test.ts` 会核对。
"""
import copy
import json
from pathlib import Path

_DATA = json.loads(Path(__file__).with_name("catalog.json").read_text(encoding="utf8"))
MCPS: dict = _DATA["mcps"]
BOTS: dict = _DATA["bots"]          # 固定的五个。自己建的见 backend/agents/bots.py
WRITES = frozenset(_DATA["writes"])
MCP_OF = {t: m for m, x in MCPS.items() for t in x["tools"]}
PEOPLE = {"pi": "张老师", "jia": "甲", "yi": "乙"}
NAMES = {"main": "Orchestrator", "write": "Writer", "stat": "Analyst", "check": "Verifier", "gate": "Gate"}
MARKS = {"main": "O", "write": "W", "stat": "A", "check": "V", "gate": "G"}
JOBS = {
    "main": "全局课题统筹、记忆锚点核对与跨模块调度",
    "write": "文献引证、写作规范挑选与论文多版本撰稿",
    "stat": "数据探测、统计/机器学习建模、独立复算与图表产物",
    "check": "同行质检、数字出处回链、论断核查与旁注提醒",
    "gate": "多版分歧证据比对、锚点仲裁与导师定稿准入",
}
OWNER = {"write": "jia", "stat": "yi", "gate": "pi"}     # 哪个 Bot 归谁。Orchestrator 和 Verifier 没有主人，自己建的归建它的人
MODULE_IDS = tuple(m for m in MCPS if m != "toolbox")

# Bot 自带的，不归哪个 MCP，由 crew 接。都是组长用的，子 Agent 用不了
BUILT_IN = frozenset(_DATA["built_in"])
DISPATCH, COLLECT, MERGE, READ, PARAGRAPH, NOTE = _DATA["built_in"]


def default_spec(bot: str) -> dict:
    """5 个预置席位与自建席位的默认模块封装定义。"""
    is_preset = bot in BOTS
    mods = [m for m in BOTS.get(bot, BOTS["write"]) if m != "toolbox"]
    return {
        "id": bot,
        "name": NAMES.get(bot, bot),
        "mark": MARKS.get(bot, (bot[:1] or "B").upper()),
        "job": JOBS.get(bot, ""),
        "modules": mods,
        "canWriteDraft": (bot in ("main", "write")) if is_preset else True,
        "canSaveTable": bot == "stat",
        "preset": is_preset,
    }


def normalize_modules(modules: list[str] | tuple[str, ...] | None, fallback_bot: str = "write") -> list[str]:
    if modules is None:
        return default_spec(fallback_bot)["modules"]
    seen: list[str] = []
    for m in modules:
        if isinstance(m, str) and m in MODULE_IDS and m not in seen:
            seen.append(m)
    return seen


def tools_of(bot: str, spec: dict | None = None) -> frozenset:
    """根据 Bot 封装对象挂载的模块列表计算可用 MCP 工具（toolbox 始终内置挂载）。"""
    mods = normalize_modules(spec.get("modules") if isinstance(spec, dict) and "modules" in spec else None, bot)
    active_mcps = [*mods, "toolbox"]
    return frozenset(t for m in active_mcps if m in MCPS for t in MCPS[m]["tools"])


def for_lead(bot: str, spec: dict | None = None) -> frozenset:
    """按 Bot 封装配置动态计算组长可用工具集（严格按挂载模块与 canWriteDraft / canSaveTable 放行）。"""
    cfg = {**default_spec(bot), **(spec or {})}
    can_write_draft = bool(cfg.get("canWriteDraft", (bot in ("main", "write") or bot not in BOTS)))
    can_save_table = bool(cfg.get("canSaveTable", bot == "stat"))
    built_in = BUILT_IN if can_write_draft else (BUILT_IN - {PARAGRAPH})
    mcp_tools = tools_of(bot, cfg) - (frozenset() if can_save_table else {"save_table"})
    return mcp_tools | built_in


def for_sub(bot: str, spec: dict | None = None) -> frozenset:
    """子 Agent 继承所属模块的分析/检索/代码计算工具及 read_draft 读稿权，不越界写入、不递归派活。"""
    return (for_lead(bot, spec) - BUILT_IN - WRITES - {"draft_handoff"}) | {READ}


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
_N = {"type": "integer", "minimum": 1}
_PART = _s("哪个小节，比如“引言”。说不清就不填")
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
    DISPATCH: (_about(DISPATCH), _obj(
        "why jobs", why=_s("打算怎么干，一句话，人看得到"),
        jobs=_list(_obj("name do", name=_s("几个字的名字"), do=_s("做什么，一两句话，给它需要的材料"), done=_s("怎样算做好，一句话"),
                        bot=_s("交给哪个 Bot 的小组，不填就是自己的子 Agent"),
                        n={"type": "integer", "description": "让第几个接着改。新的活不填"}), "一件一条，互不影响的一起派"))),
    COLLECT: (_about(COLLECT), _obj(wait={"type": "number", "description": "最多等几秒，不填就是 50"})),
    MERGE: (_about(MERGE), _obj(
        "results", results=_list(_obj("n ok", n={"type": "integer", "description": "第几个"}, ok=_YES, why=_s("不能用的原因")), "一份一条"))),
    READ: (_about(READ), _obj()),
    PARAGRAPH: (_about(PARAGRAPH), _obj(
        "segs", segs=_list({"anyOf": [{"type": "string"}, _REF]}, "这一段的正文，文字和引用交替。只有表里的数字才写引用 {\"ref\": \"t2.b\"}", minItems=1),
        n={**_N, "description": "换掉第几段。新写的不填"}, part=_PART)),
    NOTE: (_about(NOTE), _obj("n text", n={**_N, "description": "第几段"}, text=_s("一句话，只说事，给人看"))),
    "run_code": (_about("run_code"), _obj(
        "title code", title={**_s("这一步做什么，几个字，给人看，比如“比三个模型”"), "maxLength": 30}, code=_s("Python 代码。表存成 CSV，图存成 PNG，文件名用中文，一看就懂"),
        skill={**_s("照哪个技能做的，写技能名。没有就不填"), "maxLength": 40},
        need=_list(_s("文件名"), "要用全组资料里的哪几个，会放进当前文件夹。当前文件夹里已经有的不用填"))),
    "list_files": (_about("list_files"), _obj()),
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
    "make_bot": (_about("make_bot"), _obj("name job", name=_s("名字，比如“引言写手”，最多 20 个字"), job=_s("一句话，它专门干什么"))),
}


def inputs(tool: str, mine: dict[str, str]) -> tuple[str, dict]:
    """工具的说明和参数。mine：说话的人自己建的 Bot，编号 → 名字和干什么。能交给哪些 Bot，按人不同"""
    what, schema = INPUTS[tool]
    if tool != DISPATCH:
        return what, schema
    schema = copy.deepcopy(schema)
    bot = schema["properties"]["jobs"]["items"]["properties"]["bot"]
    bot["enum"] = [*BOTS, *mine]
    if mine:
        bot["description"] += "。后面这几个是他自己建的，别人不知道，名字不要写进派活的话里：" + "；".join(f"{k} 是{v}" for k, v in mine.items())
    return what, schema
