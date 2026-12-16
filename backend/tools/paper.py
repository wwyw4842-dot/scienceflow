"""正文的检查，只提醒，不挡。规则和前端 `frontend/src/domain/checks.ts` 一致。"""
import re

# “在 5% 水平上”“95% 置信区间”是约定写法，不算数据
_FINE = re.compile(r"在\s*(1|5|10)%\s*水平|(90|95|99)%\s*置信")
_NEAR = r"[^\s，。；：、！？（）]{0,8}"      # 指出是哪个数字时，前后带几个字
_REF = re.compile(r"[a-z0-9]+\.[A-Za-z0-9]+")


def no_source(segs: list) -> str:
    """正文里哪些数字没有出处。都有出处就返回空"""
    bare = [hit for s in segs if isinstance(s, str) for hit in re.findall(rf"{_NEAR}\d{_NEAR}", _FINE.sub("", s))]
    odd = [s["ref"] for s in segs if isinstance(s, dict) and not _REF.fullmatch(s["ref"])]
    return f"没有出处：{'、'.join(bare + odd)}" if bare or odd else ""
