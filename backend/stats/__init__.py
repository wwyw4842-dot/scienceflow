"""模拟制造业面板。预设倒 U 型仅供离线演示，不构成研究证据。

从仓库根目录运行 python -m pip install -r backend/stats/requirements.txt
>>> from pathlib import Path
>>> from backend.stats import generate_panel, inspect_csv, analyze
>>> panel = generate_panel()
>>> inspect_csv(panel)["rows"]
28764
>>> result = analyze(panel)
>>> result["t3"]["u"]["supported"]
True

如需文件，在仓库外用 Path("panel.csv").write_bytes(panel) 保存。
inspect_csv 接收 UTF-8 内容，analyze 对无效输入抛 ValueError。
"""

import csv
import io
import random

CONTROLS = ("size", "lev", "roa", "age")
FIELDS = ("firm_id", "year", "green_pat", "dig_index", *CONTROLS)


def generate_panel(seed=20261217):
    """Return reproducible UTF-8 CSV bytes with explicit LF endings."""
    rng = random.Random(seed)
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(FIELDS)
    for firm in range(3412):
        start = rng.randrange(4)
        effect = rng.uniform(-1, 1)
        age = rng.randrange(1, 32)
        for t in range(start, start + 8 + (firm < 1468)):
            x = round(rng.uniform(0.08, 1.34), 6)
            size = round(21 + effect + rng.gauss(0, 1), 6)
            lev = round(rng.uniform(0.1, 0.9), 6)
            roa = round(rng.gauss(0.05, 0.08), 6)
            mean = (
                4
                + effect
                + 0.05 * t
                + 1.6 * x
                - 0.85 * x * x
                + 0.22 * (size - 21)
                - 0.3 * lev
                + roa
            )
            patents = max(0, round(mean + rng.gauss(0, 1)))
            writer.writerow((firm + 1, 2011 + t, patents, x, size, lev, roa, age + t))
    return stream.getvalue().encode()


def _read(content, y, x):
    required = ("firm_id", "year", y, x, *CONTROLS)
    if len(set(required)) != len(required) or f"{x}_sq" in required:
        raise ValueError("锚点变量名重复或占用二次项字段")
    info = dict(ok=False, cols=[], rows=0, missing=[], variables={}, problem=None)
    records = []
    try:
        if isinstance(content, bytes):
            content = content.decode("utf-8-sig")
        if not isinstance(content, str) or "\0" in content:
            raise ValueError("需要 UTF-8 CSV 文本")
        reader = csv.reader(
            io.StringIO(content.lstrip("\ufeff"), newline=""), strict=True
        )
        cols = [c.strip() for c in next(reader, [])]
        info["cols"] = cols
        if not cols or not all(cols) or len(set(cols)) != len(cols):
            raise ValueError("CSV 表头为空或字段重复")
        info["missing"] = [c for c in required if c not in cols]
        info["variables"] = dict(
            y=y if y in cols else None,
            x=x if x in cols else None,
            controls=[c for c in CONTROLS if c in cols],
            entity="firm_id" if "firm_id" in cols else None,
            time="year" if "year" in cols else None,
        )
        for row in reader:
            if not row:
                continue
            if len(row) != len(cols):
                raise ValueError(f"第 {reader.line_num} 行列数与表头不符")
            records.append([v.strip() for v in row])
        info["rows"] = len(records)
        if info["missing"]:
            raise ValueError("缺少字段：" + "、".join(info["missing"]))
        if not records:
            raise ValueError("CSV 没有数据行")
        info["ok"] = True
    except UnicodeError:
        info["problem"] = "CSV 编码错误，请使用 UTF-8"
    except (csv.Error, ValueError) as exc:
        info["problem"] = str(exc)
    return info, records


def inspect_csv(content, *, y="green_pat", x="dig_index"):
    """Inspect structure only. Override y/x with the project's measurement anchors."""
    return _read(content, y, x)[0]


def analyze(content, *, y="green_pat", x="dig_index"):
    """Compute both tables and chart from one immutable CSV snapshot.

    t2/t3.rows contain estimates, firm-cluster SEs and independent checks.
    Use t2/t3.fields for numeric references and t3.curve for [x, b1*x+b2*x²]
    (partial effect relative to zero). Require agree and t3.u.supported
    before claiming an inverted U. An unbounded Fieller set has ci=None.
    Hashes cover normalized CSV records, variable choices and table results.
    """
    from .engine import compute

    info, records = _read(content, y, x)
    if not info["ok"]:
        raise ValueError(info["problem"])
    return compute(info, records, y, x)
