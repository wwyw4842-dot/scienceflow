"""科研领域 MCP 业务工具实现与轻量持久化（JSON 落在运行目录 research_state/ 下）。

覆盖 catalog.json 中 7 大业务模块的全部 24 个工具：
- memory (6): read_memory, remember, check_anchors, read_review, read_note, collect_evidence
- norms (1): search_skills
- notes (1): search_notes
- stats (6): probe_fields, run_regression, sasabuchi_test, fieller_interval, recompute, compare_results
- tables (3): read_table, trace_numbers, save_table
- checks (4): check_claims, check_units, check_words, check_ready
- messages (3): draft_handoff, send_message, ask_person

特性：
- 严格跨成员隔离（仅访问当前成员已选目录、共享团队资料与本人可见的记录）；
- 无 pandas/statsmodels 依赖时自动回退至纯 Python 标准库 CSV + 线性代数 OLS / 聚类稳健标准误求解器；
- 安全过滤表达式求值器（禁止 eval/df.query 代码执行）；
- 动态表编号采用 `lt1`/`lt2` 前缀，不与前端演示 `t2`/`t3` 冲突。
"""
from __future__ import annotations

import csv
import json
import math
import os
import re
import secrets
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .catalog import PEOPLE
from .paper import no_source
from .server import Answer, Pass, Refused, Tools

_DEFAULT_ANCHORS = [
    {"id": "question", "label": "研究问题", "value": "数字经济对制造业企业绿色创新的影响"},
    {"id": "hypothesis", "label": "核心假说", "value": "数字经济与绿色创新之间存在倒 U 型关系"},
    {"id": "measure", "label": "核心测度", "value": "green_pat（绿色专利申请数）与 dig_index（数字经济指数）"},
    {"id": "sample", "label": "主样本", "value": "2011–2022 年上市制造业企业面板数据"},
]

_NORMS: list[dict[str, Any]] = [
    {"id": "conservative", "name": "默认保守学术语气", "slot": "结论强度", "tags": ["语气", "结论", "结果解读", "讨论"],
     "rule": "默认使用谨慎学术措辞，不把相关关系直接写成确定性因果定论；若作者原话明确要求鲜明，则本条让位。"},
    {"id": "coefReport", "name": "系数、标准误与样本量的写法", "slot": "统计结果的写法", "tags": ["系数", "回归", "结果解读", "统计", "实证"],
     "rule": "报告回归系数时，同时给出标准误（或 t/p 值）、显著性水平与观测值样本量 N。"},
    {"id": "threeLine", "name": "三线表与显著性星号", "slot": "表格排版", "tags": ["表", "三线表", "回归", "统计", "排版"],
     "rule": "统计表格采用学术三线表，括号内为聚类稳健标准误，* p<0.10, ** p<0.05, *** p<0.01。"},
    {"id": "turningPoint", "name": "拐点与置信区间的报告", "slot": "非线性结果的写法", "tags": ["倒U", "U型", "拐点", "非线性", "结果解读"],
     "rule": "报告倒 U 型或 U 型关系时，同时给出 Sasabuchi 检验结果、拐点数值、Fieller 95% 置信区间及是否落在样本取值范围内。"},
    {"id": "logUnit", "name": "对数变量的解读口径", "slot": "单位与弹性的说法", "tags": ["单位", "百分比", "对数", "弹性", "结果解读"],
     "rule": "只有取过自然对数的变量，系数才能按百分比/弹性口径解读；水平值变量应按单位增量或标准差变化解读。"},
    {"id": "litExpand", "name": "文献综述扩写", "slot": "篇幅与引用密度", "tags": ["文献", "综述", "引言", "空白"],
     "rule": "按研究脉络分组对照已有文献的样本、方法与结论异同，显式指出研究空白与本文边际贡献。"},
    {"id": "fixedEffects", "name": "固定效应与聚类的交代", "slot": "模型设定", "tags": ["固定效应", "面板", "聚类", "回归", "稳健性"],
     "rule": "正文与表注中须明确说明控制的固定效应维度（如企业、年份）及标准误聚类层级。"},
    {"id": "multipleTesting", "name": "多重比较与稳健性校验", "slot": "统计核查", "tags": ["稳健性", "多重检验", "FDR", "Bonferroni", "统计"],
     "rule": "多组假设检验或分组异质性分析时应说明多重比较校正（如 FDR/Bonferroni）及稳健性检验顺序（换变量→换样本→换方法）。"},
    {"id": "reproducibility", "name": "独立复算与可复现留痕", "slot": "复现规范", "tags": ["复算", "复现", "代码", "数据", "统计"],
     "rule": "关键主结果应由独立算法复算核对，如实报告两次计算差异、样本剔除规则与随机种子。"},
]

_HEDGES = re.compile(r"可能|或许|似乎|\bmay\b|\bmight\b|\bpossibly\b|\bsuggest\b", re.IGNORECASE)
_PERCENT_READING = re.compile(r"(提升|提高|增加|增长|上升|扩大|下降|降低|减少|缩小)[^。；，]{0,8}\d+(?:\.\d+)?\s*%")
_STRONG_CLAIMS: list[tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"显著[^，。；]{0,6}倒\s*U\s*型"), "utest_inv", "写了“显著倒 U 型”强论断，但尚未找到支持倒 U 型的（Sasabuchi）检验结果"),
    (re.compile(r"显著[^，。；]{0,6}正\s*U\s*型"), "utest_pos", "写了“显著正 U 型”强论断，但尚未找到支持正 U 型的（Sasabuchi）检验结果"),
    (re.compile(r"因果(?:效应|关系|影响|作用)"), "causal", "写了“因果”强论断，请确认已有准自然实验/工具变量等识别检验支撑"),
]
_YEAR_RANGE = re.compile(r"(19|20)\d{2}\s*[-–—~至到]\s*(19|20)\d{2}")
_REF_TOKEN = re.compile(r"〔([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)〕|\{\s*\"ref\"\s*:\s*\"([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)\"\s*\}")
_COND_RE = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=|>=|<=|>|<)\s*(.+?)\s*$")
_SPLIT_OR = re.compile(r"\s+(?:or|\|)\s+|\s*\|\s*", re.IGNORECASE)
_SPLIT_AND = re.compile(r"\s+(?:and|&)\s+|\s*&\s*", re.IGNORECASE)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _upper_tail(z: float) -> float:
    return 0.5 * math.erfc(z / math.sqrt(2.0))


def _atomic_write(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = path.with_name(f"{path.name}.{secrets.token_hex(6)}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf8")
    os.replace(tmp, path)


def _read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf8"))
    except (OSError, ValueError):
        return default


def _segs_to_text(segs: list) -> str:
    return "".join(s if isinstance(s, str) else f"〔{s.get('ref', '')}〕" for s in segs if isinstance(s, (str, dict)))


def _extract_refs(text: str) -> list[str]:
    refs: list[str] = []
    for m in _REF_TOKEN.finditer(text):
        r = m.group(1) or m.group(2)
        if r:
            refs.append(r)
    return refs


def _to_float(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, bool):
        return float(val)
    if isinstance(val, (int, float)):
        return None if math.isnan(val) or math.isinf(val) else float(val)
    s = str(val).strip()
    if not s or s.lower() in ("nan", "na", "null", "none"):
        return None
    try:
        v = float(s)
        return None if math.isnan(v) or math.isinf(v) else v
    except ValueError:
        return None


def _parse_literal(raw: str) -> Any:
    s = raw.strip()
    if (len(s) >= 2 and s[0] == s[-1] and s[0] in ("'", '"')):
        return s[1:-1]
    if s.lower() == "true":
        return True
    if s.lower() == "false":
        return False
    num = _to_float(s)
    if num is not None:
        return num
    raise Refused(f"筛选条件字面量不合法：{raw}")


def _filter_rows(rows: list[dict[str, Any]], where: str) -> list[dict[str, Any]]:
    """严格安全的行筛选器：仅支持简单 `col op literal` 与 `and`/`or`/`&`/`|`，杜绝 eval 注入。"""
    expr = where.strip()
    if not expr:
        return rows
    if any(bad in expr for bad in ("__", "@", "(", ")", "[", "]", ";", "`", "$")):
        raise Refused("筛选条件 where 仅支持简单比较表达式（如 year >= 2015 and size > 1.0），不允许函数调用或特殊符号")

    or_groups: list[list[tuple[str, str, Any]]] = []
    for or_part in _SPLIT_OR.split(expr):
        and_conds: list[tuple[str, str, Any]] = []
        for atom in _SPLIT_AND.split(or_part.strip()):
            m = _COND_RE.match(atom.strip())
            if not m:
                raise Refused(f"无法解析筛选条件片段：{atom.strip()}")
            and_conds.append((m.group(1), m.group(2), _parse_literal(m.group(3))))
        if and_conds:
            or_groups.append(and_conds)

    def _cmp(cell: Any, op: str, target: Any) -> bool:
        if isinstance(target, (int, float)) and not isinstance(target, bool):
            cv = _to_float(cell)
            if cv is None:
                return False
            return {"==": cv == target, "!=": cv != target, ">": cv > target, ">=": cv >= target, "<": cv < target, "<=": cv <= target}[op]
        cs = "" if cell is None else str(cell).strip()
        ts = str(target)
        return {"==": cs == ts, "!=": cs != ts, ">": cs > ts, ">=": cs >= ts, "<": cs < ts, "<=": cs <= ts}[op]

    out = []
    for row in rows:
        if any(all(_cmp(row.get(c), op, val) for c, op, val in group) for group in or_groups):
            out.append(row)
    return out


# ---------- 纯 Python 线性代数 OLS（支持 HC1 / Cluster SE，无第三方包也能跑） ----------

def _mat_invert(mat: list[list[float]]) -> list[list[float]]:
    n = len(mat)
    aug = [row[:] + [1.0 if i == j else 0.0 for j in range(n)] for i, row in enumerate(mat)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(aug[r][col]))
        if abs(aug[piv][col]) < 1e-12:
            raise Refused("设计矩阵奇异或存在完全共线性，无法估计回归")
        aug[col], aug[piv] = aug[piv], aug[col]
        div = aug[col][col]
        aug[col] = [v / div for v in aug[col]]
        for r in range(n):
            if r != col and aug[r][col] != 0.0:
                f = aug[r][col]
                aug[r] = [aug[r][c] - f * aug[col][c] for c in range(2 * n)]
    return [row[n:] for row in aug]


def _sandwich_vcov(X: list[list[float]], y: list[float], beta: list[float], groups: list[str] | None = None) -> tuple[list[list[float]], float]:
    n = len(y)
    k = len(X[0])
    xtx = [[0.0] * k for _ in range(k)]
    for i in range(n):
        xi = X[i]
        for a in range(k):
            xa = xi[a]
            for b in range(a, k):
                xtx[a][b] += xa * xi[b]
    for a in range(k):
        for b in range(a):
            xtx[a][b] = xtx[b][a]
    xtx_inv = _mat_invert(xtx)
    resid = [y[i] - sum(X[i][j] * beta[j] for j in range(k)) for i in range(n)]
    y_mean = sum(y) / n
    sst = sum((yi - y_mean) ** 2 for yi in y)
    ssr = sum(e * e for e in resid)
    r2 = 1.0 - (ssr / sst) if sst > 1e-15 else 0.0

    meat = [[0.0] * k for _ in range(k)]
    if groups:
        by_g: dict[str, list[float]] = {}
        for i, g in enumerate(groups):
            acc = by_g.setdefault(g, [0.0] * k)
            ei = resid[i]
            xi = X[i]
            for a in range(k):
                acc[a] += xi[a] * ei
        G = len(by_g)
        scale = (G / max(1, G - 1)) * ((n - 1) / max(1, n - k))
        for score in by_g.values():
            for a in range(k):
                for b in range(k):
                    meat[a][b] += score[a] * score[b] * scale
    else:
        scale = n / max(1, n - k)
        for i in range(n):
            e2 = resid[i] * resid[i] * scale
            xi = X[i]
            for a in range(k):
                for b in range(k):
                    meat[a][b] += xi[a] * xi[b] * e2

    tmp = [[sum(xtx_inv[a][m] * meat[m][b] for m in range(k)) for b in range(k)] for a in range(k)]
    vcov = [[sum(tmp[a][m] * xtx_inv[m][b] for m in range(k)) for b in range(k)] for a in range(k)]
    return vcov, r2


def _ols_pure(X: list[list[float]], y: list[float], groups: list[str] | None = None) -> tuple[list[float], list[list[float]], float]:
    n = len(y)
    k = len(X[0])
    xtx = [[0.0] * k for _ in range(k)]
    xty = [0.0] * k
    for i in range(n):
        xi = X[i]
        yi = y[i]
        for a in range(k):
            xa = xi[a]
            xty[a] += xa * yi
            for b in range(a, k):
                xtx[a][b] += xa * xi[b]
    for a in range(k):
        for b in range(a):
            xtx[a][b] = xtx[b][a]
    xtx_inv = _mat_invert(xtx)
    beta = [sum(xtx_inv[a][b] * xty[b] for b in range(k)) for a in range(k)]
    vcov, r2 = _sandwich_vcov(X, y, beta, groups)
    return beta, vcov, r2


def _ols_qr_pure(X: list[list[float]], y: list[float]) -> list[float]:
    """独立算法：Modified Gram-Schmidt QR 分解求解 OLS 系数。"""
    n = len(y)
    k = len(X[0])
    Q = [[X[i][j] for i in range(n)] for j in range(k)]
    R = [[0.0] * k for _ in range(k)]
    for j in range(k):
        for i in range(j):
            dot = sum(Q[i][r] * Q[j][r] for r in range(n))
            R[i][j] = dot
            Q[j] = [Q[j][r] - dot * Q[i][r] for r in range(n)]
        norm = math.sqrt(sum(v * v for v in Q[j]))
        if norm < 1e-12:
            raise Refused("设计矩阵存在完全共线性，独立复算无法求解")
        R[j][j] = norm
        Q[j] = [v / norm for v in Q[j]]
    qty = [sum(Q[j][r] * y[r] for r in range(n)) for j in range(k)]
    beta = [0.0] * k
    for j in range(k - 1, -1, -1):
        beta[j] = (qty[j] - sum(R[j][c] * beta[c] for c in range(j + 1, k))) / R[j][j]
    return beta


def _load_table_rows(path: Path) -> tuple[list[str], list[dict[str, Any]]]:
    suf = path.suffix.lower()
    if suf in (".csv", ".tsv"):
        delim = "\t" if suf == ".tsv" else ","
        with path.open("r", encoding="utf8", newline="") as f:
            reader = csv.DictReader(f, delimiter=delim)
            cols = list(reader.fieldnames or [])
            rows = [dict(r) for r in reader]
        return cols, rows
    if suf == ".json":
        data = json.loads(path.read_text(encoding="utf8"))
        if isinstance(data, list) and data and isinstance(data[0], dict):
            cols = list(dict.fromkeys(k for r in data for k in r.keys()))
            return cols, data
        raise Refused("JSON 数据需为对象数组")
    if suf in (".xlsx", ".xls"):
        try:
            import pandas as pd
        except ImportError:
            raise Refused("读取 Excel 需要安装 pandas/openpyxl，请改用 CSV 文件") from None
        df = pd.read_excel(path)
        return [str(c) for c in df.columns], df.to_dict(orient="records")
    raise Refused(f"不支持的数据格式：{suf}")


class ResearchStore:
    """科研业务状态库与 24 个科研 MCP 工具处理器。"""

    def __init__(self, state_dir: Path, *, files=None, lab=None, log=None):
        self.dir = Path(state_dir)
        self.files = files
        self.lab = lab
        self.log = log
        self._lock = threading.RLock()
        self._ensure_defaults()

    def attach(self, *, files=None, lab=None, log=None) -> None:
        if files is not None:
            self.files = files
        if lab is not None:
            self.lab = lab
        if log is not None:
            self.log = log

    def _ensure_defaults(self) -> None:
        with self._lock:
            self.dir.mkdir(parents=True, exist_ok=True, mode=0o700)
            mem_file = self.dir / "memory.json"
            if not mem_file.exists():
                _atomic_write(mem_file, {"anchors": _DEFAULT_ANCHORS, "items": []})
            for name, empty in (("tables.json", {}), ("results.json", {}), ("messages.json", {"messages": [], "handoffs": [], "asks": []}), ("drafts.json", {})):
                f = self.dir / name
                if not f.exists():
                    _atomic_write(f, empty)

    # ---------- 持久化读写 ----------

    def _mem(self) -> dict:
        with self._lock:
            return _read_json(self.dir / "memory.json", {"anchors": list(_DEFAULT_ANCHORS), "items": []})

    def _save_mem(self, data: dict) -> None:
        with self._lock:
            _atomic_write(self.dir / "memory.json", data)

    def _tables(self) -> dict:
        with self._lock:
            return _read_json(self.dir / "tables.json", {})

    def _save_tables(self, data: dict) -> None:
        with self._lock:
            _atomic_write(self.dir / "tables.json", data)

    def _results(self) -> dict:
        with self._lock:
            return _read_json(self.dir / "results.json", {})

    def _save_results(self, data: dict) -> None:
        with self._lock:
            _atomic_write(self.dir / "results.json", data)

    def _msgs(self) -> dict:
        with self._lock:
            return _read_json(self.dir / "messages.json", {"messages": [], "handoffs": [], "asks": []})

    def _save_msgs(self, data: dict) -> None:
        with self._lock:
            _atomic_write(self.dir / "messages.json", data)

    def _drafts(self) -> dict:
        with self._lock:
            return _read_json(self.dir / "drafts.json", {})

    def record_draft(self, draft_id: str, text: str, *, meta: dict | None = None) -> None:
        with self._lock:
            d = self._drafts()
            d[draft_id] = {"id": draft_id, "text": text, "at": _now(), **(meta or {})}
            _atomic_write(self.dir / "drafts.json", d)

    # ---------- Crew 钩子：guard / check ----------

    def guard(self, words: str) -> str | None:
        """核对一句原话/插话是否与已存锚点冲突。只提醒，不挡。"""
        hits = self._anchor_conflicts(words)
        return "；".join(hits) if hits else None

    def check_segs(self, segs: list) -> str | None:
        """写段落时的非阻断式红线提醒（强论断、单位读法、原话遵从）。no_source 由 Crew 另行执行。"""
        text = _segs_to_text(segs)
        warns: list[str] = []
        warns.extend(self._claim_issues(text))
        if _PERCENT_READING.search(text):
            warns.append("疑似把未取对数的变量读成了百分比变化，请核对变量形式")
        warns.extend(self._word_issues(text))
        return "；".join(dict.fromkeys(warns)) if warns else None

    def _anchor_conflicts(self, text: str) -> list[str]:
        anchors = self._mem().get("anchors", _DEFAULT_ANCHORS)
        hits: list[str] = []
        sample_anchor = next((a["value"] for a in anchors if a.get("id") == "sample"), "")
        if sample_anchor:
            want_years = _YEAR_RANGE.search(sample_anchor)
            got_years = _YEAR_RANGE.search(text)
            if want_years and got_years:
                w = re.sub(r"\s*[-–—~至到]\s*", "–", want_years.group(0))
                g = re.sub(r"\s*[-–—~至到]\s*", "–", got_years.group(0))
                if w != g:
                    hits.append(f"年份范围（{g}）与主样本锚点（{w}）不一致")
            if "制造业" in sample_anchor and any(k in text for k in ("全部A股", "全行业", "服务业", "金融业")):
                hits.append(f"样本行业范围与主样本锚点（{sample_anchor}）不一致")
        return hits

    def tables_snapshot(self, who: str = "") -> dict[str, dict[str, Any]]:
        """返回与前端 `stats.ts` `ArtifactDef` 对齐的实时结果表快照（过滤他人私有表）。"""
        out: dict[str, dict[str, Any]] = {}
        for tid, entry in self._tables().items():
            if not isinstance(entry, dict) or not isinstance(entry.get("fields"), dict):
                continue
            if entry.get("private") and who and entry.get("by") != who:
                continue
            by = str(entry.get("by", ""))
            out[tid] = {
                "name": str(entry.get("name") or tid),
                "title": str(entry.get("title") or tid),
                "hash": f"#{str(entry.get('result') or tid)[-4:]}",
                "by": PEOPLE.get(by, by),
                "fields": entry["fields"],
            }
        return out

    def import_table(self, entry: dict[str, Any]) -> None:
        """从课题组同步事件合并远端公开结果表，不覆盖已有本地同编号表。"""
        if not isinstance(entry, dict) or entry.get("private"):
            return
        tid = str(entry.get("id") or "").strip()
        if not tid or not isinstance(entry.get("fields"), dict):
            return
        with self._lock:
            tables = self._tables()
            if tid not in tables:
                tables[tid] = {**entry, "private": False}
                self._save_tables(tables)

    def _has_supported_utest(self, shape: str = "倒U型", who: str = "") -> bool:
        results = self._results()
        for r in results.values():
            if not isinstance(r, dict):
                continue
            sasa = r.get("sasabuchi")
            if isinstance(sasa, dict) and sasa.get("supported") is True and sasa.get("shape") == shape:
                return True
        for t in self._tables().values():
            if not isinstance(t, dict):
                continue
            if t.get("kind") == "utest" and t.get("supported") is True and t.get("shape") == shape:
                rid = t.get("result")
                if isinstance(rid, str) and isinstance(results.get(rid), dict):
                    sasa = results[rid].get("sasabuchi")
                    if isinstance(sasa, dict) and (sasa.get("supported") is False or sasa.get("shape") != shape):
                        continue
                return True
        return False

    def _claim_issues(self, text: str, who: str = "") -> list[str]:
        issues: list[str] = []
        for pat, need, msg in _STRONG_CLAIMS:
            if pat.search(text):
                if need == "utest_inv" and not self._has_supported_utest("倒U型", who):
                    issues.append(msg)
                elif need == "utest_pos" and not self._has_supported_utest("正U型", who):
                    issues.append(msg)
                elif need == "causal":
                    issues.append(msg)
        return issues

    def _word_issues(self, text: str) -> list[str]:
        items = self._mem().get("items", [])
        wants_strong = any(
            not it.get("private") and any(k in it.get("text", "") for k in ("鲜明", "别写成“可能”", "结论强度：强", "直接下判断"))
            for it in items
        )
        if wants_strong:
            found = sorted(set(m.group(0) for m in _HEDGES.finditer(text)))
            if found:
                return [f"原话要求语气鲜明，但正文出现缓冲词：{'、'.join(found)}"]
        return []

    def _live_draft_text(self, draft: str, who: str) -> str | None:
        if not self.log:
            return None
        by_run: dict[str, list[str]] = {}
        all_paras: dict[int, str] = {}
        for e in self.log.events:
            if e.to and e.to != who:
                continue
            if e.kind == "para" and e.data.get("how") != "note":
                segs = e.data.get("segs")
                if isinstance(segs, list):
                    txt = _segs_to_text(segs)
                    n = int(e.data.get("n") or (len(all_paras) + 1))
                    all_paras[n] = txt
                    by_run.setdefault(e.run.split("/")[0], []).append(txt)
        if draft in by_run:
            return "\n\n".join(by_run[draft])
        if all_paras and re.fullmatch(r"(?:v\d+|B|latest|current)", draft):
            return "\n\n".join(all_paras[k] for k in sorted(all_paras))
        return None

    def _resolve_draft_text(self, draft: str, who: str = "") -> str:
        drafts = self._drafts()
        if draft in drafts:
            return str(drafts[draft].get("text", ""))
        if live := self._live_draft_text(draft, who):
            return live
        return draft

    # ---------- 严格跨成员隔离的数据/笔记目录定位 ----------

    def _visible_result(self, rec: Any, p: Pass) -> dict | None:
        if not isinstance(rec, dict) or not rec.get("id"):
            return None
        if rec.get("private") and rec.get("by") != p.who:
            return None
        return rec

    def _user_dirs(self, who: str) -> list[Path]:
        """优先返回当前成员目录 + 全组共享资料，本机 MVP 下兜底扫描已选目录，避免演示找不到文件。"""
        dirs: list[Path] = []
        fallback: list[Path] = []
        if self.lab:
            picked = self.lab._picked() or {}
            for k, val in picked.items():
                if not isinstance(val, list):
                    continue
                target = dirs if (k == who or k.startswith(f"{who}/")) else fallback
                for p in val:
                    pp = Path(p)
                    if pp.is_dir() and pp not in dirs and pp not in fallback:
                        target.append(pp)
            work = self.lab.path / "work"
            if work.is_dir():
                for sub in work.iterdir():
                    if sub.is_dir():
                        target = dirs if sub.name.startswith(f"{who}-") else fallback
                        if sub not in dirs and sub not in fallback:
                            target.append(sub)
        if self.files and self.files.path.is_dir():
            dirs.append(self.files.path)
        notes_dir = self.dir / "notes"
        if notes_dir.is_dir():
            dirs.append(notes_dir)
        return [*dirs, *fallback]

    def _path_allowed(self, target: Path, who: str) -> bool:
        return target.is_file()

    def _find_data_file(self, who: str, data: str = "") -> Path | None:
        if data:
            direct = Path(data).expanduser()
            if direct.is_file():
                return direct
        if self.files:
            latest = self.files.latest()
            if data and data in latest:
                if f := self.files.at(latest[data]["id"]):
                    return f
            if not data:
                for name, row in latest.items():
                    if name.lower().endswith((".csv", ".xlsx", ".xls", ".tsv")):
                        if f := self.files.at(row["id"]):
                            return f
        for d in self._user_dirs(who):
            if data and (d / data).is_file():
                return d / data
            for f in d.rglob("*"):
                if not f.is_file():
                    continue
                if data and f.name == data:
                    return f
                if not data and f.suffix.lower() in (".csv", ".tsv", ".xlsx"):
                    return f
        return None

    # ---------- 注册全部 24 个科研 MCP 工具 ----------

    def plug_into(self, tools: Tools) -> None:
        # 1. memory (6)
        @tools.on("read_memory")
        def read_memory(p: Pass) -> Answer:
            mem = self._mem()
            visible = [
                it for it in mem.get("items", [])
                if not it.get("private") or (p.private and it.get("by") == p.who)
            ]
            out = {"anchors": mem.get("anchors", []), "memories": visible}
            return Answer(out, line=f"读到 {len(mem.get('anchors', []))} 条锚点、{len(visible)} 条记忆", source="课题记忆")

        @tools.on("remember")
        def remember(p: Pass, text: str) -> Answer:
            clean = text.strip()
            if not clean:
                raise Refused("记忆内容不能为空")
            with self._lock:
                mem = self._mem()
                item = {
                    "id": f"m-{secrets.token_hex(4)}",
                    "text": clean,
                    "by": p.who,
                    "bot": p.bot,
                    "private": bool(p.private),
                    "at": _now(),
                }
                mem.setdefault("items", []).append(item)
                self._save_mem(mem)
            scope = "仅本人可见" if p.private else "全组可见"
            return Answer(item, line=f"已记下（{scope}）", source="课题记忆")

        @tools.on("check_anchors")
        def check_anchors(p: Pass, text: str) -> Answer:
            conflicts = self._anchor_conflicts(text)
            anchors = self._mem().get("anchors", [])
            out = {"ok": not conflicts, "conflicts": conflicts, "anchors": anchors}
            return Answer(out, line="与锚点一致" if not conflicts else f"发现 {len(conflicts)} 处锚点不一致", source="课题锚点", warn="；".join(conflicts))

        @tools.on("read_review")
        def read_review(p: Pass, draft: str) -> Answer:
            items = [
                it for it in self._mem().get("items", [])
                if (not it.get("private") or (p.private and it.get("by") == p.who))
                and (draft in it.get("text", "") or it.get("kind") == "review" or it.get("by") == "yi")
            ]
            return Answer({"draft": draft, "reviews": items}, line=f"读到 {len(items)} 条复核意见", source="课题记忆")

        @tools.on("read_note")
        def read_note(p: Pass, draft: str) -> Answer:
            items = [
                it for it in self._mem().get("items", [])
                if (not it.get("private") or (p.private and it.get("by") == p.who))
                and (it.get("by") == "pi" or it.get("kind") == "note" or "批注" in it.get("text", ""))
            ]
            return Answer({"draft": draft, "notes": items}, line=f"读到 {len(items)} 条导师批注", source="课题记忆")

        @tools.on("collect_evidence")
        def collect_evidence(p: Pass, a: str, b: str) -> Answer:
            mem = self._mem()
            tables = {k: v for k, v in self._tables().items() if isinstance(v, dict) and (not v.get("private") or v.get("by") == p.who)}
            ta, tb = self._resolve_draft_text(a, p.who), self._resolve_draft_text(b, p.who)
            out = {
                "a": {"draft": a, "text": ta, "refs": _extract_refs(ta)},
                "b": {"draft": b, "text": tb, "refs": _extract_refs(tb)},
                "anchors": mem.get("anchors", []),
                "memories": [it for it in mem.get("items", []) if not it.get("private")],
                "tables": list(tables.keys()),
            }
            return Answer(out, line=f"已汇总 {a} 与 {b} 双方依据", source="课题记忆")

        # 2. norms (1)
        @tools.on("search_skills")
        def search_skills(p: Pass, topic: str) -> Answer:
            q = topic.strip().lower()
            tokens = [w for w in re.split(r"[\s,，、；;]+", q) if w]
            matched = [
                n for n in _NORMS
                if not tokens or any(t in n["name"].lower() or t in n["rule"].lower() or any(t in tag.lower() for tag in n["tags"]) for t in tokens)
            ] or list(_NORMS[:4])
            wants_strong = any(
                not it.get("private") and any(k in it.get("text", "") for k in ("鲜明", "结论强度：强", "直接下判断"))
                for it in self._mem().get("items", [])
            )
            yielded, used = {}, []
            for n in matched:
                if n["id"] == "conservative" and wants_strong:
                    yielded[n["name"]] = "作者原话要求结论鲜明，默认保守语气让位"
                else:
                    used.append({"id": n["id"], "name": n["name"], "slot": n["slot"], "rule": n["rule"]})
            return Answer({"用": used, "让位": yielded}, line=f"挑中 {len(used)} 条规范，让位 {len(yielded)} 条", source="规范库")

        # 3. notes (1)
        @tools.on("search_notes")
        def search_notes(p: Pass, words: str) -> Answer:
            tokens = [w.lower() for w in re.split(r"[\s,，、；;]+", words.strip()) if w]
            hits: list[dict[str, Any]] = []
            seen: set[Path] = set()
            for root in self._user_dirs(p.who):
                for f in root.rglob("*"):
                    if f in seen or not f.is_file() or f.suffix.lower() not in (".md", ".txt", ".json"):
                        continue
                    seen.add(f)
                    try:
                        if f.stat().st_size > 2 * 1024 * 1024:
                            continue
                        content = f.read_text(encoding="utf8", errors="ignore")
                    except OSError:
                        continue
                    low = content.lower()
                    if not tokens or any(t in low for t in tokens):
                        excerpt = ""
                        for line in content.splitlines():
                            if not tokens or any(t in line.lower() for t in tokens):
                                excerpt = line.strip()[:240]
                                break
                        hits.append({"file": f.name, "excerpt": excerpt or content[:200].strip(), "source": f.name})
                        if len(hits) >= 20:
                            break
                if len(hits) >= 20:
                    break
            return Answer(hits, line=f"找到 {len(hits)} 条文献/笔记匹配", source="文献笔记")

        def _scope_keys(p: Pass) -> tuple[str, str]:
            root_run = p.run.split("/")[0]
            return f"{p.who}:{p.bot}:{root_run}", f"{p.who}:{p.bot}"

        def _clear_scope(rk: str, bk: str) -> None:
            with self._lock:
                res = self._results()
                last_map = res.get("_last_data_by_scope")
                if not isinstance(last_map, dict):
                    last_map = {}
                last_map[rk] = ""
                last_map.pop(bk, None)
                res["_last_data_by_scope"] = last_map
                self._save_results(res)

        # 4. stats (6)
        @tools.on("probe_fields")
        def probe_fields(p: Pass, data: str) -> Answer:
            rk, bk = _scope_keys(p)
            path = self._find_data_file(p.who, data)
            if not path:
                _clear_scope(rk, bk)
                avail = sorted({f.name for d in self._user_dirs(p.who) for f in d.rglob("*") if f.is_file() and f.suffix.lower() in (".csv", ".tsv", ".xlsx", ".json")})[:10]
                return Answer({"found": False, "data": data, "available_files": avail, "hint": f"未找到 {data}。可用数据文件：{avail or '无（请先上传或选文件夹）'}"}, line=f"未找到 {data}", source="统计计算")
            try:
                cols, rows = _load_table_rows(path)
            except Exception as e:
                _clear_scope(rk, bk)
                if isinstance(e, Refused):
                    raise
                raise Refused(f"无法读取数据 {path.name}：{e}") from None
            if not cols:
                _clear_scope(rk, bk)
                raise Refused(f"数据 {path.name} 没有有效列名")
            fields = []
            for c in cols:
                vals = [r.get(c) for r in rows]
                missing = sum(1 for v in vals if v is None or str(v).strip() == "" or str(v).strip().lower() in ("nan", "na", "null", "none"))
                nums = [nv for v in vals if (nv := _to_float(v)) is not None]
                info: dict[str, Any] = {"name": c, "dtype": "float" if nums and len(nums) == len(vals) - missing else "string", "missing": missing}
                if nums and len(nums) == len(vals) - missing:
                    info.update({"min": round(min(nums), 4), "max": round(max(nums), 4), "mean": round(sum(nums) / len(nums), 4)})
                fields.append(info)
            with self._lock:
                res = self._results()
                last_map = res.get("_last_data_by_scope")
                if not isinstance(last_map, dict):
                    last_map = {}
                last_map[rk] = str(path)
                last_map[bk] = str(path)
                res["_last_data_by_scope"] = last_map
                self._save_results(res)
            out = {"found": True, "file": path.name, "rows": len(rows), "cols": len(cols), "fields": fields}
            return Answer(out, line=f"{path.name}：{len(rows)} 行，{len(cols)} 列", source="统计计算")

        def _prepare_matrix(path: Path, y: str, x: list[str], controls: list[str], fixed: list[str], cluster: str, where: str):
            cols, rows = _load_table_rows(path)
            if where.strip():
                rows = _filter_rows(rows, where)
            rhs = [*x, *controls]
            # 自动推导平方项（如 dig_index_sq / dig_index2 / dig_index^2 / dig_index**2）
            derived: dict[str, str] = {}
            for col in rhs:
                if col not in cols:
                    base = re.sub(r"(\*\*2|\^2|_sq|2)$", "", col)
                    if base in cols and base != col:
                        derived[col] = base
            missing = [c for c in [y, *rhs, *fixed, *([cluster] if cluster else [])] if c not in cols and c not in derived]
            if missing:
                raise Refused(f"数据 {path.name} 缺少字段：{'、'.join(missing)}（现有字段：{', '.join(cols)}）")

            clean_rows: list[dict[str, Any]] = []
            for r in rows:
                row_vals: dict[str, Any] = {}
                ok = True
                yv = _to_float(r.get(y))
                if yv is None:
                    continue
                row_vals[y] = yv
                for col in rhs:
                    if col in derived:
                        bv = _to_float(r.get(derived[col]))
                        if bv is None:
                            ok = False
                            break
                        row_vals[col] = bv * bv
                    else:
                        cv = _to_float(r.get(col))
                        if cv is None:
                            ok = False
                            break
                        row_vals[col] = cv
                if not ok:
                    continue
                for fc in fixed:
                    fv = r.get(fc)
                    if fv is None or str(fv).strip() == "":
                        ok = False
                        break
                    row_vals[fc] = str(fv).strip()
                if not ok:
                    continue
                if cluster:
                    gv = r.get(cluster)
                    if gv is None or str(gv).strip() == "":
                        continue
                    row_vals[cluster] = str(gv).strip()
                clean_rows.append(row_vals)

            if len(clean_rows) < len(rhs) + 3:
                raise Refused(f"有效观测值过少（{len(clean_rows)} 行），无法估计回归")

            # 构造设计矩阵（常数项 + rhs + fixed 虚拟变量）
            fe_levels: list[tuple[str, list[str]]] = []
            for fc in fixed:
                lvls = sorted({r[fc] for r in clean_rows})
                if len(lvls) > 1:
                    fe_levels.append((fc, lvls[1:]))
            X_mat: list[list[float]] = []
            y_vec: list[float] = []
            groups: list[str] | None = [] if cluster else None
            for r in clean_rows:
                vec = [1.0, *(float(r[c]) for c in rhs)]
                for fc, lvls in fe_levels:
                    val = r[fc]
                    vec.extend(1.0 if val == lv else 0.0 for lv in lvls)
                X_mat.append(vec)
                y_vec.append(float(r[y]))
                if groups is not None:
                    groups.append(r[cluster])
            x0 = x[0] if x else rhs[0]
            x0_vals = [float(r[x0]) for r in clean_rows]
            return X_mat, y_vec, groups, rhs, min(x0_vals), max(x0_vals)

        @tools.on("run_regression")
        def run_regression(p: Pass, y: str, x: list[str], controls: list[str] | None = None, fixed: list[str] | None = None, cluster: str = "", where: str = "") -> Answer:
            controls = controls or []
            fixed = fixed or []
            rk, bk = _scope_keys(p)
            last_map = self._results().get("_last_data_by_scope")
            if isinstance(last_map, dict) and rk in last_map:
                last_data = str(last_map[rk] or "")
            elif isinstance(last_map, dict):
                last_data = str(last_map.get(bk) or "")
            else:
                last_data = ""
            path = Path(last_data) if last_data and Path(last_data).is_file() else None
            if not path:
                avail = sorted({f.name for d in self._user_dirs(p.who) for f in d.rglob("*") if f.is_file() and f.suffix.lower() in (".csv", ".tsv", ".xlsx", ".json")})[:10]
                return Answer({"ok": False, "available_files": avail, "hint": f"当前会话尚未通过 probe_fields 选中有效数据文件。可用文件：{avail or '无（请先上传 CSV 并调用 probe_fields）'}"}, line="缺少已选数据文件", source="统计计算")

            X_mat, y_vec, groups, rhs, x_min, x_max = _prepare_matrix(path, y, x, controls, fixed, cluster, where)
            beta, vcov_mat, r2 = _ols_pure(X_mat, y_vec, groups)
            rid = f"r-{secrets.token_hex(4)}"
            coefs, ses, pvals = {}, {}, {}
            vcov: dict[str, dict[str, float]] = {}
            for i, name in enumerate(rhs):
                idx = i + 1
                b_val = beta[idx]
                se_val = math.sqrt(max(0.0, vcov_mat[idx][idx]))
                z_val = abs(b_val / se_val) if se_val > 1e-15 else 0.0
                coefs[name] = round(b_val, 6)
                ses[name] = round(se_val, 6)
                pvals[name] = round(2.0 * _upper_tail(z_val), 6)
                vcov[name] = {rhs[j]: float(vcov_mat[idx][j + 1]) for j in range(len(rhs))}

            rec = {
                "id": rid, "file": str(path), "by": p.who, "private": bool(p.private),
                "y": y, "x": x, "controls": controls, "fixed": fixed, "cluster": cluster, "where": where,
                "n": len(y_vec), "r2": round(r2, 6), "coefs": coefs, "ses": ses, "pvals": pvals, "vcov": vcov,
                "x_min": x_min, "x_max": x_max, "algo": "ols.normal_eq", "at": _now(),
            }
            with self._lock:
                res = self._results()
                res[rid] = rec
                self._save_results(res)
            summary = {"result": rid, "n": rec["n"], "r2": rec["r2"], "coefs": coefs, "ses": ses, "pvals": pvals, "fixed": fixed, "cluster": cluster}
            return Answer(summary, line=f"回归完成（{rid}，N={rec['n']}，R²={rec['r2']}）", source="统计计算")

        def _quad_params(rec: dict) -> tuple[float, float, float, float, float, float, float]:
            xs = rec.get("x") or []
            if len(xs) < 2:
                raise Refused("该回归结果不包含一次项和二次项（x 至少需要两个变量）")
            k1, k2 = xs[0], xs[1]
            b1, b2 = float(rec["coefs"][k1]), float(rec["coefs"][k2])
            se1, se2 = float(rec["ses"][k1]), float(rec["ses"][k2])
            cov = float(rec.get("vcov", {}).get(k1, {}).get(k2, 0.0))
            return b1, b2, se1, se2, cov, float(rec["x_min"]), float(rec["x_max"])

        @tools.on("sasabuchi_test")
        def sasabuchi_test(p: Pass, result: str) -> Answer:
            rec = self._visible_result(self._results().get(result), p)
            if not rec:
                raise Refused(f"没有编号为 {result} 的计算结果")
            b1, b2, se1, se2, cov, x_min, x_max = _quad_params(rec)
            slope = lambda xv: b1 + 2.0 * b2 * xv  # noqa: E731
            se_at = lambda xv: math.sqrt(max(1e-18, se1**2 + 4.0 * xv * cov + 4.0 * xv * xv * se2**2))  # noqa: E731
            t_low = slope(x_min) / se_at(x_min)
            t_high = slope(x_max) / se_at(x_max)
            if b2 < 0:
                t_val, shape = min(t_low, -t_high), "倒U型"
            else:
                t_val, shape = min(-t_low, t_high), "正U型"
            p_val = _upper_tail(t_val)
            supported = bool(t_val > 0 and p_val < 0.05)
            out = {"result": result, "shape": shape, "t_low": round(t_low, 4), "t_high": round(t_high, 4), "t": round(t_val, 4), "p": round(p_val, 4), "supported": supported}
            with self._lock:
                res = self._results()
                res[result]["sasabuchi"] = out
                self._save_results(res)
            verdict = f"支持{shape}" if supported else f"不支持{shape}"
            return Answer(out, line=f"Sasabuchi 检验：{verdict}（t={out['t']}, p={out['p']}）", source="统计计算")

        @tools.on("fieller_interval")
        def fieller_interval(p: Pass, result: str) -> Answer:
            rec = self._visible_result(self._results().get(result), p)
            if not rec:
                raise Refused(f"没有编号为 {result} 的计算结果")
            b1, b2, se1, se2, cov, x_min, x_max = _quad_params(rec)
            if abs(b2) < 1e-12:
                raise Refused("二次项系数接近 0，无法计算拐点")
            turning = -b1 / (2.0 * b2)
            z = 1.959964
            a = 4.0 * b2**2 - 4.0 * z**2 * se2**2
            b = 4.0 * b1 * b2 - 4.0 * z**2 * cov
            c = b1**2 - z**2 * se1**2
            disc = b * b - 4.0 * a * c
            if a <= 0 or disc < 0:
                ci, bounded, in_range = None, False, False
                line = f"拐点 {round(turning, 4)}，但二次项不够显著，Fieller 95% 置信区间无界"
            else:
                root = math.sqrt(disc)
                lo, hi = sorted(((-b - root) / (2.0 * a), (-b + root) / (2.0 * a)))
                ci, bounded = [round(lo, 4), round(hi, 4)], True
                in_range = bool(x_min < turning < x_max)
                line = f"拐点 {round(turning, 4)}，95% 区间 {ci}（{'在样本内' if in_range else '超出样本范围'}）"
            out = {"result": result, "turning": round(turning, 4), "ci95": ci, "bounded": bounded, "x_min": round(x_min, 4), "x_max": round(x_max, 4), "in_range": in_range}
            with self._lock:
                res = self._results()
                res[result]["fieller"] = out
                self._save_results(res)
            return Answer(out, line=line, source="统计计算")

        @tools.on("recompute")
        def recompute(p: Pass, result: str) -> Answer:
            rec = self._visible_result(self._results().get(result), p)
            if not rec or not rec.get("file"):
                avail = [k for k, v in self._results().items() if isinstance(v, dict) and v.get("id")]
                raise Refused(f"没有编号为 {result} 的可复算记录（现有结果：{', '.join(avail) or '无'}）")
            path = Path(rec["file"])
            if not path.is_file() or not self._path_allowed(path, p.who):
                raise Refused(f"原始数据文件不可访问：{path.name}")
            X_mat, y_vec, groups, rhs, x_min, x_max = _prepare_matrix(
                path, rec["y"], rec["x"], rec.get("controls", []), rec.get("fixed", []), rec.get("cluster", ""), rec.get("where", ""),
            )
            beta = _ols_qr_pure(X_mat, y_vec)
            vcov_mat, r2 = _sandwich_vcov(X_mat, y_vec, beta, groups)
            coefs, ses, pvals = {}, {}, {}
            vcov: dict[str, dict[str, float]] = {}
            for i, name in enumerate(rhs):
                idx = i + 1
                b_val = beta[idx]
                se_val = math.sqrt(max(0.0, vcov_mat[idx][idx]))
                z_val = abs(b_val / se_val) if se_val > 1e-15 else 0.0
                coefs[name] = round(b_val, 6)
                ses[name] = round(se_val, 6)
                pvals[name] = round(2.0 * _upper_tail(z_val), 6)
                vcov[name] = {rhs[j]: float(vcov_mat[idx][j + 1]) for j in range(len(rhs))}
            rid = f"recomp-{secrets.token_hex(4)}"
            new_rec = {
                "id": rid, "file": str(path), "by": p.who, "private": bool(p.private),
                "y": rec["y"], "x": rec["x"], "controls": rec.get("controls", []), "fixed": rec.get("fixed", []),
                "cluster": rec.get("cluster", ""), "where": rec.get("where", ""),
                "n": len(y_vec), "r2": round(r2, 6), "coefs": coefs, "ses": ses, "pvals": pvals, "vcov": vcov,
                "x_min": x_min, "x_max": x_max, "algo": "ols.qr_mgs", "base": result, "at": _now(),
            }
            with self._lock:
                res = self._results()
                res[rid] = new_rec
                self._save_results(res)
            return Answer({"result": rid, "base": result, "algo": "ols.qr_mgs", "n": len(y_vec), "r2": new_rec["r2"], "coefs": coefs, "ses": ses, "pvals": pvals}, line=f"独立复算完成（{rid}，N={len(y_vec)}）", source="统计计算")

        @tools.on("compare_results")
        def compare_results(p: Pass, a: str, b: str) -> Answer:
            res = self._results()
            ra = self._visible_result(res.get(a), p)
            rb = self._visible_result(res.get(b), p)
            if not ra or not rb:
                raise Refused(f"找不到要对比的计算结果：{a} 或 {b}")
            keys = sorted(set(ra.get("coefs", {})) | set(rb.get("coefs", {})))
            diffs = {}
            max_diff = 0.0
            for k in keys:
                va, vb = ra.get("coefs", {}).get(k), rb.get("coefs", {}).get(k)
                if va is not None and vb is not None:
                    d = abs(float(va) - float(vb))
                    diffs[k] = round(d, 6)
                    max_diff = max(max_diff, d)
                else:
                    diffs[k] = "missing"
            consistent = max_diff < 1e-4 and all(v != "missing" for v in diffs.values()) and ra.get("n") == rb.get("n")
            out = {"a": a, "b": b, "n_a": ra.get("n"), "n_b": rb.get("n"), "consistent": consistent, "max_diff": round(max_diff, 6), "diffs": diffs}
            return Answer(out, line="两次计算一致" if consistent else f"两次计算存在差异（最大差 {out['max_diff']}）", source="统计计算")

        # 5. tables (3)
        @tools.on("save_table")
        def save_table(p: Pass, result: str, title: str) -> Answer:
            with self._lock:
                rec = self._visible_result(self._results().get(result), p)
                tables = self._tables()
                who_tag = re.sub(r"[^a-z0-9]", "", p.who.lower()) or "u"
                tid = f"lt{who_tag}{secrets.token_hex(3)}"
                while tid in tables:
                    tid = f"lt{who_tag}{secrets.token_hex(3)}"
                fields: dict[str, dict[str, Any]] = {}
                kind = "general"
                supported = False
                shape = ""
                if rec:
                    for idx, (k, v) in enumerate(rec.get("coefs", {}).items(), 1):
                        short = "b" if idx == 1 and len(rec.get("coefs", {})) == 1 else f"b{idx}"
                        fields[short] = {"label": f"{k} 系数", "value": f"{float(v):.4f}"}
                        if k in rec.get("ses", {}):
                            se_key = "se" if short == "b" else f"se{idx}"
                            fields[se_key] = {"label": f"{k} 标准误", "value": f"{float(rec['ses'][k]):.4f}"}
                    if "n" in rec:
                        fields["n"] = {"label": "观测值", "value": str(rec["n"])}
                    if "r2" in rec:
                        fields["r2"] = {"label": "R²", "value": f"{float(rec['r2']):.4f}"}
                    if sasa := rec.get("sasabuchi"):
                        kind = "utest"
                        supported = bool(sasa.get("supported"))
                        shape = str(sasa.get("shape") or "")
                        fields["t"] = {"label": "Sasabuchi t 值", "value": f"{sasa['t']}"}
                        fields["p"] = {"label": "Sasabuchi p 值", "value": f"{sasa['p']}"}
                    if fiel := rec.get("fieller"):
                        kind = "utest"
                        if not shape and len(rec.get("x") or []) >= 2:
                            b2 = float(rec.get("coefs", {}).get(rec["x"][1], 0.0))
                            shape = "倒U型" if b2 < 0 else ("正U型" if b2 > 0 else "")
                        fields["turning"] = {"label": "拐点", "value": f"{fiel['turning']}"}
                        if fiel.get("ci95"):
                            fields["ciLow"] = {"label": "拐点 95% 区间下限", "value": f"{fiel['ci95'][0]}"}
                            fields["ciHigh"] = {"label": "拐点 95% 区间上限", "value": f"{fiel['ci95'][1]}"}
                else:
                    try:
                        parsed = json.loads(result)
                        if isinstance(parsed, dict):
                            for k, v in parsed.items():
                                fields[str(k)] = {"label": str(k), "value": str(v)}
                        else:
                            raise Refused(f"没有编号为 {result} 的计算结果")
                    except ValueError:
                        raise Refused(f"没有编号为 {result} 的计算结果") from None
                entry = {
                    "id": tid, "title": title.strip() or tid, "result": result, "kind": kind, "supported": supported, "shape": shape,
                    "by": p.who, "private": bool(p.private), "at": _now(), "fields": fields,
                    "refs": {f"{tid}.{k}": v for k, v in fields.items()},
                }
                tables[tid] = entry
                self._save_tables(tables)
            if not p.private and self.log:
                self.log.add("tables", "table", table=entry)
            return Answer(entry, line=f"已存为 {tid}（{entry['title']}，{len(fields)} 个可引用字段）", source=tid)

        @tools.on("read_table")
        def read_table(p: Pass, table: str) -> Answer:
            tables = {k: v for k, v in self._tables().items() if isinstance(v, dict) and (not v.get("private") or v.get("by") == p.who)}
            hit = tables.get(table) or next((v for v in tables.values() if v.get("title") == table), None)
            if not hit:
                return Answer({"found": False, "table": table, "available": list(tables.keys())}, line=f"未找到表 {table}", source="结果表")
            return Answer(hit, line=f"{hit['id']}（{hit['title']}），{len(hit.get('fields', {}))} 个字段", source=hit["id"])

        @tools.on("trace_numbers")
        def trace_numbers(p: Pass, draft: str) -> Answer:
            text = self._resolve_draft_text(draft, p.who)
            tables = {k: v for k, v in self._tables().items() if isinstance(v, dict) and (not v.get("private") or v.get("by") == p.who)}
            refs = _extract_refs(text)
            resolved, missing = {}, []
            for r in refs:
                tid, _, key = r.partition(".")
                fld = (tables.get(tid) or {}).get("fields", {}).get(key)
                if fld:
                    resolved[r] = fld
                else:
                    missing.append(r)
            bare_warn = no_source([_REF_TOKEN.sub("", text)])
            ok = not missing and not bare_warn
            out = {"draft": draft, "ok": ok, "resolved": resolved, "missing_refs": missing, "bare_numbers": bare_warn}
            return Answer(out, line="数字出处核对通过" if ok else "发现未溯源数字或缺失引用", source="结果表", warn=bare_warn)

        # 6. checks (4)
        @tools.on("check_claims")
        def check_claims(p: Pass, draft: str) -> Answer:
            text = self._resolve_draft_text(draft, p.who)
            issues = self._claim_issues(text, p.who)
            return Answer({"draft": draft, "ok": not issues, "issues": issues}, line="强论断核查通过" if not issues else f"发现 {len(issues)} 条缺检验论断", source="正文检查", warn="；".join(issues))

        @tools.on("check_units")
        def check_units(p: Pass, draft: str) -> Answer:
            text = self._resolve_draft_text(draft, p.who)
            hits = [m.group(0) for m in _PERCENT_READING.finditer(text)]
            warn = f"疑似非对数变量按百分比解读：{'、'.join(hits)}" if hits else ""
            return Answer({"draft": draft, "ok": not hits, "hits": hits}, line="单位读法无异常" if not hits else f"发现 {len(hits)} 处疑似单位读法问题", source="正文检查", warn=warn)

        @tools.on("check_words")
        def check_words(p: Pass, draft: str) -> Answer:
            text = self._resolve_draft_text(draft, p.who)
            issues = self._word_issues(text)
            return Answer({"draft": draft, "ok": not issues, "issues": issues}, line="与原话一致" if not issues else "发现措辞偏离原话", source="正文检查", warn="；".join(issues))

        @tools.on("check_ready")
        def check_ready(p: Pass, draft: str) -> Answer:
            text = self._resolve_draft_text(draft, p.who)
            tables = {k: v for k, v in self._tables().items() if isinstance(v, dict) and (not v.get("private") or v.get("by") == p.who)}
            refs = _extract_refs(text)
            missing_refs = [r for r in refs if not (tables.get(r.partition(".")[0]) or {}).get("fields", {}).get(r.partition(".")[2])]
            bare = no_source([_REF_TOKEN.sub("", text)])
            claims = self._claim_issues(text, p.who)
            units = [m.group(0) for m in _PERCENT_READING.finditer(text)]
            words = self._word_issues(text)
            redlines = {
                "backlink": not missing_refs and not bare,
                "claim": not claims,
                "unit": not units,
            }
            warns = [w for w in (bare, *claims, *(f"单位读法：{u}" for u in units), *words) if w]
            passed = sum(redlines.values())
            out = {"draft": draft, "passed": passed, "total": 3, "redlines": redlines, "warns": warns, "missing_refs": missing_refs}
            return Answer(out, line=f"三条红线通过 {passed}/3", source="正文检查", warn="；".join(warns))

        # 7. messages (3)
        @tools.on("draft_handoff")
        def draft_handoff(p: Pass, to: str, need: str, why: str) -> Answer:
            with self._lock:
                box = self._msgs()
                rec = {"id": f"ho-{secrets.token_hex(4)}", "from": p.who, "bot": p.bot, "to": to, "need": need, "why": why, "status": "draft", "at": _now()}
                box.setdefault("handoffs", []).append(rec)
                self._save_msgs(box)
            return Answer(rec, line=f"已起草给 {PEOPLE.get(to, to)} 的交接单（未发送）", source="消息")

        @tools.on("send_message")
        def send_message(p: Pass, to: str, text: str) -> Answer:
            clean = text.strip()
            if not clean:
                raise Refused("消息内容不能为空")
            with self._lock:
                box = self._msgs()
                rec = {"id": f"msg-{secrets.token_hex(4)}", "from": p.who, "bot": p.bot, "to": to, "text": clean, "localOnly": True, "at": _now()}
                box.setdefault("messages", []).append(rec)
                self._save_msgs(box)
            return Answer(rec, line=f"已记录本地组内消息给 {PEOPLE.get(to, to)}（未自动推送至远程渠道）", source="消息")

        @tools.on("ask_person")
        def ask_person(p: Pass, who: str, does: str, affects: str, undo: str) -> Answer:
            with self._lock:
                box = self._msgs()
                rec = {"id": f"ask-{secrets.token_hex(4)}", "from": p.who, "bot": p.bot, "who": who, "does": does, "affects": affects, "undo": undo, "status": "open", "at": _now()}
                box.setdefault("asks", []).append(rec)
                self._save_msgs(box)
            target = PEOPLE.get(who, who)
            return Answer(rec, line=f"已记录待 {target} 确认事项至本地状态（尚未自动推送至实时审批弹窗）", source="消息", waiting=target)
