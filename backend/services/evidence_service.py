# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 证据编号服务。

职责：
1. 句子切分（处理中英文句号、问号、感叹号、换行）
2. 生成全局唯一的 evidence_id（格式 P{段落号}-S{句子号}）
3. 为 ParsedDocument 构建完整的 evidence 列表
4. 校验 AI 返回中的 evidence_id 是否合法

切分规则：
- 句子结束符：。！？!?\n
- 避免把小数（3.14）、版本号（v1.5）、缩写（e.g. i.e. et al.）误切
- 保留每条 evidence 在段落文本中的字符偏移 char_range

安全约束：
- 不依赖外部数据
- 不写入磁盘
- 不记录日志正文
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

# ============================================================
# 常量
# ============================================================

# 常见英文缩写（不应作为句子边界）
_ABBREVIATIONS: Tuple[str, ...] = (
    "e.g.", "i.e.", "etc.", "vs.", "fig.", "eq.", "no.",
    "al.", "dr.", "prof.", "mr.", "mrs.", "ms.", "st.",
    "inc.", "ltd.", "co.", "corp.", "jr.", "sr.",
    "u.s.", "u.k.", "ph.d.", "m.d.",
)

# 句子结束符
_SENTENCE_END_CHARS: str = "。！？!?\n"

# 句子切分正则：匹配句末结束符
# 中英文句号、问号、感叹号、换行
_SENTENCE_BOUNDARY_RE = re.compile(r"[。！？!?]|\n+")

# 小数检测：数字 + 点 + 数字
_DECIMAL_RE = re.compile(r"\d\.\d")

# 参数候选模式：name = value 或 name: value
_PARAM_CANDIDATE_RE = re.compile(
    r"\b([a-zA-Z][a-zA-Z0-9_\- ]{0,40}?)\s*[=:=]\s*"
    r"(\d+\.?\d*(?:e[+-]?\d+)?|\d+(?:,\d{3})*(?:\.\d+)?|"
    r"[a-zA-Z][\w\- ]{0,20})",
    re.IGNORECASE,
)

# 指标候选模式：name = number unit
_METRIC_CANDIDATE_RE = re.compile(
    r"\b([a-zA-Z][a-zA-Z0-9_\- ]{0,30}?)\s*[=:=]\s*"
    r"(\d+\.?\d*)\s*(%|pp|bps|dB|ms|fps|Hz|MHz|GHz|"
    r"KB|MB|GB|TB|KB/s|MB/s|GB/s)?",
    re.IGNORECASE,
)

# 英文术语候选：首字母大写的多词短语或括号内缩写
_TERM_CANDIDATE_RE = re.compile(
    r"\b([A-Z][a-zA-Z]{2,}(?:\s+[A-Z][a-zA-Z]{2,}){0,3})\b"
    r"|\((?:([A-Z]{2,6})|([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}))\)"
)

# 中文术语候选：括号内的英文缩写
_ZH_TERM_WITH_EN_RE = re.compile(
    r"[\u4e00-\u9fff]{2,15}[（(]([A-Z]{2,8})[）)]"
)


# ============================================================
# 句子切分
# ============================================================
def split_sentences(text: str) -> List[Tuple[int, int, str]]:
    """将段落文本切分为句子。

    返回: List of (start_offset, end_offset, sentence_text)
    - start_offset/end_offset 是在原段落文本中的字符偏移
    - 不包含分隔符本身
    - 空句子被丢弃

    切分规则：
    - 中英文句号、问号、感叹号、换行作为分隔符
    - 跳过小数点（3.14 不切）
    - 跳过常见缩写（e.g. i.e. et al. 不切）
    """
    if not text or not isinstance(text, str):
        return []

    sentences: List[Tuple[int, int, str]] = []
    n = len(text)
    start = 0
    i = 0

    while i < n:
        ch = text[i]
        is_boundary = False

        if ch == "\n":
            # 换行作为边界
            is_boundary = True
        elif ch in "。！？!?":
            is_boundary = True
        elif ch == ".":
            # 句号需要额外检查：是小数点？是缩写？
            if _is_decimal_point(text, i):
                is_boundary = False
            elif _is_abbreviation_dot(text, i):
                is_boundary = False
            else:
                is_boundary = True

        if is_boundary:
            sentence_text = text[start:i].strip()
            if sentence_text:
                # 计算实际起始偏移（去除前导空白）
                actual_start = start + (len(text[start:i]) - len(text[start:i].lstrip()))
                actual_end = actual_start + len(sentence_text)
                sentences.append((actual_start, actual_end, sentence_text))
            # 移动到分隔符之后
            start = i + 1
        i += 1

    # 处理最后一段
    if start < n:
        sentence_text = text[start:].strip()
        if sentence_text:
            actual_start = start + (len(text[start:]) - len(text[start:].lstrip()))
            actual_end = actual_start + len(sentence_text)
            sentences.append((actual_start, actual_end, sentence_text))

    return sentences


def _is_decimal_point(text: str, idx: int) -> bool:
    """检测 text[idx] 处的 '.' 是否是小数点。

    判断条件：前后都是数字。
    """
    if text[idx] != ".":
        return False
    if idx == 0 or idx >= len(text) - 1:
        return False
    prev_ch = text[idx - 1]
    next_ch = text[idx + 1]
    return prev_ch.isdigit() and next_ch.isdigit()


def _is_abbreviation_dot(text: str, idx: int) -> bool:
    """检测 text[idx] 处的 '.' 是否属于常见缩写。

    判断条件：往前回溯到上一个空白或字符串开头，
    检查这段子串（含 '.') 是否在缩写表中，
    或匹配单字母 + 点（如 a.b.c）。
    """
    if text[idx] != ".":
        return False
    # 回溯找单词开始
    j = idx - 1
    while j >= 0 and (text[j].isalnum() or text[j] == "."):
        j -= 1
    word = text[j + 1:idx + 1].lower()
    if not word:
        return False

    # 检查是否在缩写表
    for abbr in _ABBREVIATIONS:
        if word == abbr.lower():
            return True
        # 处理 et al. 等多词缩写
        if abbr.endswith(".") and word.endswith(abbr.lower()):
            # 再往前找
            k = j
            while k >= 0 and (text[k].isalnum() or text[k] == "." or text[k].isspace()):
                k -= 1
            longer = text[k + 1:idx + 1].lower()
            if abbr.lower() in longer:
                return True

    # 单字母缩写：如 v.1.5、a.b.c
    if len(word) == 2 and word[0].isalpha() and word[1] == ".":
        # 但需要前面是空格或字符串开头
        if j < 0 or text[j].isspace():
            return True

    return False


# ============================================================
# 证据编号生成
# ============================================================
def generate_evidence_id(paragraph_index: int, sentence_index: int) -> str:
    """生成证据 ID，格式 P{段落号}-S{句子号}。

    paragraph_index 和 sentence_index 都从 1 开始。
    """
    return f"P{paragraph_index}-S{sentence_index}"


def build_evidence_from_paragraphs(
    paragraphs: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """为 ParsedDocument 的 paragraphs 构建完整证据列表。

    paragraphs 中每项必须包含：
    - paragraph_id (如 "P3")
    - section_id (如 "S2")
    - text
    - page_num (Optional[int])

    返回 evidence 列表，每项：
    {
        "evidence_id": "P3-S2",
        "paragraph_id": "P3",
        "sentence_index": 2,
        "section_id": "S2",
        "text": "...",
        "page_num": Optional[int],
        "char_range": [start, end]
    }
    """
    evidence_list: List[Dict[str, Any]] = []
    seen_ids: set = set()

    for para in paragraphs:
        if not isinstance(para, dict):
            continue
        para_id = str(para.get("paragraph_id", ""))
        section_id = str(para.get("section_id", ""))
        text = str(para.get("text", "") or "")
        page_num = para.get("page_num")

        if not para_id or not text:
            continue

        # 从 paragraph_id 提取数字（P3 -> 3）
        try:
            para_num = int(para_id.lstrip("Pp"))
        except (ValueError, AttributeError):
            continue

        sentences = split_sentences(text)
        for s_idx, (start, end, sentence_text) in enumerate(sentences, start=1):
            ev_id = generate_evidence_id(para_num, s_idx)
            # 全局唯一性保证
            if ev_id in seen_ids:
                continue
            seen_ids.add(ev_id)
            evidence_list.append({
                "evidence_id": ev_id,
                "paragraph_id": para_id,
                "sentence_index": s_idx,
                "section_id": section_id,
                "text": sentence_text,
                "page_num": page_num,
                "char_range": [start, end],
            })

    return evidence_list


# ============================================================
# evidence_id 校验
# ============================================================
def collect_evidence_ids_from_v12_result(
    ai_result: Dict[str, Any],
) -> List[str]:
    """递归收集 AI 返回中所有 evidence_id 引用。

    收集字段：
    - supporting_evidence_ids
    - evidence_id（单值）
    - evidence_ids（列表）
    - 在 flow_steps、key_conclusions、terms 等中的引用
    """
    if not isinstance(ai_result, dict):
        return []

    referenced: List[str] = []
    seen: set = set()

    def _add(eid: Any) -> None:
        if eid is None:
            return
        if isinstance(eid, str):
            s = eid.strip()
            if s and s not in seen:
                seen.add(s)
                referenced.append(s)
        elif isinstance(eid, list):
            for x in eid:
                _add(x)

    def _walk(obj: Any) -> None:
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k in ("evidence_id",):
                    _add(v)
                elif k in ("evidence_ids", "supporting_evidence_ids"):
                    _add(v)
                else:
                    _walk(v)
        elif isinstance(obj, list):
            for item in obj:
                _walk(item)

    _walk(ai_result)
    return referenced


def validate_v12_evidence_ids(
    ai_result: Dict[str, Any],
    valid_evidence: List[Dict[str, Any]],
) -> Tuple[List[str], List[str]]:
    """校验 AI 结果中引用的 evidence_id 是否存在。

    返回 (invalid_ids, valid_ids_referenced)
    - invalid_ids: AI 引用但 evidence 列表中不存在的 ID
    - valid_ids_referenced: AI 引用且 evidence 列表中存在的 ID
    """
    valid_set = set()
    for ev in valid_evidence:
        if isinstance(ev, dict) and ev.get("evidence_id"):
            valid_set.add(str(ev["evidence_id"]))

    referenced = collect_evidence_ids_from_v12_result(ai_result)
    invalid = [eid for eid in referenced if eid not in valid_set]
    valid_referenced = [eid for eid in referenced if eid in valid_set]
    return invalid, valid_referenced


def downgrade_invalid_evidence(
    ai_result: Dict[str, Any],
    invalid_ids: List[str],
) -> List[str]:
    """将引用了无效 evidence_id 的项降级为 model_inference + requires_review=true。

    修改 ai_result in-place，返回被降级的字段描述列表。
    """
    if not invalid_ids:
        return []

    invalid_set = set(invalid_ids)
    downgraded: List[str] = []

    def _process(obj: Any, path: str = "") -> None:
        if isinstance(obj, dict):
            # 检查当前对象是否引用了无效 evidence
            refs_in_this: List[str] = []
            for key in ("evidence_id", "evidence_ids", "supporting_evidence_ids"):
                if key not in obj:
                    continue
                v = obj[key]
                if key == "evidence_id":
                    if isinstance(v, str) and v in invalid_set:
                        refs_in_this.append(v)
                else:
                    if isinstance(v, list):
                        refs_in_this.extend(str(x) for x in v if str(x) in invalid_set)

            if refs_in_this:
                # 降级当前对象
                obj["evidence_type"] = "needs_verification"
                obj["requires_review"] = True
                if "reasoning" in obj and isinstance(obj["reasoning"], str):
                    if "无效证据" not in obj["reasoning"]:
                        obj["reasoning"] = (
                            obj["reasoning"]
                            + f" （原引用证据 {', '.join(refs_in_this)} 不存在于原文，已降级为需人工核验）"
                        )
                else:
                    obj["reasoning"] = (
                        f"原引用证据 {', '.join(refs_in_this)} 不存在于原文，"
                        f"已降级为需人工核验。"
                    )
                # 清理无效引用：从列表中移除无效 ID
                if "evidence_ids" in obj and isinstance(obj["evidence_ids"], list):
                    obj["evidence_ids"] = [
                        x for x in obj["evidence_ids"]
                        if str(x) not in invalid_set
                    ]
                if "supporting_evidence_ids" in obj and isinstance(obj["supporting_evidence_ids"], list):
                    obj["supporting_evidence_ids"] = [
                        x for x in obj["supporting_evidence_ids"]
                        if str(x) not in invalid_set
                    ]
                if "evidence_id" in obj and isinstance(obj["evidence_id"], str):
                    if obj["evidence_id"] in invalid_set:
                        obj["evidence_id"] = ""
                downgraded.append(path or "(root)")

            # 递归处理子对象
            for k, v in obj.items():
                _process(v, f"{path}.{k}" if path else k)
        elif isinstance(obj, list):
            for i, item in enumerate(obj):
                _process(item, f"{path}[{i}]")

    _process(ai_result)
    return downgraded
