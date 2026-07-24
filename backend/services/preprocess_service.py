# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 预处理服务。

职责：
1. 接收阶段 A 返回的 PDF pages / DOCX blocks / TXT/MD/paste text
2. 段落规范化（清理控制字符、保留有意义换行）
3. 章节识别（中英文常见章节，优先使用 Heading）
4. 证据编号（调用 evidence_service）
5. 候选提取（参数 / 指标 / 英文术语，仅作为候选）

设计原则：
- 规则结果只作为候选，不能伪装成论文事实
- 不调用 06_static_web 的 JavaScript，独立用 Python 实现
- 不写入磁盘
- 不记录日志正文

输出：ParsedDocument（见 schemas_v12.py）
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

from backend.schemas_v12 import create_empty_parsed_document
from backend.services.evidence_service import (
    _METRIC_CANDIDATE_RE,
    _PARAM_CANDIDATE_RE,
    _TERM_CANDIDATE_RE,
    _ZH_TERM_WITH_EN_RE,
    build_evidence_from_paragraphs,
    split_sentences,
)


# ============================================================
# 章节识别模式
# ============================================================
# (section_type, regex_pattern)
# regex 匹配标题文本（已 strip、去除前导编号）
_SECTION_PATTERNS: List[Tuple[str, re.Pattern]] = [
    ("abstract", re.compile(
        r"^(?:abstract|summary|摘要|内容提要)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("introduction", re.compile(
        r"^(?:introduction|背景|引言|前言|导言|绪论)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("related_work", re.compile(
        r"^(?:related\s+work|related\s+research|prior\s+work|"
        r"相关工作|研究现状|文献综述|研究背景)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("method", re.compile(
        r"^(?:method|methodology|approach|methods|model|framework|"
        r"proposed\s+method|our\s+approach|"
        r"方法|方法论|模型|方法设计|模型设计|算法)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("experiment", re.compile(
        r"^(?:experiment(?:s|al)?|experimental\s+setup|setup|"
        r"experiment\s+setup|implementation|implementation\s+details|"
        r"实验|实验设置|实验设计|实验环境|实现细节|实验配置)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("result", re.compile(
        r"^(?:results?|results\s+and\s+discussion|evaluation|"
        r"结果|结果与分析|实验结果|评估|评价)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("discussion", re.compile(
        r"^(?:discussion|analysis|讨论|分析)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("conclusion", re.compile(
        r"^(?:conclusion|conclusions|conclusion\s+and\s+future\s+work|"
        r"结论|总结|结束语|展望)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("limitation", re.compile(
        r"^(?:limitation(?:s)?|threats\s+to\s+validity|"
        r"局限|局限性|不足|不足之处)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("appendix", re.compile(
        r"^(?:appendix|appendices|附录)\s*[A-Z]?\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
    ("reference", re.compile(
        r"^(?:references?|bibliography|参考文献|引用文献)\s*[:：]?\.?$",
        re.IGNORECASE,
    )),
]

# Markdown 标题前缀（#、##、###）
_MARKDOWN_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")

# 编号前缀：1. / 1.1 / 1.1.1 / 一、 / 第一章
_NUMBERED_HEADING_RE = re.compile(
    r"^(?:"
    r"(?:\d+(?:\.\d+)*)\s*[\.、]"  # 1. / 1.1. / 1.1.1.
    r"|(?:[一二三四五六七八九十百])[、章节]"  # 一、 / 第一章
    r"|(?:第[一二三四五六七八九十百]+章)"
    r")\s*(.+)$"
)


# ============================================================
# 主入口
# ============================================================
def preprocess_document(payload: Dict[str, Any]) -> Dict[str, Any]:
    """预处理主入口：根据输入类型分发。

    payload 必须包含 source_type，以及对应的数据：
    - pdf: {"source_type": "pdf", "filename": ..., "pages": [...]}
    - docx: {"source_type": "docx", "filename": ..., "blocks": [...]}
    - txt/md/paste: {"source_type": "txt|md|paste", "filename": ..., "text": ...}

    返回 ParsedDocument。
    """
    if not isinstance(payload, dict):
        return _build_error_doc("预处理输入不是字典。")

    source_type = str(payload.get("source_type", "") or "").strip().lower()
    filename = str(payload.get("filename", "") or "").strip() or "未命名文档"

    if source_type == "pdf":
        return _preprocess_pdf(payload, filename)
    if source_type == "docx":
        return _preprocess_docx(payload, filename)
    if source_type in ("txt", "md", "paste"):
        return _preprocess_text(payload, filename, source_type)

    return _build_error_doc(f"不支持的 source_type: {source_type}")


def _build_error_doc(message: str, source_type: str = "txt") -> Dict[str, Any]:
    doc = create_empty_parsed_document(source_type, "未命名文档")
    doc["warnings"].append(message)
    return doc


# ============================================================
# PDF 预处理
# ============================================================
def _preprocess_pdf(payload: Dict[str, Any], filename: str) -> Dict[str, Any]:
    """处理 PDF pages，保留页码。"""
    doc = create_empty_parsed_document("pdf", filename)
    pages = payload.get("pages") or []
    if not isinstance(pages, list):
        doc["warnings"].append("PDF pages 不是列表。")
        return doc

    if not pages:
        doc["warnings"].append("PDF pages 为空。")
        return doc

    doc["total_pages"] = len(pages)

    paragraphs: List[Dict[str, Any]] = []
    para_idx = 1
    current_section_id = "S0"
    current_section_title = "未分类"
    current_section_type = "other"
    current_section_start = 1
    sections: List[Dict[str, Any]] = []
    section_idx = 0
    page_range_start: Optional[int] = None
    page_range_end: Optional[int] = None

    for page in pages:
        if not isinstance(page, dict):
            continue
        page_num = page.get("page_num")
        try:
            page_num = int(page_num) if page_num is not None else None
        except (ValueError, TypeError):
            page_num = None
        text = str(page.get("text", "") or "")
        if not text.strip():
            continue

        # PDF 页面通常按段落切（双换行或单换行）
        page_paragraphs = _split_paragraphs(text)

        for para_text in page_paragraphs:
            para_text = _normalize_paragraph_text(para_text)
            if not para_text:
                continue

            # 章节识别
            sec_type, sec_title, is_heading = _identify_section(para_text)
            if is_heading:
                # 关闭上一节
                if paragraphs:
                    sections.append(_build_section(
                        section_idx, current_section_title, current_section_type,
                        current_section_start, len(paragraphs),
                        page_range_start, page_range_end,
                    ))
                    section_idx += 1
                current_section_id = f"S{section_idx + 1}"
                current_section_title = sec_title
                current_section_type = sec_type
                current_section_start = len(paragraphs) + 1
                page_range_start = page_num
                page_range_end = page_num
                # 标题也作为一个段落（短）
                paragraphs.append({
                    "paragraph_id": f"P{para_idx}",
                    "section_id": current_section_id,
                    "text": para_text,
                    "page_num": page_num,
                    "char_count": len(para_text),
                })
                para_idx += 1
                if page_num is not None:
                    if page_range_start is None:
                        page_range_start = page_num
                    page_range_end = page_num
                continue

            # 普通段落
            paragraphs.append({
                "paragraph_id": f"P{para_idx}",
                "section_id": current_section_id,
                "text": para_text,
                "page_num": page_num,
                "char_count": len(para_text),
            })
            para_idx += 1
            if page_num is not None:
                if page_range_start is None:
                    page_range_start = page_num
                page_range_end = page_num

    # 关闭最后一节
    if paragraphs:
        sections.append(_build_section(
            section_idx, current_section_title, current_section_type,
            current_section_start, len(paragraphs),
            page_range_start, page_range_end,
        ))

    doc["paragraphs"] = paragraphs
    doc["sections"] = sections
    doc["total_chars"] = sum(p.get("char_count", 0) for p in paragraphs)
    doc["evidence"] = build_evidence_from_paragraphs(paragraphs)
    doc["preprocess_candidates"] = _extract_candidates(paragraphs)
    if not sections:
        doc["warnings"].append("未能识别任何章节。")
    return doc


# ============================================================
# DOCX 预处理
# ============================================================
def _preprocess_docx(payload: Dict[str, Any], filename: str) -> Dict[str, Any]:
    """处理 DOCX blocks，保留 block 顺序和 heading 信息。"""
    doc = create_empty_parsed_document("docx", filename)
    blocks = payload.get("blocks") or []
    if not isinstance(blocks, list):
        doc["warnings"].append("DOCX blocks 不是列表。")
        return doc

    if not blocks:
        doc["warnings"].append("DOCX blocks 为空。")
        return doc

    paragraphs: List[Dict[str, Any]] = []
    para_idx = 1
    current_section_id = "S0"
    current_section_title = "未分类"
    current_section_type = "other"
    current_section_start = 1
    sections: List[Dict[str, Any]] = []
    section_idx = 0

    for block in blocks:
        if not isinstance(block, dict):
            continue
        block_type = str(block.get("type", "") or "").lower()
        text = str(block.get("text", "") or "")
        style = str(block.get("style", "") or "")
        text = _normalize_paragraph_text(text)
        if not text:
            continue

        # 识别章节（优先使用 Heading 信息）
        is_heading = block_type == "heading" or "heading" in style.lower()
        sec_type = "other"
        sec_title = text
        if is_heading:
            sec_type, sec_title, _ = _identify_section(text)

        if is_heading:
            # 关闭上一节
            if paragraphs:
                sections.append(_build_section(
                    section_idx, current_section_title, current_section_type,
                    current_section_start, len(paragraphs),
                    None, None,
                ))
                section_idx += 1
            current_section_id = f"S{section_idx + 1}"
            current_section_title = sec_title
            current_section_type = sec_type
            current_section_start = len(paragraphs) + 1

        paragraphs.append({
            "paragraph_id": f"P{para_idx}",
            "section_id": current_section_id,
            "text": text,
            "page_num": None,  # DOCX 无页码
            "char_count": len(text),
        })
        para_idx += 1

    # 关闭最后一节
    if paragraphs:
        sections.append(_build_section(
            section_idx, current_section_title, current_section_type,
            current_section_start, len(paragraphs),
            None, None,
        ))

    doc["paragraphs"] = paragraphs
    doc["sections"] = sections
    doc["total_chars"] = sum(p.get("char_count", 0) for p in paragraphs)
    doc["evidence"] = build_evidence_from_paragraphs(paragraphs)
    doc["preprocess_candidates"] = _extract_candidates(paragraphs)
    if not sections:
        doc["warnings"].append("未能识别任何章节。")
    return doc


# ============================================================
# 文本预处理（TXT/MD/paste）
# ============================================================
def _preprocess_text(
    payload: Dict[str, Any],
    filename: str,
    source_type: str,
) -> Dict[str, Any]:
    """处理纯文本，支持 Markdown 标题。"""
    doc = create_empty_parsed_document(source_type, filename)
    text = payload.get("text") or ""
    if not isinstance(text, str):
        doc["warnings"].append("text 字段不是字符串。")
        return doc

    if not text.strip():
        doc["warnings"].append("text 为空。")
        return doc

    text = _normalize_paragraph_text(text)
    raw_paragraphs = _split_paragraphs(text)

    paragraphs: List[Dict[str, Any]] = []
    para_idx = 1
    current_section_id = "S0"
    current_section_title = "未分类"
    current_section_type = "other"
    current_section_start = 1
    sections: List[Dict[str, Any]] = []
    section_idx = 0

    for para_text in raw_paragraphs:
        para_text = para_text.strip()
        if not para_text:
            continue

        # Markdown 标题识别
        md_match = _MARKDOWN_HEADING_RE.match(para_text)
        is_heading = False
        heading_text = para_text
        if md_match:
            heading_text = md_match.group(2).strip()
            is_heading = True
        else:
            # 普通文本中的章节标题
            sec_type, sec_title, is_heading_candidate = _identify_section(para_text)
            if is_heading_candidate:
                is_heading = True
                heading_text = sec_title

        if is_heading:
            sec_type, sec_title, _ = _identify_section(heading_text)
            # 关闭上一节
            if paragraphs:
                sections.append(_build_section(
                    section_idx, current_section_title, current_section_type,
                    current_section_start, len(paragraphs),
                    None, None,
                ))
                section_idx += 1
            current_section_id = f"S{section_idx + 1}"
            current_section_title = sec_title
            current_section_type = sec_type
            current_section_start = len(paragraphs) + 1
            paragraphs.append({
                "paragraph_id": f"P{para_idx}",
                "section_id": current_section_id,
                "text": heading_text,
                "page_num": None,
                "char_count": len(heading_text),
            })
            para_idx += 1
            continue

        paragraphs.append({
            "paragraph_id": f"P{para_idx}",
            "section_id": current_section_id,
            "text": para_text,
            "page_num": None,
            "char_count": len(para_text),
        })
        para_idx += 1

    # 关闭最后一节
    if paragraphs:
        sections.append(_build_section(
            section_idx, current_section_title, current_section_type,
            current_section_start, len(paragraphs),
            None, None,
        ))

    doc["paragraphs"] = paragraphs
    doc["sections"] = sections
    doc["total_chars"] = sum(p.get("char_count", 0) for p in paragraphs)
    doc["evidence"] = build_evidence_from_paragraphs(paragraphs)
    doc["preprocess_candidates"] = _extract_candidates(paragraphs)
    if not sections:
        doc["warnings"].append("未能识别任何章节。")
    return doc


# ============================================================
# 内部辅助函数
# ============================================================
def _normalize_paragraph_text(text: str) -> str:
    """规范化段落文本：清理控制字符、合并空白，保留有意义换行。"""
    if not text:
        return ""
    # 去除控制字符（保留 \t \n）
    text = "".join(
        ch for ch in text
        if unicodedata.category(ch)[0] != "C" or ch in "\t\n"
    )
    # 替换 \t 为空格
    text = text.replace("\t", " ")
    # 合并连续空格（保留换行）
    text = re.sub(r"[ ]{2,}", " ", text)
    # 去除每行行首尾空格
    lines = [line.strip() for line in text.split("\n")]
    # 合并 3+ 连续换行为 2 换行
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_paragraphs(text: str) -> List[str]:
    """按双换行切分段落；若无双换行则按单换行切分。

    特殊处理：Markdown 标题行（# 开头）始终作为独立段落，
    即使它与后续正文位于同一个双换行块中。
    """
    if not text:
        return []
    # 先按双换行切块
    blocks = text.split("\n\n") if "\n\n" in text else text.split("\n")
    result: List[str] = []
    for block in blocks:
        block = block.strip()
        if not block:
            continue
        # 若块内含换行，检查首行是否为 Markdown 标题
        if "\n" in block:
            lines = block.split("\n")
            first = lines[0].strip()
            if _MARKDOWN_HEADING_RE.match(first):
                # 标题独立成段
                result.append(first)
                # 余下行若非空，合并为一段
                rest = "\n".join(lines[1:]).strip()
                if rest:
                    result.append(rest)
            else:
                result.append(block)
        else:
            result.append(block)
    return result


def _identify_section(text: str) -> Tuple[str, str, bool]:
    """识别章节。

    返回 (section_type, section_title, is_heading)
    - 若识别为章节标题，is_heading=True
    - section_title 是清理后的标题
    - section_type 为 abstract/introduction/method/.../other
    """
    if not text:
        return "other", "", False

    raw = text.strip()
    # 过长文本不是标题
    if len(raw) > 200:
        return "other", raw, False

    # 尝试去除 Markdown 前缀
    md_match = _MARKDOWN_HEADING_RE.match(raw)
    if md_match:
        clean = md_match.group(2).strip()
    else:
        # 尝试去除编号前缀
        num_match = _NUMBERED_HEADING_RE.match(raw)
        if num_match:
            clean = num_match.group(1).strip()
        else:
            clean = raw

    # 去除尾部冒号和点
    clean = clean.rstrip(":：。.").strip()

    # 匹配章节模式
    for sec_type, pattern in _SECTION_PATTERNS:
        if pattern.match(clean):
            return sec_type, clean, True

    # 如果原文本是 Markdown 标题但未匹配常见章节名，仍视为 heading（other 类型）
    if md_match:
        return "other", clean, True

    return "other", raw, False


def _build_section(
    idx: int,
    title: str,
    sec_type: str,
    start_idx: int,
    end_idx: int,
    page_start: Optional[int],
    page_end: Optional[int],
) -> Dict[str, Any]:
    """构建 Section 字典。"""
    page_range = None
    if page_start is not None and page_end is not None:
        page_range = [page_start, page_end]
    return {
        "section_id": f"S{idx + 1}",
        "title": title or "未命名章节",
        "section_type": sec_type,
        "start_paragraph_index": start_idx,
        "end_paragraph_index": end_idx,
        "page_range": page_range,
    }


def _extract_candidates(
    paragraphs: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """提取参数、指标、术语候选。

    仅生成候选，不得作为最终科研结论。
    每项包含 candidate=True 标记。
    """
    parameters: List[Dict[str, Any]] = []
    metrics: List[Dict[str, Any]] = []
    terms: List[Dict[str, Any]] = []
    seen_params: set = set()
    seen_metrics: set = set()
    seen_terms: set = set()

    # 为每个段落构建 evidence_id 映射
    for para in paragraphs:
        para_id = str(para.get("paragraph_id", ""))
        if not para_id:
            continue
        try:
            para_num = int(para_id.lstrip("Pp"))
        except (ValueError, AttributeError):
            continue
        text = str(para.get("text", "") or "")
        if not text:
            continue

        # 切句，得到每句的 evidence_id
        sentences = split_sentences(text)
        sentence_eids: List[str] = []
        for s_idx, (_, _, _sent) in enumerate(sentences, start=1):
            sentence_eids.append(f"P{para_num}-S{s_idx}")

        # 参数候选
        for match in _PARAM_CANDIDATE_RE.finditer(text):
            name = match.group(1).strip()
            value = match.group(2).strip()
            # 过滤无意义匹配
            if len(name) < 2 or value.lower() in ("true", "false", "none", "null"):
                continue
            # 尝试定位到句子
            ev_id = _locate_sentence_eid(match.start(), sentences, sentence_eids)
            key = (name.lower(), value.lower())
            if key in seen_params:
                continue
            seen_params.add(key)
            parameters.append({
                "name": name,
                "value": value,
                "evidence_id": ev_id,
                "candidate": True,
            })

        # 指标候选
        for match in _METRIC_CANDIDATE_RE.finditer(text):
            name = match.group(1).strip()
            value = match.group(2).strip()
            if len(name) < 2:
                continue
            ev_id = _locate_sentence_eid(match.start(), sentences, sentence_eids)
            key = (name.lower(), value.lower())
            if key in seen_metrics:
                continue
            seen_metrics.add(key)
            metrics.append({
                "name": name,
                "value": value,
                "evidence_id": ev_id,
                "candidate": True,
            })

        # 英文术语候选
        for match in _TERM_CANDIDATE_RE.finditer(text):
            term = (match.group(1) or match.group(2) or match.group(3) or "").strip()
            if not term or len(term) < 2:
                continue
            # 跳过常见非术语
            if term.lower() in ("the", "and", "for", "with", "this", "that"):
                continue
            ev_id = _locate_sentence_eid(match.start(), sentences, sentence_eids)
            key = term.lower()
            if key in seen_terms:
                continue
            seen_terms.add(key)
            terms.append({
                "english_term": term,
                "chinese_name": "",
                "evidence_id": ev_id,
                "candidate": True,
            })

        # 中文术语（带英文缩写）
        for match in _ZH_TERM_WITH_EN_RE.finditer(text):
            zh_term = match.group(0).strip()
            en_abbr = match.group(1).strip()
            if not en_abbr:
                continue
            ev_id = _locate_sentence_eid(match.start(), sentences, sentence_eids)
            key = en_abbr.lower()
            if key in seen_terms:
                continue
            seen_terms.add(key)
            terms.append({
                "english_term": en_abbr,
                "chinese_name": zh_term,
                "evidence_id": ev_id,
                "candidate": True,
            })

    return {
        "parameters": parameters,
        "metrics": metrics,
        "terms": terms,
    }


def _locate_sentence_eid(
    char_offset: int,
    sentences: List[Tuple[int, int, str]],
    sentence_eids: List[str],
) -> str:
    """根据字符偏移定位所属句子的 evidence_id。"""
    if not sentence_eids:
        return ""
    for i, (start, end, _) in enumerate(sentences):
        if start <= char_offset < end:
            return sentence_eids[i]
    return sentence_eids[0] if sentence_eids else ""
