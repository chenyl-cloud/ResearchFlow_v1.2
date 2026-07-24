# -*- coding: utf-8 -*-
"""
ResearchFlow AI 分析编排服务。

职责：
1. 从 session_keys 获取 Key（仅内存）
2. 创建 Provider 实例
3. 调用 Provider.analyze()
4. 解析 JSON 响应（去除 Markdown 围栏）
5. Schema 校验（调用 schemas.py）
6. evidence_id 校验（不伪造）
7. 返回标准化结果

安全约束：
- Key 不进入日志、不进入错误信息、不进入响应
- 失败后不自动重试
- 不调用真实 API（在测试中通过 Mock 验证）
"""

from __future__ import annotations

import json
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from backend import session_keys
from backend.providers import get_provider
from backend.providers.base import BaseProvider, ProviderError
from backend.providers.deepseek import DeepSeekProvider
from backend.providers.glm import GLMProvider
from backend.schemas import (
    MISSING_INFO_TEXT,
    normalize_analysis_result,
    validate_analysis_structure,
)
from backend.schemas_v12 import (
    MISSING_INFO_TEXT_V12,
    create_empty_v12_analysis,
    normalize_v12_result,
    validate_parsed_document,
    validate_v12_structure,
)
from backend.services.evidence_service import (
    collect_evidence_ids_from_v12_result,
    downgrade_invalid_evidence,
    validate_v12_evidence_ids,
)
from backend.services.prompt_service import (
    MAX_INPUT_LENGTH,
    MAX_V12_INPUT_LENGTH,
    build_system_prompt,
    build_user_prompt,
    build_v12_chunk_system_prompt,
    build_v12_chunk_user_prompt,
    build_v12_synthesis_system_prompt,
    build_v12_synthesis_user_prompt,
    build_v12_system_prompt,
    build_v12_user_prompt,
    check_v12_input_length,
    truncate_document,
)
from backend.services.chunk_service import (
    DEFAULT_MAX_CHARS,
    calculate_total_requests,
    extract_chunk_summary,
    split_into_chunks,
)


# ============================================================
# JSON 解析工具
# ============================================================
_FENCE_PATTERN = re.compile(r"^\s*```(?:json)?\s*\n?|\n?\s*```\s*$", re.IGNORECASE | re.MULTILINE)


def _strip_code_fence(text: str) -> str:
    """去除可能的 Markdown 代码围栏。"""
    if not text:
        return ""
    # 多次去除围栏（防御性）
    for _ in range(2):
        new_text = _FENCE_PATTERN.sub("", text).strip()
        if new_text == text.strip():
            break
        text = new_text
    return text.strip()


def _extract_json_object(text: str) -> str:
    """从文本中提取第一个 JSON 对象（大括号匹配）。"""
    if not text:
        return ""
    start = text.find("{")
    if start == -1:
        return ""
    depth = 0
    in_string = False
    escape = False
    for i in range(start, len(text)):
        c = text[i]
        if in_string:
            if escape:
                escape = False
            elif c == "\\":
                escape = True
            elif c == '"':
                in_string = False
        else:
            if c == '"':
                in_string = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    return text[start:i + 1]
    return text[start:]


def parse_ai_json(content: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """解析 AI 返回的 JSON 内容。

    返回: (parsed_dict, error_message)
    """
    if not content or not isinstance(content, str):
        return None, "AI 返回内容为空。"
    cleaned = _strip_code_fence(content)
    json_str = _extract_json_object(cleaned)
    if not json_str:
        return None, "AI 返回内容中未找到 JSON 对象。"
    try:
        data = json.loads(json_str)
    except json.JSONDecodeError as exc:
        return None, f"AI 返回 JSON 解析失败: {exc.msg}"
    if not isinstance(data, dict):
        return None, "AI 返回 JSON 顶层不是对象。"
    return data, None


# ============================================================
# evidence_id 校验
# ============================================================
def validate_evidence_ids(
    ai_result: Dict[str, Any],
    evidence_list: List[Dict[str, Any]],
) -> List[str]:
    """校验 AI 结果中引用的 evidence_id 是否存在于规则提取列表。

    返回: 不存在的 evidence_id 列表（用于后续标记 requires_review）
    """
    if not isinstance(ai_result, dict) or not isinstance(evidence_list, list):
        return []
    valid_ids = set()
    for ev in evidence_list:
        if isinstance(ev, dict) and ev.get("id"):
            valid_ids.add(str(ev["id"]))

    referenced = set()
    # 递归收集所有 supporting_evidence_ids 字段
    def _collect(obj):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k == "supporting_evidence_ids" and isinstance(v, list):
                    for eid in v:
                        if eid:
                            referenced.add(str(eid))
                else:
                    _collect(v)
        elif isinstance(obj, list):
            for item in obj:
                _collect(item)
    _collect(ai_result)

    return [eid for eid in referenced if eid not in valid_ids]


# ============================================================
# 主分析函数
# ============================================================
async def analyze_with_provider(
    provider_id: str,
    model: str,
    title: str,
    content: str,
    send_scope: str,
    evidence_list: Optional[List[Dict[str, Any]]] = None,
    task_hint: str = "",
    max_input_length: int = MAX_INPUT_LENGTH,
) -> Dict[str, Any]:
    """使用指定 Provider 执行 AI 分析。

    返回结构:
    {
        "success": bool,
        "ai_analysis": dict,       # 标准化后的 10 模块结构
        "raw_content": str,        # AI 原始返回内容（用于调试，不含 Key）
        "usage": dict,             # Token 用量
        "model": str,
        "provider": str,
        "duration_ms": int,
        "send_scope": str,
        "truncated": bool,
        "error": Optional[dict],   # 失败时填充
    }

    安全约束：
    - Key 从 session_keys 获取，仅内存
    - 失败后不自动重试
    - 错误信息中不含 Key
    """
    start_time = time.time()

    # 1. 校验 Key
    api_key = session_keys.get_key(provider_id)
    if not api_key:
        return {
            "success": False,
            "ai_analysis": None,
            "raw_content": "",
            "usage": {},
            "model": model,
            "provider": provider_id,
            "duration_ms": 0,
            "send_scope": send_scope,
            "truncated": False,
            "error": {
                "error_type": "auth_failed",
                "message": f"未配置 {provider_id} 的 API Key，请先在页面输入 Key。",
                "retryable": False,
                "status_code": 401,
            },
        }

    # 2. 截断文档
    truncated_doc, was_truncated = truncate_document(content, max_input_length)

    # 3. 组装 Prompt
    system_prompt = build_system_prompt()
    user_prompt = build_user_prompt(
        document=truncated_doc,
        evidence_list=evidence_list,
        task_hint=task_hint,
        send_scope=send_scope,
    )

    # 4. 创建 Provider 并调用
    try:
        provider = get_provider(provider_id, api_key=api_key, model=model)
    except ProviderError as exc:
        return _build_failure(exc, model, provider_id, send_scope, was_truncated, start_time)

    try:
        result = await provider.analyze(system_prompt, user_prompt)
    except ProviderError as exc:
        provider.clear_key()
        return _build_failure(exc, model, provider_id, send_scope, was_truncated, start_time)
    except Exception as exc:
        provider.clear_key()
        err = ProviderError("unknown", str(exc), retryable=False)
        return _build_failure(err, model, provider_id, send_scope, was_truncated, start_time)
    finally:
        provider.clear_key()

    # 5. 解析 JSON
    raw_content = result.get("content", "")
    parsed, parse_err = parse_ai_json(raw_content)
    if parse_err:
        err = ProviderError("schema_validation_failed", parse_err, retryable=False)
        return _build_failure(err, model, provider_id, send_scope, was_truncated, start_time, usage=result.get("usage", {}))

    # 6. Schema 校验
    is_valid, errors = validate_analysis_structure(parsed)
    # 不强制失败，使用 normalize 补齐
    normalized = normalize_analysis_result(parsed, title=title, model_name=model)

    # 7. evidence_id 校验
    invalid_ids = validate_evidence_ids(normalized, evidence_list or [])
    if invalid_ids:
        # 不删除引用，但在 verification 中记录
        verification = normalized.get("verification", {})
        missing_info = verification.get("missing_info", [])
        if not isinstance(missing_info, list):
            missing_info = [missing_info] if missing_info else []
        missing_info.append(
            f"以下 evidence_id 由模型引用但未在规则证据中找到：{', '.join(invalid_ids[:10])}（已标记为模型推断）"
        )
        verification["missing_info"] = missing_info
        normalized["verification"] = verification

    duration_ms = int((time.time() - start_time) * 1000)

    return {
        "success": True,
        "ai_analysis": normalized,
        "raw_content": raw_content,
        "usage": result.get("usage", {}),
        "model": model,
        "provider": provider_id,
        "duration_ms": duration_ms,
        "send_scope": send_scope,
        "truncated": was_truncated,
        "error": None,
    }


def _build_failure(
    err: ProviderError,
    model: str,
    provider_id: str,
    send_scope: str,
    truncated: bool,
    start_time: float,
    usage: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """构造失败响应。"""
    duration_ms = int((time.time() - start_time) * 1000)
    return {
        "success": False,
        "ai_analysis": None,
        "raw_content": "",
        "usage": usage or {},
        "model": model,
        "provider": provider_id,
        "duration_ms": duration_ms,
        "send_scope": send_scope,
        "truncated": truncated,
        "error": err.to_dict(),
    }


# ============================================================
# v1.2 论文讲解分析（独立于 v1.1）
# ============================================================
from backend.schemas_v12 import (
    EVIDENCE_TYPE_MODEL_INFERENCE,
    EVIDENCE_TYPE_NEEDS_VERIFICATION,
    normalize_v12_result,
    validate_v12_structure,
)
from backend.services.evidence_service import (
    downgrade_invalid_evidence,
    validate_v12_evidence_ids,
)
from backend.services.prompt_service import (
    MAX_V12_INPUT_LENGTH,
    build_v12_system_prompt,
    build_v12_user_prompt,
    check_v12_input_length,
)


async def analyze_v12_with_provider(
    provider_id: str,
    model: str,
    parsed_document: Dict[str, Any],
    analysis_depth: str = "detailed",
) -> Dict[str, Any]:
    """v1.2 论文讲解分析。

    返回结构:
    {
        "success": bool,
        "ai_analysis": dict,        # 标准化后的 13 模块结构
        "raw_content": str,         # AI 原始返回（不含 Key）
        "usage": dict,
        "model": str,
        "provider": str,
        "duration_ms": int,
        "analysis_depth": str,
        "partial": bool,            # 是否有缺失字段
        "invalid_evidence_count": int,
        "warnings": List[str],
        "error": Optional[dict],
    }

    安全约束：
    - Key 从 session_keys 获取，仅内存
    - 失败后不自动重试
    - 不在日志/响应/错误中包含 Key
    - 不在日志中记录论文正文
    - 单次正文最大 20,000 字符，超出直接拒绝（不静默截断）
    """
    start_time = time.time()
    warnings: List[str] = []
    depth = "detailed" if analysis_depth != "brief" else "brief"

    # 1. 校验 ParsedDocument
    if not isinstance(parsed_document, dict):
        return _build_v12_failure(
            "invalid_input", "parsed_document 不是字典。", model, provider_id, depth, start_time,
        )
    if not parsed_document.get("paragraphs"):
        return _build_v12_failure(
            "empty_document", "ParsedDocument 中无段落，无法分析。",
            model, provider_id, depth, start_time,
        )

    # 2. 校验 Key
    api_key = session_keys.get_key(provider_id)
    if not api_key:
        return _build_v12_failure(
            "auth_failed", f"未配置 {provider_id} 的 API Key，请先在页面输入 Key。",
            model, provider_id, depth, start_time, status_code=401,
        )

    # 3. 构造 Prompt
    system_prompt = build_v12_system_prompt(depth)
    try:
        document_text, user_prompt = build_v12_user_prompt(parsed_document, depth)
    except Exception as exc:
        return _build_v12_failure(
            "prompt_build_failed", f"Prompt 构造失败: {type(exc).__name__}",
            model, provider_id, depth, start_time,
        )

    # 4. 长度校验：超过 20,000 字符直接拒绝
    within_limit, char_count = check_v12_input_length(document_text)
    if not within_limit:
        return _build_v12_failure(
            "input_too_long",
            f"文档正文 {char_count} 字符超过单次分析上限 {MAX_V12_INPUT_LENGTH} 字符，"
            f"需要长论文分块功能（阶段 E）支持。",
            model, provider_id, depth, start_time, status_code=413,
        )

    # 5. 创建 Provider 并调用
    try:
        provider = get_provider(provider_id, api_key=api_key, model=model)
    except ProviderError as exc:
        return _build_v12_failure(
            exc.error_type, exc.message, model, provider_id, depth, start_time,
            status_code=exc.status_code, retryable=exc.retryable,
        )

    # v1.2 detailed 模式输出 13 模块完整 JSON，需要更大输出 token 窗口
    # 否则 DeepSeek/GLM 会因 max_output_tokens 不足而截断 JSON，导致解析失败
    if depth == "detailed":
        if isinstance(provider, (DeepSeekProvider, GLMProvider)):
            provider.set_max_output_tokens(provider.V12_DETAILED_MAX_OUTPUT_TOKENS)
        else:
            provider.set_max_output_tokens(16000)
    else:
        if isinstance(provider, (DeepSeekProvider, GLMProvider)):
            provider.set_max_output_tokens(provider.V12_MAX_OUTPUT_TOKENS)
        else:
            provider.set_max_output_tokens(8000)

    try:
        result = await provider.analyze(system_prompt, user_prompt)
    except ProviderError as exc:
        provider.clear_key()
        return _build_v12_failure(
            exc.error_type, exc.message, model, provider_id, depth, start_time,
            status_code=exc.status_code, retryable=exc.retryable,
        )
    except Exception as exc:
        provider.clear_key()
        # 不暴露原始异常细节（可能含 Key 或正文片段）
        return _build_v12_failure(
            "unknown", "AI 调用失败，请稍后重试。",
            model, provider_id, depth, start_time,
        )
    finally:
        provider.clear_key()

    # 6. 解析 JSON（支持截断修复）
    raw_content = result.get("content", "")
    parsed, parse_err = parse_ai_json(raw_content)
    if parse_err:
        # 尝试截断修复：补齐缺失的右括号
        repaired, repair_err = _repair_truncated_json(raw_content)
        if repaired is not None:
            parsed = repaired
            parse_warning = (
                f"AI 返回 JSON 疑似被截断（已自动修复，可能丢失部分模块）。"
                f"原始解析错误: {parse_err}; 修复提示: {repair_err}"
            )
            warnings.append(parse_warning)
        else:
            # 修复失败：返回空结构 + partial=true（不再直接失败）
            from datetime import datetime, timezone
            generated_at = datetime.now(timezone.utc).isoformat()
            empty_result = create_empty_v12_analysis()
            empty_result["metadata"] = {
                "provider": provider_id,
                "model": model,
                "generated_at": generated_at,
                "chunked": False,
                "total_chunks": 0,
                "token_usage": result.get("usage", {}),
            }
            warnings.append(
                f"AI 返回 JSON 解析失败且无法自动修复: {parse_err}。"
                f"可能因输出 token 不足导致截断。已返回空结构。"
            )
            duration_ms = int((time.time() - start_time) * 1000)
            return {
                "success": True,
                "ai_analysis": empty_result,
                "raw_content": raw_content,
                "usage": result.get("usage", {}),
                "model": model,
                "provider": provider_id,
                "duration_ms": duration_ms,
                "analysis_depth": depth,
                "partial": True,
                "invalid_evidence_count": 0,
                "warnings": warnings,
                "error": None,
                "diagnostics": _build_v12_diagnostics(
                    parsed_document, raw_content, empty_result, warnings,
                ),
            }

    # 7. evidence_id 校验（在 normalize 之前）
    evidence_list = parsed_document.get("evidence") or []
    invalid_ids, _valid_referenced = validate_v12_evidence_ids(parsed, evidence_list)
    invalid_count = len(invalid_ids)
    if invalid_count > 0:
        # 降级：将引用了无效 evidence_id 的项标记为 needs_verification + requires_review=true
        downgrade_invalid_evidence(parsed, invalid_ids)
        warnings.append(
            f"AI 引用了 {invalid_count} 个不存在的 evidence_id（已降级为需人工核验）。"
        )

    # 8. Schema 标准化（补齐缺失字段，不伪造事实）
    from datetime import datetime, timezone
    generated_at = datetime.now(timezone.utc).isoformat()
    normalized, norm_warnings = normalize_v12_result(
        parsed,
        provider=provider_id,
        model=model,
        generated_at=generated_at,
        chunked=False,
        total_chunks=0,
        token_usage=result.get("usage", {}),
    )
    warnings.extend(norm_warnings)

    # 9. 二次校验：标准化后仍缺失字段则标记 partial
    is_valid, structure_errors = validate_v12_structure(normalized)
    if not is_valid:
        warnings.extend(structure_errors)
    partial = bool(warnings)

    duration_ms = int((time.time() - start_time) * 1000)

    return {
        "success": True,
        "ai_analysis": normalized,
        "raw_content": raw_content,
        "usage": result.get("usage", {}),
        "model": model,
        "provider": provider_id,
        "duration_ms": duration_ms,
        "analysis_depth": depth,
        "partial": partial,
        "invalid_evidence_count": invalid_count,
        "warnings": warnings,
        "error": None,
        "diagnostics": _build_v12_diagnostics(
            parsed_document, raw_content, normalized, warnings,
        ),
    }


def _build_v12_failure(
    error_type: str,
    message: str,
    model: str,
    provider_id: str,
    depth: str,
    start_time: float,
    usage: Optional[Dict[str, Any]] = None,
    status_code: int = 0,
    retryable: bool = False,
) -> Dict[str, Any]:
    """构造 v1.2 失败响应。"""
    duration_ms = int((time.time() - start_time) * 1000)
    return {
        "success": False,
        "ai_analysis": None,
        "raw_content": "",
        "usage": usage or {},
        "model": model,
        "provider": provider_id,
        "duration_ms": duration_ms,
        "analysis_depth": depth,
        "partial": False,
        "invalid_evidence_count": 0,
        "warnings": [],
        "error": {
            "error_type": error_type,
            "message": message,
            "retryable": retryable,
            "status_code": status_code,
        },
    }


# ============================================================
# v1.2 分块分析（阶段 E）
# ============================================================

async def analyze_chunked_with_provider(
    provider_id: str,
    model: str,
    parsed_document: Dict[str, Any],
    analysis_depth: str = "detailed",
    max_chars: int = DEFAULT_MAX_CHARS,
) -> Dict[str, Any]:
    """长论文分块分析主函数。

    流程：
    1. 将 ParsedDocument 分块
    2. 逐块调用 AI 分析（顺序执行，不并发）
    3. 提取各块结构化摘要
    4. 调用综合 AI 生成最终结果
    5. 校验 evidence_id 并降级无效引用
    6. 标准化返回

    返回：
    {
        "success": bool,
        "ai_analysis": dict,        # 综合后的 13 模块
        "chunk_results": [...],     # 各块结果（含成功/失败状态）
        "chunk_summaries": [...],   # 各块摘要
        "skipped_chunks": [int],    # 跳过的块索引
        "total_chunks": int,
        "total_requests": int,
        "usage": dict,
        "model": str,
        "provider": str,
        "duration_ms": int,
        "analysis_depth": str,
        "partial": bool,
        "invalid_evidence_count": int,
        "warnings": List[str],
        "error": Optional[dict],
    }
    """
    start_time = time.time()
    warnings: List[str] = []
    depth = "detailed" if analysis_depth != "brief" else "brief"
    total_usage: Dict[str, int] = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}

    # 1. 校验 ParsedDocument
    if not isinstance(parsed_document, dict):
        return _build_chunked_failure(
            "invalid_input", "parsed_document 不是字典。", model, provider_id, depth, start_time, 0, 0,
        )
    valid_doc, doc_err = validate_parsed_document(parsed_document)
    if not valid_doc:
        return _build_chunked_failure(
            "invalid_input", f"parsed_document 无效: {doc_err}", model, provider_id, depth, start_time, 0, 0,
        )

    # 2. 校验 Key
    pid = (provider_id or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return _build_chunked_failure(
            "invalid_provider", f"不支持的 Provider: {provider_id}", model, provider_id, depth, start_time, 0, 0,
        )
    api_key = session_keys.get_key(pid)
    if not api_key:
        return _build_chunked_failure(
            "missing_key", f"未配置 {pid} 的 API Key，请先设置 Key", model, provider_id, depth, start_time, 0, 0,
        )

    # 3. 分块
    chunks = split_into_chunks(parsed_document, max_chars=max_chars)
    total_chunks = len(chunks)
    if total_chunks == 0:
        return _build_chunked_failure(
            "empty_document", "文档正文为空，无法进行 AI 分析。", model, provider_id, depth, start_time, 0, 0,
        )

    # 4. 创建 Provider
    try:
        provider = get_provider(pid, api_key=api_key, model=model)
    except ProviderError as exc:
        return _build_chunked_failure(
            exc.error_type, exc.message, model, provider_id, depth, start_time,
            total_chunks, calculate_total_requests(total_chunks),
            status_code=getattr(exc, "status_code", 0), retryable=exc.retryable,
        )

    # 5. 逐块分析
    chunk_results: List[Dict[str, Any]] = []
    chunk_summaries: List[Dict[str, Any]] = []
    skipped_chunks: List[int] = []

    for chunk in chunks:
        chunk_idx = chunk.get("chunk_index", 0)
        chunk_text, chunk_prompt = build_v12_chunk_user_prompt(
            chunk, total_chunks, depth
        )

        try:
            sys_prompt = build_v12_chunk_system_prompt()
            result = await provider.analyze(sys_prompt, chunk_prompt)
            content = result.get("content", "")
            usage = result.get("usage") or {}
            total_usage["prompt_tokens"] += usage.get("prompt_tokens", 0)
            total_usage["completion_tokens"] += usage.get("completion_tokens", 0)
            total_usage["total_tokens"] += usage.get("total_tokens", 0)

            # 解析 JSON
            ai_data = parse_ai_json_v12(content)
            if ai_data is None:
                chunk_results.append({
                    "chunk_index": chunk_idx,
                    "success": False,
                    "error_type": "invalid_json",
                    "error_message": "AI 返回无法解析为 JSON。",
                    "raw_content": content[:500],
                })
                skipped_chunks.append(chunk_idx)
                warnings.append(f"块 {chunk_idx} JSON 解析失败，已跳过。")
                continue

            # 标准化（用于提取摘要）
            normalized, norm_warns = normalize_v12_result(
                ai_data, provider=pid, model=model,
                chunked=True,
            )
            # 校验本块 evidence_id
            valid_evids = set(chunk.get("evidence_ids") or [])
            invalid_ids, _ = validate_v12_evidence_ids(normalized, valid_evids)
            if invalid_ids:
                normalized = downgrade_invalid_evidence(normalized, invalid_ids)
                warnings.append(f"块 {chunk_idx} 有 {len(invalid_ids)} 条无效 evidence 引用。")

            # 保存块结果
            chunk_results.append({
                "chunk_index": chunk_idx,
                "success": True,
                "ai_analysis": normalized,
                "raw_content": content[:200],
                "section_titles": chunk.get("section_titles", []),
                "char_count": chunk.get("char_count", 0),
            })

            # 提取摘要
            summary = extract_chunk_summary(normalized)
            summary["chunk_index"] = chunk_idx
            summary["section_titles"] = chunk.get("section_titles", [])
            chunk_summaries.append(summary)

        except ProviderError as exc:
            chunk_results.append({
                "chunk_index": chunk_idx,
                "success": False,
                "error_type": exc.error_type,
                "error_message": exc.message,
                "raw_content": "",
            })
            skipped_chunks.append(chunk_idx)
            warnings.append(f"块 {chunk_idx} 分析失败 ({exc.error_type})，已跳过。")
            continue
        except Exception:
            chunk_results.append({
                "chunk_index": chunk_idx,
                "success": False,
                "error_type": "unknown",
                "error_message": "未知错误",
                "raw_content": "",
            })
            skipped_chunks.append(chunk_idx)
            warnings.append(f"块 {chunk_idx} 未知错误，已跳过。")
            continue

    # 6. 综合分析（若有至少一个成功块）
    success_count = len(chunk_summaries)
    if success_count == 0:
        try:
            provider.clear_key()
        except Exception:
            pass
        return {
            "success": False,
            "ai_analysis": None,
            "chunk_results": chunk_results,
            "chunk_summaries": [],
            "skipped_chunks": skipped_chunks,
            "total_chunks": total_chunks,
            "total_requests": total_chunks + 1,
            "usage": total_usage,
            "model": model,
            "provider": pid,
            "duration_ms": int((time.time() - start_time) * 1000),
            "analysis_depth": depth,
            "partial": False,
            "invalid_evidence_count": 0,
            "warnings": warnings + ["所有分块均失败，无法生成综合结果。"],
            "error": {
                "error_type": "all_chunks_failed",
                "message": "所有分块均失败，无法生成综合结果。",
                "retryable": True,
                "status_code": 0,
            },
        }

    # 构造综合请求
    all_evidence = parsed_document.get("evidence") or []
    synthesis_text, synthesis_prompt = build_v12_synthesis_user_prompt(
        chunk_summaries, all_evidence, skipped_chunks, depth,
    )

    final_result: Dict[str, Any] = {}
    synthesis_success = False

    try:
        sys_prompt = build_v12_synthesis_system_prompt()
        syn_result = await provider.analyze(sys_prompt, synthesis_prompt)
        syn_content = syn_result.get("content", "")
        syn_usage = syn_result.get("usage") or {}
        total_usage["prompt_tokens"] += syn_usage.get("prompt_tokens", 0)
        total_usage["completion_tokens"] += syn_usage.get("completion_tokens", 0)
        total_usage["total_tokens"] += syn_usage.get("total_tokens", 0)

        ai_data = parse_ai_json_v12(syn_content)
        if ai_data is not None:
            # 标准化
            final_result, norm_warns = normalize_v12_result(
                ai_data, provider=pid, model=model,
                chunked=True,
                total_chunks=total_chunks,
                token_usage=syn_usage,
            )
            warnings.extend(norm_warns)

            # 校验全局 evidence_id
            valid_evids = {e.get("evidence_id", "") for e in all_evidence}
            invalid_ids, _ = validate_v12_evidence_ids(final_result, valid_evids)
            invalid_count = len(invalid_ids)
            if invalid_ids:
                final_result = downgrade_invalid_evidence(final_result, invalid_ids)
                warnings.append(f"综合结果有 {invalid_count} 条无效 evidence 引用，已降级。")

            synthesis_success = True
        else:
            warnings.append("综合结果 JSON 解析失败，返回空结构。")
            final_result = create_empty_v12_analysis()
            partial = True
            invalid_count = 0

    except ProviderError as exc:
        warnings.append(f"综合分析失败: {exc.error_type}")
        final_result = create_empty_v12_analysis()
        partial = True
        invalid_count = 0
    except Exception:
        warnings.append("综合分析未知错误。")
        final_result = create_empty_v12_analysis()
        partial = True
        invalid_count = 0

    # 清理
    try:
        provider.clear_key()
    except Exception:
        pass

    duration_ms = int((time.time() - start_time) * 1000)

    return {
        "success": synthesis_success,
        "ai_analysis": final_result,
        "chunk_results": chunk_results,
        "chunk_summaries": chunk_summaries,
        "skipped_chunks": skipped_chunks,
        "total_chunks": total_chunks,
        "total_requests": total_chunks + 1,
        "usage": total_usage,
        "model": model,
        "provider": pid,
        "duration_ms": duration_ms,
        "analysis_depth": depth,
        "partial": (not synthesis_success) or len(skipped_chunks) > 0,
        "invalid_evidence_count": invalid_count if synthesis_success else 0,
        "warnings": warnings,
        "error": None if synthesis_success else {
            "error_type": "synthesis_failed",
            "message": "综合分析失败，返回空结构。",
            "retryable": True,
            "status_code": 0,
        },
    }


def parse_ai_json_v12(content: str) -> Optional[Dict[str, Any]]:
    """解析 v1.2 AI 返回的 JSON。

    改进：先用 _extract_json_object 提取首个 JSON 对象（可处理模型在 JSON 前后加解释文本的情况），
    再尝试 json.loads。若失败，调用 _repair_truncated_json 尝试修复截断。
    """
    if not content:
        return None
    cleaned = _strip_code_fence(content)
    json_str = _extract_json_object(cleaned)
    if not json_str:
        return None
    try:
        data = json.loads(json_str)
        if isinstance(data, dict):
            return data
        return None
    except (json.JSONDecodeError, ValueError):
        pass
    # 尝试修复截断
    repaired, _ = _repair_truncated_json(content)
    return repaired


def _repair_truncated_json(content: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """尝试修复被截断的 JSON。

    策略：提取首个 `{` 之后的内容，逐步补齐未闭合的字符串、括号。
    不能伪造内容，只补结构。修复后若仍包含合法 JSON 对象则返回。

    返回: (repaired_dict_or_None, message)
    """
    if not content:
        return None, "内容为空"

    cleaned = _strip_code_fence(content)
    start = cleaned.find("{")
    if start == -1:
        return None, "未找到 JSON 起始符 '{'"

    # 取从第一个 { 到末尾的内容
    fragment = cleaned[start:]

    # 状态机：跟踪字符串/转义/括号深度
    in_string = False
    escape = False
    brace_depth = 0      # {}
    bracket_depth = 0    # []
    last_complete_pos = -1  # 最后一次 } 闭合的位置

    for i, c in enumerate(fragment):
        if in_string:
            if escape:
                escape = False
            elif c == "\\":
                escape = True
            elif c == '"':
                in_string = False
        else:
            if c == '"':
                in_string = True
            elif c == "{":
                brace_depth += 1
            elif c == "}":
                brace_depth -= 1
                if brace_depth == 0 and bracket_depth == 0:
                    last_complete_pos = i
            elif c == "[":
                bracket_depth += 1
            elif c == "]":
                bracket_depth -= 1

    # 如果整体已平衡，直接尝试解析
    if brace_depth == 0 and bracket_depth == 0 and not in_string:
        try:
            data = json.loads(fragment)
            if isinstance(data, dict):
                return data, "原样解析成功"
        except (json.JSONDecodeError, ValueError):
            pass

    # 如果存在完整的顶层对象（last_complete_pos >= 0），截取到该位置
    if last_complete_pos >= 0:
        sub = fragment[: last_complete_pos + 1]
        try:
            data = json.loads(sub)
            if isinstance(data, dict):
                return data, f"截取到第 {last_complete_pos + 1} 字符处的完整 JSON 对象"
        except (json.JSONDecodeError, ValueError):
            pass

    # 截断修复：如果当前在字符串中，先关闭字符串
    repaired = fragment
    if in_string:
        repaired += '"'

    # 关闭未闭合的方括号
    repaired += "]" * max(0, bracket_depth)
    # 关闭未闭合的大括号
    repaired += "}" * max(0, brace_depth)

    try:
        data = json.loads(repaired)
        if isinstance(data, dict):
            return data, f"已补齐 {brace_depth} 个 }} 和 {bracket_depth} 个 ]"
    except (json.JSONDecodeError, ValueError) as exc:
        return None, f"修复失败: {exc}"


def _build_v12_diagnostics(
    parsed_document: Dict[str, Any],
    raw_content: str,
    normalized: Dict[str, Any],
    warnings: List[str],
) -> Dict[str, Any]:
    """构造不敏感的诊断元信息。

    严格约束：不包含 API Key、完整论文原文、完整模型响应、本地路径、System Prompt。
    仅暴露脱敏后的统计与字段列表，便于排查"结果全部缺失"类问题。
    """
    paragraphs = parsed_document.get("paragraphs") or []
    evidence = parsed_document.get("evidence") or []
    sections = parsed_document.get("sections") or []

    # 第一段前 80 字符的脱敏预览（仅用于确认正文已传入）
    first_para_preview = ""
    if paragraphs and isinstance(paragraphs[0], dict):
        first_text = paragraphs[0].get("text") or ""
        first_para_preview = first_text[:80]

    # 原始响应的顶层字段列表（不包含内容）
    raw_top_keys: List[str] = []
    try:
        cleaned = _strip_code_fence(raw_content)
        json_str = _extract_json_object(cleaned)
        if json_str:
            peek = json.loads(json_str)
            if isinstance(peek, dict):
                raw_top_keys = list(peek.keys())
    except Exception:
        pass

    # 标准化后缺失的顶层字段
    from backend.schemas_v12 import V12_TOP_LEVEL_KEYS, MISSING_INFO_TEXT_V12
    missing_top_level_keys: List[str] = []
    for key in V12_TOP_LEVEL_KEYS:
        if key == "metadata":
            continue
        module = normalized.get(key) if isinstance(normalized, dict) else None
        if not isinstance(module, dict):
            missing_top_level_keys.append(key)
            continue
        # 判定该模块是否整体为占位
        all_placeholder = True
        for v in module.values():
            if isinstance(v, str) and v and v != MISSING_INFO_TEXT_V12:
                all_placeholder = False
                break
            if isinstance(v, list) and v:
                all_placeholder = False
                break
            if isinstance(v, bool) and v:
                all_placeholder = False
                break
        if all_placeholder:
            missing_top_level_keys.append(key)

    # 字段名列表（不含值）
    field_names: List[str] = []
    if isinstance(normalized, dict):
        for k, v in normalized.items():
            if isinstance(v, dict):
                field_names.append(f"{k}:[{','.join(list(v.keys())[:8])}]")
            else:
                field_names.append(k)

    return {
        "input_total_chars": int(parsed_document.get("total_chars", 0) or 0),
        "paragraph_count": len(paragraphs),
        "evidence_count": len(evidence),
        "raw_response_chars": len(raw_content or ""),
        "raw_top_level_keys": raw_top_keys,
        "missing_top_level_keys": missing_top_level_keys,
        "partial": bool(warnings),
        "warning_count": len(warnings),
    }


def _build_chunked_failure(
    error_type: str,
    message: str,
    model: str,
    provider_id: str,
    depth: str,
    start_time: float,
    total_chunks: int,
    total_requests: int,
    usage: Optional[Dict[str, Any]] = None,
    status_code: int = 0,
    retryable: bool = False,
) -> Dict[str, Any]:
    """构造分块分析失败响应。"""
    duration_ms = int((time.time() - start_time) * 1000)
    return {
        "success": False,
        "ai_analysis": None,
        "chunk_results": [],
        "chunk_summaries": [],
        "skipped_chunks": [],
        "total_chunks": total_chunks,
        "total_requests": total_requests,
        "usage": usage or {},
        "model": model,
        "provider": provider_id,
        "duration_ms": duration_ms,
        "analysis_depth": depth,
        "partial": False,
        "invalid_evidence_count": 0,
        "warnings": [],
        "error": {
            "error_type": error_type,
            "message": message,
            "retryable": retryable,
            "status_code": status_code,
        },
    }
