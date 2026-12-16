"""Two-way fixed effects with independent cluster-robust replication."""

import hashlib
import json
import math

import numpy as np
import pandas as pd
from linearmodels.panel import PanelOLS
from scipy.stats import t
from statsmodels.regression.linear_model import OLS

from . import CONTROLS


def _digest(obj):
    payload = json.dumps(obj, sort_keys=True, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode()).hexdigest()


def _inference(b1, b2, cov, lo, hi, df):
    # Intersection-union test, with direction fixed before looking at b2.
    v11, v12, v22 = cov[0, 0], cov[0, 1], cov[1, 1]

    def slope_test(x):
        variance = v11 + 4 * x * v12 + 4 * x * x * v22
        if variance <= 0:
            raise ValueError("端点斜率标准误退化")
        return (b1 + 2 * b2 * x) / math.sqrt(variance)

    left, right = slope_test(lo), slope_test(hi)
    stat = min(left, -right)
    p = float(t.sf(stat, df))
    turning = float(-b1 / (2 * b2)) if b2 else None
    inside = turning is not None and lo < turning < hi

    # Fieller inversion of the two-sided test for a zero slope.
    q = t.ppf(0.975, df) ** 2
    a, b, c = 4 * (b2 * b2 - q * v22), 4 * (b1 * b2 - q * v12), b1 * b1 - q * v11
    disc = b * b - 4 * a * c
    ci = None
    if a > 0 and disc >= 0:
        ci = [float((-b + sign * math.sqrt(disc)) / (2 * a)) for sign in (-1, 1)]
    return dict(
        turning=turning,
        ci=ci,
        ciLow=ci[0] if ci else None,
        ciHigh=ci[1] if ci else None,
        ciMethod="Fieller 95%",
        ciStatus="bounded" if ci else "no_bounded_interval",
        tLow=float(left),
        tHigh=float(right),
        t=float(stat),
        p=p,
        inRange=inside,
        supported=bool(inside and b2 < 0 and p < 0.05),
    )


def _fit(data, y, x, quadratic):
    groups = data["firm_id"]
    firms = groups.nunique()
    df = firms - 1
    cols = [x]
    if quadratic:
        cols.append(f"{x}_sq")
        data[f"{x}_sq"] = data[x] ** 2
    cols.extend(CONTROLS)
    years = pd.get_dummies(data["year"], drop_first=True, dtype=float)
    # FWL absorbs all firm dummies without allocating an N by firms matrix.
    design = pd.concat([data[[y, *cols]], years], axis=1)
    within = design - design.groupby(groups).transform("mean")
    if np.linalg.matrix_rank(within[years.columns]) != len(years.columns):
        raise ValueError("年份与企业固定效应不可分离")
    absorbed = []
    if np.linalg.matrix_rank(within[[*years.columns, "age"]]) == len(years.columns):
        absorbed.append("age")
        cols.remove("age")
    regressors = within[[*cols, *years.columns]]
    if len(data) <= firms + regressors.shape[1]:
        raise ValueError("剩余自由度不足")
    if np.linalg.matrix_rank(regressors) != regressors.shape[1]:
        raise ValueError("解释变量共线或被固定效应吸收")
    if (
        np.linalg.matrix_rank(pd.concat([regressors, within[y]], axis=1))
        == regressors.shape[1]
    ):
        raise ValueError("因变量无剩余变异")
    fit = OLS(within[y], regressors).fit(
        cov_type="cluster", cov_kwds={"groups": groups.to_numpy()}
    )
    beta = fit.params.loc[cols].to_numpy()
    cov = fit.cov_params().loc[cols, cols].to_numpy()
    panel = data.set_index(["firm_id", "year"])
    other = PanelOLS(panel[y], panel[cols], entity_effects=True, time_effects=True).fit(
        cov_type="clustered",
        cluster_entity=True,
        group_debias=True,
        auto_df=False,
        count_effects=False,
    )
    # Align PanelOLS's N-k denominator with OLS's N-k-(T-1).
    n, k = len(data), len(cols)
    factor = (n - k) / (n - k - years.shape[1])
    check_cov = other.cov.to_numpy() * factor
    if any(
        not np.isfinite(v).all() or (v.diagonal() <= 0).any() for v in (cov, check_cov)
    ):
        raise ValueError("聚类协方差退化")
    se, check_se = np.sqrt(cov.diagonal()), np.sqrt(check_cov.diagonal())
    check_beta = other.params.to_numpy()
    check = dict(
        max_coef_diff=float(np.max(abs(beta - check_beta))),
        max_se_rel_diff=float(np.max(abs(se / check_se - 1))),
        agree=bool(
            np.allclose(beta, check_beta, atol=1e-8, rtol=1e-7)
            and np.allclose(cov, check_cov, atol=1e-12, rtol=1e-6)
            and np.allclose(se, check_se, atol=0, rtol=1e-6)
        ),
        covarianceFactor=factor,
        reason="PanelOLS 协方差按年份虚拟变量数补正自由度，企业效应嵌套在聚类中",
    )
    rows = []
    for i, name in enumerate(cols):
        p = float(2 * t.sf(abs(beta[i] / se[i]), df))
        rows.append(
            dict(
                name=name,
                b=float(beta[i]),
                se=float(se[i]),
                p=p,
                stars="*" * sum(p < cut for cut in (0.1, 0.05, 0.01)),
                b_check=float(check_beta[i]),
                se_check=float(check_se[i]),
            )
        )
    fields = dict(n=n, b=rows[0]["b"], se=rows[0]["se"])
    out = dict(
        rows=rows,
        n=n,
        firms=firms,
        df=df,
        absorbed=absorbed,
        check=check,
        fields=fields,
        fixedEffects=["firm_id", "year"],
        cluster="firm_id",
    )
    if quadratic:
        lo, hi = float(data[x].min()), float(data[x].max())
        u = _inference(*beta[:2], cov, lo, hi, df)
        replica = _inference(*check_beta[:2], check_cov, lo, hi, df)
        check["u"] = replica
        check["agree"] &= replica["supported"] == u["supported"]
        u["supported"] &= check["agree"]
        u["conclusion"] = "支持倒 U 型" if u["supported"] else "不支持倒 U 型"
        fields.update(
            b1=fields.pop("b"),
            se1=fields.pop("se"),
            b2=rows[1]["b"],
            se2=rows[1]["se"],
            cov=float(cov[0, 1]),
            xMin=lo,
            xMax=hi,
            **u,
        )
        grid = np.linspace(lo, hi, 101)
        out.update(
            u=u,
            curve=np.column_stack((grid, beta[0] * grid + beta[1] * grid**2)).tolist(),
        )
    return out


def compute(info, records, y, x):
    data = pd.DataFrame(records, columns=info["cols"])
    for col in ("year", y, x, *CONTROLS):
        values = pd.to_numeric(data[col], errors="coerce").astype(float)
        if not np.isfinite(values).all():
            raise ValueError(f"{col} 缺失或不是有限数值")
        data[col] = values
    if (data["firm_id"] == "").any() or (data["year"] % 1 != 0).any():
        raise ValueError("企业编号不能为空，年份必须是整数")
    if data.duplicated(["firm_id", "year"]).any():
        raise ValueError("企业和年份组合重复")
    if min(data["firm_id"].nunique(), data["year"].nunique()) < 2:
        raise ValueError("至少需要两家企业和两个年份")
    if data["year"].nunique() * len(data) > 10_000_000:
        raise ValueError("年份虚拟变量矩阵过大，请缩小样本")
    info.update(
        firms=int(data["firm_id"].nunique()),
        obs=len(data),
        years=[int(data["year"].min()), int(data["year"].max())],
    )
    source = _digest([info["cols"], records])
    result = dict(dataset=info, dataHash=source)
    for key in ("t2", "t3"):
        table = _fit(data, y, x, key == "t3")
        table["hash"] = _digest([source, info["variables"], table])
        result[key] = table
    result["agree"] = all(result[k]["check"]["agree"] for k in ("t2", "t3"))
    return result
