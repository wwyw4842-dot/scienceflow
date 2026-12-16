"""正文的检查。规则和前端 `frontend/src/domain/checks.ts` 一致。"""
import re

# “在 5% 水平上”“95% 置信区间”是约定写法，不算数据
_FINE = re.compile(r"在\s*(1|5|10)%\s*水平|(90|95|99)%\s*置信")


def bare_number(segs: list) -> str | None:
    """正文里混进了没有出处的数字，就返回原因"""
    for s in segs:
        if isinstance(s, str) and (hit := re.search(r"\S{0,8}\d\S{0,8}", _FINE.sub("", s))):
            return f"“{hit[0]}”里有直接写的数字。数字要写成引用，比如 {{\"ref\": \"t2.b\"}}"
    return None
