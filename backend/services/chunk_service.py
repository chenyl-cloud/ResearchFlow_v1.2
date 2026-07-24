# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 长论文分块服务。

职责：
1. 将 ParsedDocument 按章节优先策略切分为多个 Chunk
2. 每块最大 20,000 字符
3. 每块保留 section_id、章节标题、paragraph_ids、evidence_ids
4. 不拆坏证据编号映射
5. 生成结构化摘要，用于综合调用

分块策略（优先级从高到低）：
1. 优先按章节边界分块（保留章节完整性）
2. 单个章节超长时，按段落再分
3. 单个段落超长时，按证据句子再分（极端情况）
4. 每块前缀包含所属章节标题作为上下文

安全约束：
- 纯内存操作，不写入磁盘
- 不记录日志正文
- 不调用外部 API
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple


# ============================================================
# 常量
# ============================================================
DEFAULT_MAX_CHARS: int = 20000


# ============================================================
# 辅助：从 section 构造文本
# ============================================================
def _section_text_size(section: Dict[str, Any], paragraphs: List[Dict[str, Any]]) -> int:
    """计算一个章节的总字符数。"""
    start = section.get("start_paragraph_index", 1)
    end = section.get("end_paragraph_index", 0)
    total = 0
    for para in paragraphs:
        pid = para.get("paragraph_id", "")
        pnum = _paragraph_number(pid)
        if start <= pnum <= end:
            total += len(para.get("text", ""))
    # 加上章节标题的开销
    title = section.get("title", "")
    return total + len(title) + 10


def _paragraph_number(paragraph_id: str) -> int:
    """从 P12 提取段落编号。"""
    if not paragraph_id or not isinstance(paragraph_id, str):
        return 0
    if paragraph_id.startswith("P"):
        try:
            return int(paragraph_id[1:].split("-")[0])
        except (ValueError, IndexError):
            return 0
    return 0


def _evidence_paragraph_number(evidence_id: str) -> int:
    """从 P3-S2 提取段落编号。"""
    if not evidence_id or not isinstance(evidence_id, str):
        return 0
    if evidence_id.startswith("P") and "-S" in evidence_id:
        try:
            return int(evidence_id[1:].split("-")[0])
        except (ValueError, IndexError):
            return 0
    return 0


def _get_section_paragraphs(section: Dict[str, Any], paragraphs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """获取指定 section 包含的所有 paragraph。"""
    start = section.get("start_paragraph_index", 1)
    end = section.get("end_paragraph_index", 0)
    result = []
    for para in paragraphs:
        pnum = _paragraph_number(para.get("paragraph_id", ""))
        if start <= pnum <= end:
            result.append(para)
    return result


def _get_section_evidence(section: Dict[str, Any], evidence_list: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """获取指定 section 包含的所有 evidence。"""
    sec_id = section.get("section_id", "")
    result = []
    for ev in evidence_list:
        if ev.get("section_id") == sec_id:
            result.append(ev)
    return result


# ============================================================
# Chunk 组装
# ============================================================
def _build_chunk(
    chunk_index: int,
    total_chunks_est: int,
    sections: List[Dict[str, Any]],
    paragraphs: List[Dict[str, Any]],
    evidence_list: List[Dict[str, Any]],
    all_paragraphs: List[Dict[str, Any]],
    all_evidence: List[Dict[str, Any]],
    is_paragraph_split: bool = False,
    parent_section: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """组装一个 Chunk 对象。

    返回结构：
    {
        "chunk_index": int,
        "char_count": int,
        "section_ids": [str...],
        "section_titles": [str...],
        "paragraph_ids": [str...],
        "evidence_ids": [str...],
        "text": str,                 // 用于发送的文本
        "evidence_list": [...],      // 本块证据列表
        "is_paragraph_split": bool,  // 是否按段落切分
        "parent_section": str        // 父章节标题（若按段落切分）
    }
    """
    paragraph_ids = [p["paragraph_id"] for p in paragraphs]
    evidence_ids = [e["evidence_id"] for e in evidence_list]
    section_titles = [s.get("title", "") for s in sections]

    # 组装文本：每章以 "# 章节标题" 开头
    text_parts: List[str] = []
    if is_paragraph_split and parent_section:
        text_parts.append(f"# {parent_section.get('title', '')}（续）")
    for sec in sections:
        text_parts.append(f"# {sec.get('title', '')}")
        sec_paras = _get_section_paragraphs(sec, all_paragraphs)
        for para in sec_paras:
            if para["paragraph_id"] in paragraph_ids:
                text_parts.append(para.get("text", ""))
    # 若按段落切分，直接附加段落文本
    if is_paragraph_split:
        for para in paragraphs:
            text_parts.append(para.get("text", ""))

    text = "\n\n".join(text_parts)
    char_count = len(text)

    return {
        "chunk_index": chunk_index,
        "char_count": char_count,
        "section_ids": [s.get("section_id", "") for s in sections],
        "section_titles": section_titles,
        "paragraph_ids": paragraph_ids,
        "evidence_ids": evidence_ids,
        "text": text,
        "evidence_list": evidence_list,
        "is_paragraph_split": is_paragraph_split,
        "parent_section": parent_section.get("title", "") if parent_section else "",
    }


# ============================================================
# 主分块函数
# ============================================================
def split_into_chunks(
    parsed_document: Dict[str, Any],
    max_chars: int = DEFAULT_MAX_CHARS,
) -> List[Dict[str, Any]]:
    """将 ParsedDocument 按章节优先策略分块。

    参数:
        parsed_document: ParsedDocument（来自 preprocess）
        max_chars: 单块最大字符数，默认 20,000

    返回:
        List[Chunk]，每个 chunk 包含 chunk_index, char_count, section_ids,
        section_titles, paragraph_ids, evidence_ids, text, evidence_list
    """
    if not isinstance(parsed_document, dict):
        return []

    sections = parsed_document.get("sections") or []
    all_paragraphs = parsed_document.get("paragraphs") or []
    all_evidence = parsed_document.get("evidence") or []
    total_chars = parsed_document.get("total_chars", 0)

    # 短文档：不分块
    if total_chars <= max_chars:
        if not all_paragraphs:
            return []
        # 构造一个单块
        evidence_list = list(all_evidence)
        chunk = _build_chunk(
            1, 1, sections, all_paragraphs, evidence_list,
            all_paragraphs, all_evidence,
        )
        chunk["total_chunks"] = 1
        return [chunk]

    chunks: List[Dict[str, Any]] = []
    current_sections: List[Dict[str, Any]] = []
    current_size = 0

    for sec in sections:
        sec_size = _section_text_size(sec, all_paragraphs)

        # 情况 1：当前块 + 此章节不超限
        if current_size + sec_size <= max_chars:
            current_sections.append(sec)
            current_size += sec_size
            continue

        # 情况 2：当前块已有内容，先封装当前块
        if current_sections:
            chunk_idx = len(chunks) + 1
            chunk_paras: List[Dict[str, Any]] = []
            chunk_evids: List[Dict[str, Any]] = []
            for cs in current_sections:
                chunk_paras.extend(_get_section_paragraphs(cs, all_paragraphs))
                chunk_evids.extend(_get_section_evidence(cs, all_evidence))
            chunk = _build_chunk(
                chunk_idx, 0, current_sections, chunk_paras, chunk_evids,
                all_paragraphs, all_evidence,
            )
            chunks.append(chunk)
            current_sections = []
            current_size = 0

        # 情况 3：此章节本身就超长，需要按段落再分
        if sec_size > max_chars:
            sec_paragraphs = _get_section_paragraphs(sec, all_paragraphs)
            para_chunks = _split_section_by_paragraphs(
                sec, sec_paragraphs, all_evidence, max_chars
            )
            for pc in para_chunks:
                chunk_idx = len(chunks) + 1
                pc["chunk_index"] = chunk_idx
                chunks.append(pc)
            continue

        # 情况 4：此章节单独成块
        current_sections.append(sec)
        current_size = sec_size

    # 收尾：最后一个块
    if current_sections:
        chunk_idx = len(chunks) + 1
        chunk_paras = []
        chunk_evids = []
        for cs in current_sections:
            chunk_paras.extend(_get_section_paragraphs(cs, all_paragraphs))
            chunk_evids.extend(_get_section_evidence(cs, all_evidence))
        chunk = _build_chunk(
            chunk_idx, 0, current_sections, chunk_paras, chunk_evids,
            all_paragraphs, all_evidence,
        )
        chunks.append(chunk)

    # 重新编号，确保 total_chunks 一致
    total = len(chunks)
    for i, ch in enumerate(chunks):
        ch["chunk_index"] = i + 1
        ch["total_chunks"] = total

    return chunks


def _split_section_by_paragraphs(
    section: Dict[str, Any],
    sec_paragraphs: List[Dict[str, Any]],
    all_evidence: List[Dict[str, Any]],
    max_chars: int,
) -> List[Dict[str, Any]]:
    """单个超长章节，按段落分块。"""
    result: List[Dict[str, Any]] = []
    current_paras: List[Dict[str, Any]] = []
    current_size = 0
    title = section.get("title", "")
    header_size = len(title) + 20  # "# 标题（续）\n\n"

    for para in sec_paragraphs:
        para_len = len(para.get("text", ""))

        # 单个段落也超长：按句子再分（极端情况）
        if para_len + header_size > max_chars:
            # 先封存当前块
            if current_paras:
                result.append(_make_para_chunk(
                    section, current_paras, all_evidence,
                    len(result) + 1,
                ))
                current_paras = []
                current_size = 0
            # 按句子分段落
            sentence_chunks = _split_paragraph_by_sentences(
                section, para, all_evidence, max_chars, header_size
            )
            result.extend(sentence_chunks)
            continue

        if current_size + para_len + header_size > max_chars and current_paras:
            result.append(_make_para_chunk(
                section, current_paras, all_evidence,
                len(result) + 1,
            ))
            current_paras = []
            current_size = 0

        current_paras.append(para)
        current_size += para_len

    if current_paras:
        result.append(_make_para_chunk(
            section, current_paras, all_evidence,
            len(result) + 1,
        ))

    return result


def _make_para_chunk(
    section: Dict[str, Any],
    paragraphs: List[Dict[str, Any]],
    all_evidence: List[Dict[str, Any]],
    local_idx: int,
) -> Dict[str, Any]:
    """构造按段落切分的 chunk。"""
    sec_id = section.get("section_id", "")
    para_ids = [p["paragraph_id"] for p in paragraphs]
    evids: List[Dict[str, Any]] = []
    for ev in all_evidence:
        if ev.get("section_id") == sec_id and ev.get("paragraph_id") in para_ids:
            evids.append(ev)

    title = section.get("title", "")
    text_parts = [f"# {title}"]
    for p in paragraphs:
        text_parts.append(p.get("text", ""))
    text = "\n\n".join(text_parts)

    return {
        "chunk_index": local_idx,
        "char_count": len(text),
        "section_ids": [sec_id],
        "section_titles": [title],
        "paragraph_ids": para_ids,
        "evidence_ids": [e["evidence_id"] for e in evids],
        "text": text,
        "evidence_list": evids,
        "is_paragraph_split": True,
        "parent_section": title,
    }


def _split_paragraph_by_sentences(
    section: Dict[str, Any],
    paragraph: Dict[str, Any],
    all_evidence: List[Dict[str, Any]],
    max_chars: int,
    header_size: int,
) -> List[Dict[str, Any]]:
    """单个超长段落，按证据句子分块（极端情况）。"""
    result: List[Dict[str, Any]] = []
    para_id = paragraph.get("paragraph_id", "")
    sec_id = section.get("section_id", "")
    title = section.get("title", "")

    # 找出该段落的所有 evidence
    para_evids = [
        ev for ev in all_evidence
        if ev.get("paragraph_id") == para_id
    ]
    if not para_evids:
        # 没有句子切分信息，直接整段作为一块（虽超限制，但已无法再分）
        text = f"# {title}\n\n{paragraph.get('text', '')}"
        return [{
            "chunk_index": 0,
            "char_count": len(text),
            "section_ids": [sec_id],
            "section_titles": [title],
            "paragraph_ids": [para_id],
            "evidence_ids": [],
            "text": text,
            "evidence_list": [],
            "is_paragraph_split": True,
            "parent_section": title,
        }]

    current_evids: List[Dict[str, Any]] = []
    current_size = header_size
    current_text_parts: List[str] = [f"# {title}"]

    for ev in para_evids:
        ev_text = ev.get("text", "")
        ev_len = len(ev_text) + 1  # +1 for space
        if current_size + ev_len > max_chars and current_evids:
            # 封存当前块
            chunk_text = "\n".join(current_text_parts)
            result.append({
                "chunk_index": 0,
                "char_count": len(chunk_text),
                "section_ids": [sec_id],
                "section_titles": [title],
                "paragraph_ids": [para_id],
                "evidence_ids": [e["evidence_id"] for e in current_evids],
                "text": chunk_text,
                "evidence_list": list(current_evids),
                "is_paragraph_split": True,
                "parent_section": title,
            })
            current_evids = []
            current_size = header_size
            current_text_parts = [f"# {title}"]

        current_evids.append(ev)
        current_text_parts.append(ev_text)
        current_size += ev_len

    if current_evids:
        chunk_text = "\n".join(current_text_parts)
        result.append({
            "chunk_index": 0,
            "char_count": len(chunk_text),
            "section_ids": [sec_id],
            "section_titles": [title],
            "paragraph_ids": [para_id],
            "evidence_ids": [e["evidence_id"] for e in current_evids],
            "text": chunk_text,
            "evidence_list": list(current_evids),
            "is_paragraph_split": True,
            "parent_section": title,
        })

    return result


# ============================================================
# 综合摘要提取：从各块结果中提取结构化摘要
# ============================================================
def extract_chunk_summary(chunk_result: Dict[str, Any]) -> Dict[str, Any]:
    """从单块 AI 结果中提取结构化摘要（用于综合调用）。

    只提取 summaries、核心结论、关键术语，不发送全文。
    """
    if not isinstance(chunk_result, dict):
        return {}

    summaries = chunk_result.get("summaries") or {}
    contributions = chunk_result.get("contributions") or {}
    term_classroom = chunk_result.get("term_classroom") or {}
    experiments = chunk_result.get("experiments") or {}
    method = chunk_result.get("method_explanation") or {}

    # 提取术语（最多 5 个）
    terms = term_classroom.get("terms") or []
    terms_summary = []
    for t in terms[:5]:
        if isinstance(t, dict):
            terms_summary.append({
                "english_term": t.get("english_term", ""),
                "chinese_name": t.get("chinese_name", ""),
                "plain_explanation": t.get("plain_explanation", ""),
            })

    # 提取贡献
    contrib_declared = contributions.get("author_declared") or []
    contrib_inferred = contributions.get("model_inferred") or []

    return {
        "chunk_index": chunk_result.get("metadata", {}).get("chunk_index", 0) if isinstance(chunk_result.get("metadata"), dict) else 0,
        "section_titles": chunk_result.get("metadata", {}).get("section_titles", []) if isinstance(chunk_result.get("metadata"), dict) else [],
        "one_sentence": summaries.get("one_sentence", ""),
        "brief": summaries.get("brief", ""),
        "key_findings": [
            c.get("claim", "") for c in contrib_declared[:3] if isinstance(c, dict)
        ],
        "inferred_findings": [
            c.get("claim", "") for c in contrib_inferred[:3] if isinstance(c, dict)
        ],
        "core_methods": [
            m.get("name", "") for m in (method.get("modules") or [])[:3] if isinstance(m, dict)
        ],
        "main_results": [
            r.get("metric", "") + ": " + r.get("value", "")
            for r in (experiments.get("main_results") or [])[:3] if isinstance(r, dict)
        ],
        "terms": terms_summary,
    }


# ============================================================
# 计算总请求数
# ============================================================
def calculate_total_requests(chunk_count: int) -> int:
    """计算总请求数 = 分块分析次数 + 1 次最终综合。"""
    if chunk_count <= 0:
        return 0
    return chunk_count + 1
