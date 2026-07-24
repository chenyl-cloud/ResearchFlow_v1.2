# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 Schema 定义。

包含两部分：
1. ParsedDocument 数据结构（Section / Paragraph / Evidence / PreprocessCandidates）
2. v1.2 论文讲解输出 Schema（13 大顶层字段）

设计原则：
- 与 v1.1 schemas.py 完全独立，互不影响
- 缺失信息统一占位文本，不伪造事实
- 所有动态文本转为字符串
- 不包含任何 API Key 或敏感信息
- evidence_id 格式：P{段落号}-S{句子号}（如 P3-S2）
- section_id 格式：S1、S2……
- 模型推断必须标记 requires_review=true、evidence_type=model_inference
"""

from __future__ import annotations

import json
from typing import Any, Dict, List, Optional, Tuple

# ============================================================
# 缺失信息占位文本（v1.2 独立于 v1.1）
# ============================================================
MISSING_INFO_TEXT_V12: str = "论文未提供该信息，需结合原文核验。"

# evidence_type 取值
EVIDENCE_TYPE_DIRECT_EXTRACT: str = "direct_extract"
EVIDENCE_TYPE_MODEL_INFERENCE: str = "model_inference"
EVIDENCE_TYPE_GENERAL_SUGGESTION: str = "general_suggestion"
EVIDENCE_TYPE_NEEDS_VERIFICATION: str = "needs_verification"

# ============================================================
# ParsedDocument 数据结构（使用字典表示，便于 JSON 序列化）
# ============================================================
# ParsedDocument = {
#     "source_type": "pdf" | "docx" | "txt" | "md" | "paste",
#     "filename": str,
#     "total_chars": int,
#     "total_pages": Optional[int],          # 仅 PDF
#     "sections": List[Section],
#     "paragraphs": List[Paragraph],
#     "evidence": List[Evidence],
#     "preprocess_candidates": PreprocessCandidates,
#     "warnings": List[str],
#     "metadata": Dict[str, Any],
# }
#
# Section = {
#     "section_id": "S1",
#     "title": str,
#     "section_type": "abstract"|"introduction"|"method"|"experiment"|
#                     "result"|"conclusion"|"other",
#     "start_paragraph_index": int,
#     "end_paragraph_index": int,
#     "page_range": Optional[Tuple[int, int]],  # 仅 PDF
# }
#
# Paragraph = {
#     "paragraph_id": "P1",
#     "section_id": "S1",
#     "text": str,
#     "page_num": Optional[int],  # 仅 PDF
#     "char_count": int,
# }
#
# Evidence = {
#     "evidence_id": "P3-S2",
#     "paragraph_id": "P3",
#     "sentence_index": 2,
#     "section_id": "S2",
#     "text": str,
#     "page_num": Optional[int],
#     "char_range": [start, end],  # 在段落文本中的偏移
# }
#
# PreprocessCandidates = {
#     "parameters": [{"name", "value", "evidence_id", "candidate": True}],
#     "metrics": [{"name", "value", "evidence_id", "candidate": True}],
#     "terms": [{"english_term", "chinese_name", "evidence_id", "candidate": True}],
# }


# ============================================================
# v1.2 输出 Schema：13 大顶层字段
# ============================================================
V12_TOP_LEVEL_KEYS: Tuple[str, ...] = (
    "summaries",
    "research_context",
    "input_output",
    "method_explanation",
    "term_classroom",
    "experimental_setup",
    "experiments",
    "contributions",
    "limitations",
    "reproduction",
    "learning_guide",
    "evidence_map",
    "metadata",
)

# 各顶层字段必需的子字段
V12_MODULE_FIELDS: Dict[str, Tuple[str, ...]] = {
    "summaries": ("one_sentence", "brief", "detailed"),
    "research_context": ("background", "problem", "objective", "supporting_evidence_ids"),
    "input_output": ("inputs", "outputs", "training_phase", "inference_phase"),
    "method_explanation": ("modules", "causal_chain", "flow_steps"),
    "term_classroom": ("terms",),
    "experimental_setup": ("parameters", "datasets", "metrics"),
    "experiments": ("baselines", "ablation_studies", "main_results",
                    "supports_conclusion", "support_reasoning"),
    "contributions": ("author_declared", "model_inferred"),
    "limitations": ("author_acknowledged", "model_inferred"),
    "reproduction": ("conditions", "difficulties", "minimal_roadmap"),
    "learning_guide": ("prerequisites", "next_steps"),
    "evidence_map": ("key_conclusions",),
    "metadata": ("provider", "model", "generated_at", "chunked",
                 "total_chunks", "token_usage"),
}

# 列表项必需字段
V12_LIST_ITEM_FIELDS: Dict[str, Tuple[str, ...]] = {
    "input_output.inputs": ("name", "type", "description"),
    "input_output.outputs": ("name", "type", "description"),
    "method_explanation.modules": ("name", "purpose", "input", "output", "detail"),
    "method_explanation.flow_steps": ("step_id", "name", "detail", "evidence_id",
                                       "evidence_type", "requires_review"),
    "term_classroom.terms": ("english_term", "chinese_name", "plain_explanation",
                              "formal_definition", "role_in_paper",
                              "prerequisites", "similar_concepts", "evidence_id",
                              "evidence_type", "requires_review"),
    "experimental_setup.parameters": ("name", "value", "note", "evidence_id",
                                       "evidence_type", "requires_review"),
    "experimental_setup.datasets": ("name", "description", "scale", "evidence_id",
                                     "evidence_type", "requires_review"),
    "experimental_setup.metrics": ("name", "description", "evidence_id",
                                    "evidence_type", "requires_review"),
    "experiments.baselines": ("name", "description", "evidence_id",
                               "evidence_type", "requires_review"),
    "experiments.ablation_studies": ("name", "finding", "evidence_id",
                                      "evidence_type", "requires_review"),
    "experiments.main_results": ("metric", "value", "comparison", "evidence_id",
                                  "evidence_type", "requires_review"),
    "contributions.author_declared": ("claim", "evidence_id", "evidence_type",
                                       "requires_review"),
    "contributions.model_inferred": ("claim", "reasoning",
                                      "evidence_type", "requires_review"),
    "limitations.author_acknowledged": ("claim", "evidence_id", "evidence_type",
                                         "requires_review"),
    "limitations.model_inferred": ("claim", "reasoning",
                                    "evidence_type", "requires_review"),
    "reproduction.minimal_roadmap": ("phase", "duration", "tasks"),
    "evidence_map.key_conclusions": ("conclusion", "evidence_ids", "page_nums"),
}


# ============================================================
# 类型辅助函数（v1.2 独立实现，避免依赖 v1.1）
# ============================================================
def safe_string_v12(value: Any) -> str:
    """将任意值安全转为字符串，None/空返回占位文本。"""
    if value is None:
        return MISSING_INFO_TEXT_V12
    if isinstance(value, str):
        return value if value.strip() else MISSING_INFO_TEXT_V12
    if isinstance(value, (list, dict)):
        if not value:
            return MISSING_INFO_TEXT_V12
        try:
            return json.dumps(value, ensure_ascii=False)
        except (TypeError, ValueError):
            return str(value)
    if isinstance(value, (int, float, bool)):
        return str(value)
    return str(value)


def safe_string_list_v12(value: Any) -> List[str]:
    """将任意值安全转为字符串列表。"""
    if value is None:
        return []
    if isinstance(value, str):
        stripped = value.strip()
        return [stripped] if stripped else []
    if isinstance(value, list):
        result = []
        for item in value:
            if isinstance(item, str):
                s = item.strip()
                if s:
                    result.append(s)
            elif item is not None:
                result.append(str(item))
        return result
    return [str(value)]


def safe_dict_list_v12(value: Any, item_keys: Tuple[str, ...]) -> List[Dict[str, Any]]:
    """确保 value 是字典列表，每项包含所有必需 key（缺失补占位）。

    兼容性转换：
    - 字符串 → 单项字典列表（字符串填入第一个 key，通常是 name/claim/conclusion）
    - 字典 → 直接处理
    - 列表 → 逐项处理
    - 其他 → 空列表

    特殊字段类型修正：
    - requires_review 必须始终是布尔值（缺失时 false，非布尔值强制转 bool）
    - evidence_type 缺失时设为 needs_verification（不能填"论文未提供"字符串）
    """
    if value is None:
        return []
    # 字符串 → 单项字典（填入第一个字段，通常是 name/claim/conclusion）
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return []
        first_key = item_keys[0] if item_keys else "name"
        new_item = dict.fromkeys(item_keys, MISSING_INFO_TEXT_V12)
        new_item[first_key] = stripped
        _fix_special_field_types(new_item)
        return [new_item]
    if not isinstance(value, list):
        return []
    result = []
    for item in value:
        if not isinstance(item, dict):
            # 列表中的非字典项（如字符串）→ 转为单项字典
            if isinstance(item, str) and item.strip():
                first_key = item_keys[0] if item_keys else "name"
                new_item = dict.fromkeys(item_keys, MISSING_INFO_TEXT_V12)
                new_item[first_key] = item.strip()
                _fix_special_field_types(new_item)
                result.append(new_item)
            continue
        new_item = {}
        for k in item_keys:
            if k not in item or item[k] is None:
                new_item[k] = MISSING_INFO_TEXT_V12
            elif isinstance(item[k], str):
                new_item[k] = item[k]
            elif isinstance(item[k], list):
                new_item[k] = item[k]
            elif isinstance(item[k], bool):
                new_item[k] = item[k]
            elif isinstance(item[k], (int, float)):
                new_item[k] = item[k]
            else:
                new_item[k] = safe_string_v12(item[k])
        _fix_special_field_types(new_item)
        result.append(new_item)
    return result


def _fix_special_field_types(item: Dict[str, Any]) -> None:
    """修正 requires_review 和 evidence_type 的类型。

    requires_review 必须始终是布尔值：
    - 缺失或字符串占位 → false
    - model_inference/needs_verification 时 true
    - direct_extract 且证据有效时 false

    evidence_type 不能填"论文未提供"字符串：
    - 有有效 evidence_id 的原文提取项 → direct_extract
    - 无法判断时 → needs_verification
    """
    # 修正 requires_review：必须为布尔值
    rr = item.get("requires_review")
    if rr is None or rr == MISSING_INFO_TEXT_V12 or not isinstance(rr, bool):
        item["requires_review"] = False
    else:
        item["requires_review"] = bool(rr)

    # 修正 evidence_type：不能是占位字符串
    et = item.get("evidence_type")
    if et is None or et == MISSING_INFO_TEXT_V12 or (isinstance(et, str) and not et.strip()):
        # 有有效 evidence_id → direct_extract；否则 needs_verification
        eid = item.get("evidence_id")
        if eid and eid != MISSING_INFO_TEXT_V12 and isinstance(eid, str) and eid.strip():
            item["evidence_type"] = EVIDENCE_TYPE_DIRECT_EXTRACT
        else:
            item["evidence_type"] = EVIDENCE_TYPE_NEEDS_VERIFICATION


# ============================================================
# v1.2 字段名兼容映射表
# ============================================================
# 处理 DeepSeek/GLM 可能返回的变体字段名
# 不能伪造信息，只是把同义字段名映射到标准字段名
V12_FIELD_ALIASES: Dict[str, Dict[str, str]] = {
    # input_output 模块：单复数 + 简写
    "input_output": {
        "input": "inputs",          # 单数 → 复数
        "output": "outputs",
        "training": "training_phase",
        "inference": "inference_phase",
        "training_stage": "training_phase",
        "inference_stage": "inference_phase",
    },
    # 顶层模块名变体（model 可能返回旧 schema 名）
}

# 顶层模块名变体（如果 AI 返回这些键，复制到标准键）
V12_TOP_LEVEL_ALIASES: Dict[str, str] = {
    "methodology": "method_explanation",
    "method": "method_explanation",
    "methods": "method_explanation",
    "terminology": "term_classroom",
    "terms": "term_classroom",
    "experiment_setup": "experimental_setup",
    "experiment": "experiments",
    "result": "experiments",
    "results": "experiments",
    "contribution": "contributions",
    "limitation": "limitations",
    "reproduction_roadmap": "reproduction",
    "learning": "learning_guide",
    "evidence": "evidence_map",
    "summary": "summaries",
    "context": "research_context",
    "background": "research_context",
}


def _apply_field_aliases(data: Dict[str, Any]) -> List[str]:
    """对 AI 返回的数据应用字段名兼容映射。

    修改 data in-place，返回应用的映射列表（用于诊断）。
    不覆盖已存在的标准字段。
    """
    applied: List[str] = []

    # 1. 顶层模块名变体
    for alias, canonical in V12_TOP_LEVEL_ALIASES.items():
        if alias in data and canonical not in data:
            data[canonical] = data.pop(alias)
            applied.append(f"top:{alias}->{canonical}")
        elif alias in data and canonical in data:
            # 标准字段已存在，丢弃别名
            data.pop(alias, None)

    # 2. 模块内子字段名变体
    for module_name, alias_map in V12_FIELD_ALIASES.items():
        module = data.get(module_name)
        if not isinstance(module, dict):
            continue
        for alias, canonical in alias_map.items():
            if alias in module and canonical not in module:
                module[canonical] = module.pop(alias)
                applied.append(f"{module_name}.{alias}->{canonical}")
            elif alias in module and canonical in module:
                module.pop(alias, None)

    return applied


# ============================================================
# 创建空 v1.2 输出结构
# ============================================================
def create_empty_v12_analysis() -> Dict[str, Any]:
    """创建包含全部 13 顶层字段的空结构。"""
    return {
        "summaries": {
            "one_sentence": MISSING_INFO_TEXT_V12,
            "brief": MISSING_INFO_TEXT_V12,
            "detailed": MISSING_INFO_TEXT_V12,
        },
        "research_context": {
            "background": MISSING_INFO_TEXT_V12,
            "problem": MISSING_INFO_TEXT_V12,
            "objective": MISSING_INFO_TEXT_V12,
            "supporting_evidence_ids": [],
        },
        "input_output": {
            "inputs": [],
            "outputs": [],
            "training_phase": MISSING_INFO_TEXT_V12,
            "inference_phase": MISSING_INFO_TEXT_V12,
        },
        "method_explanation": {
            "modules": [],
            "causal_chain": [],
            "flow_steps": [],
        },
        "term_classroom": {
            "terms": [],
        },
        "experimental_setup": {
            "parameters": [],
            "datasets": [],
            "metrics": [],
        },
        "experiments": {
            "baselines": [],
            "ablation_studies": [],
            "main_results": [],
            "supports_conclusion": False,
            "support_reasoning": MISSING_INFO_TEXT_V12,
        },
        "contributions": {
            "author_declared": [],
            "model_inferred": [],
        },
        "limitations": {
            "author_acknowledged": [],
            "model_inferred": [],
        },
        "reproduction": {
            "conditions": [],
            "difficulties": [],
            "minimal_roadmap": [],
        },
        "learning_guide": {
            "prerequisites": [],
            "next_steps": [],
        },
        "evidence_map": {
            "key_conclusions": [],
        },
        "metadata": {
            "provider": "",
            "model": "",
            "generated_at": "",
            "chunked": False,
            "total_chunks": 0,
            "token_usage": {
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "total_tokens": 0,
            },
        },
    }


# ============================================================
# 校验函数
# ============================================================
def validate_v12_structure(data: Any) -> Tuple[bool, List[str]]:
    """校验 v1.2 输出结构。

    返回 (is_valid, errors)
    errors 为空表示通过。
    """
    errors: List[str] = []
    if not isinstance(data, dict):
        return False, ["v1.2 结果不是字典类型。"]

    for key in V12_TOP_LEVEL_KEYS:
        if key not in data:
            errors.append(f"缺失顶层字段: {key}")

    if errors:
        return False, errors

    for module_name, required_fields in V12_MODULE_FIELDS.items():
        module = data.get(module_name)
        if not isinstance(module, dict):
            errors.append(f"模块 {module_name} 不是字典类型。")
            continue
        for field in required_fields:
            if field not in module:
                errors.append(f"模块 {module_name} 缺失字段: {field}")

    # 检查列表项字段
    for path, item_keys in V12_LIST_ITEM_FIELDS.items():
        parts = path.split(".")
        obj = data
        for p in parts[:-1]:
            obj = obj.get(p, {}) if isinstance(obj, dict) else {}
        field_name = parts[-1]
        items = obj.get(field_name) if isinstance(obj, dict) else None
        if items is not None and isinstance(items, list):
            for i, item in enumerate(items):
                if isinstance(item, dict):
                    for k in item_keys:
                        if k not in item:
                            errors.append(f"{path}[{i}] 缺失字段: {k}")

    return (len(errors) == 0), errors


# ============================================================
# 标准化函数：补齐缺失字段，不伪造事实
# ============================================================
def normalize_v12_result(
    data: Any,
    provider: str = "",
    model: str = "",
    generated_at: str = "",
    chunked: bool = False,
    total_chunks: int = 0,
    token_usage: Optional[Dict[str, Any]] = None,
) -> Tuple[Dict[str, Any], List[str]]:
    """将模型返回的 JSON 标准化为完整 13 模块结构。

    返回 (normalized_result, warnings)
    - 缺失模块和字段补占位
    - 不伪造事实
    - metadata 写入 provider/model/generated_at/chunked/total_chunks/token_usage
    - warnings 记录缺失字段，便于上层标注 partial=true
    """
    warnings: List[str] = []
    if not isinstance(data, dict):
        warnings.append("AI 返回不是 JSON 对象，已用空结构填充。")
        data = {}

    # 应用字段名兼容映射（input→inputs、training→training_phase、methodology→method_explanation 等）
    # 必须在计算 missing_top 之前执行，否则别名键会被误判为缺失
    alias_applied = _apply_field_aliases(data)
    if alias_applied:
        warnings.append(
            "字段名兼容映射已应用（不伪造信息，仅同义字段名归一）：" + ", ".join(alias_applied)
        )

    # 检查缺失的顶层字段，补齐时记录警告
    missing_top = [k for k in V12_TOP_LEVEL_KEYS if k not in data]
    for k in missing_top:
        warnings.append(f"AI 返回缺失顶层字段 {k}，已用占位填充。")

    result = create_empty_v12_analysis()

    # --- summaries ---
    summaries = data.get("summaries", {})
    if not isinstance(summaries, dict):
        summaries = {}
        warnings.append("summaries 不是对象，已用占位填充。")
    result["summaries"]["one_sentence"] = safe_string_v12(summaries.get("one_sentence"))
    result["summaries"]["brief"] = safe_string_v12(summaries.get("brief"))
    result["summaries"]["detailed"] = safe_string_v12(summaries.get("detailed"))

    # --- research_context ---
    rc = data.get("research_context", {})
    if not isinstance(rc, dict):
        rc = {}
        warnings.append("research_context 不是对象，已用占位填充。")
    result["research_context"]["background"] = safe_string_v12(rc.get("background"))
    result["research_context"]["problem"] = safe_string_v12(rc.get("problem"))
    result["research_context"]["objective"] = safe_string_v12(rc.get("objective"))
    sev = rc.get("supporting_evidence_ids")
    result["research_context"]["supporting_evidence_ids"] = (
        [str(x) for x in sev if x] if isinstance(sev, list) else []
    )

    # --- input_output ---
    io = data.get("input_output", {})
    if not isinstance(io, dict):
        io = {}
        warnings.append("input_output 不是对象，已用占位填充。")
    result["input_output"]["inputs"] = safe_dict_list_v12(
        io.get("inputs"), V12_LIST_ITEM_FIELDS["input_output.inputs"]
    )
    result["input_output"]["outputs"] = safe_dict_list_v12(
        io.get("outputs"), V12_LIST_ITEM_FIELDS["input_output.outputs"]
    )
    result["input_output"]["training_phase"] = safe_string_v12(io.get("training_phase"))
    result["input_output"]["inference_phase"] = safe_string_v12(io.get("inference_phase"))

    # --- method_explanation ---
    me = data.get("method_explanation", {})
    if not isinstance(me, dict):
        me = {}
        warnings.append("method_explanation 不是对象，已用占位填充。")
    result["method_explanation"]["modules"] = safe_dict_list_v12(
        me.get("modules"), V12_LIST_ITEM_FIELDS["method_explanation.modules"]
    )
    result["method_explanation"]["causal_chain"] = safe_string_list_v12(me.get("causal_chain"))
    result["method_explanation"]["flow_steps"] = safe_dict_list_v12(
        me.get("flow_steps"), V12_LIST_ITEM_FIELDS["method_explanation.flow_steps"]
    )

    # --- term_classroom ---
    tc = data.get("term_classroom", {})
    if not isinstance(tc, dict):
        tc = {}
        warnings.append("term_classroom 不是对象，已用占位填充。")
    result["term_classroom"]["terms"] = safe_dict_list_v12(
        tc.get("terms"), V12_LIST_ITEM_FIELDS["term_classroom.terms"]
    )

    # --- experimental_setup ---
    es = data.get("experimental_setup", {})
    if not isinstance(es, dict):
        es = {}
        warnings.append("experimental_setup 不是对象，已用占位填充。")
    result["experimental_setup"]["parameters"] = safe_dict_list_v12(
        es.get("parameters"), V12_LIST_ITEM_FIELDS["experimental_setup.parameters"]
    )
    result["experimental_setup"]["datasets"] = safe_dict_list_v12(
        es.get("datasets"), V12_LIST_ITEM_FIELDS["experimental_setup.datasets"]
    )
    result["experimental_setup"]["metrics"] = safe_dict_list_v12(
        es.get("metrics"), V12_LIST_ITEM_FIELDS["experimental_setup.metrics"]
    )

    # --- experiments ---
    ex = data.get("experiments", {})
    if not isinstance(ex, dict):
        ex = {}
        warnings.append("experiments 不是对象，已用占位填充。")
    result["experiments"]["baselines"] = safe_dict_list_v12(
        ex.get("baselines"), V12_LIST_ITEM_FIELDS["experiments.baselines"]
    )
    result["experiments"]["ablation_studies"] = safe_dict_list_v12(
        ex.get("ablation_studies"), V12_LIST_ITEM_FIELDS["experiments.ablation_studies"]
    )
    result["experiments"]["main_results"] = safe_dict_list_v12(
        ex.get("main_results"), V12_LIST_ITEM_FIELDS["experiments.main_results"]
    )
    sc = ex.get("supports_conclusion")
    result["experiments"]["supports_conclusion"] = bool(sc) if isinstance(sc, bool) else False
    result["experiments"]["support_reasoning"] = safe_string_v12(ex.get("support_reasoning"))

    # --- contributions ---
    co = data.get("contributions", {})
    if not isinstance(co, dict):
        co = {}
        warnings.append("contributions 不是对象，已用占位填充。")
    result["contributions"]["author_declared"] = safe_dict_list_v12(
        co.get("author_declared"), V12_LIST_ITEM_FIELDS["contributions.author_declared"]
    )
    # model_inferred 强制 requires_review=True
    mi_list = safe_dict_list_v12(
        co.get("model_inferred"), V12_LIST_ITEM_FIELDS["contributions.model_inferred"]
    )
    for item in mi_list:
        item["evidence_type"] = EVIDENCE_TYPE_MODEL_INFERENCE
        item["requires_review"] = True
    result["contributions"]["model_inferred"] = mi_list

    # --- limitations ---
    li = data.get("limitations", {})
    if not isinstance(li, dict):
        li = {}
        warnings.append("limitations 不是对象，已用占位填充。")
    result["limitations"]["author_acknowledged"] = safe_dict_list_v12(
        li.get("author_acknowledged"), V12_LIST_ITEM_FIELDS["limitations.author_acknowledged"]
    )
    mi_list2 = safe_dict_list_v12(
        li.get("model_inferred"), V12_LIST_ITEM_FIELDS["limitations.model_inferred"]
    )
    for item in mi_list2:
        item["evidence_type"] = EVIDENCE_TYPE_MODEL_INFERENCE
        item["requires_review"] = True
    result["limitations"]["model_inferred"] = mi_list2

    # --- reproduction ---
    rp = data.get("reproduction", {})
    if not isinstance(rp, dict):
        rp = {}
        warnings.append("reproduction 不是对象，已用占位填充。")
    result["reproduction"]["conditions"] = safe_string_list_v12(rp.get("conditions"))
    result["reproduction"]["difficulties"] = safe_string_list_v12(rp.get("difficulties"))
    result["reproduction"]["minimal_roadmap"] = safe_dict_list_v12(
        rp.get("minimal_roadmap"), V12_LIST_ITEM_FIELDS["reproduction.minimal_roadmap"]
    )

    # --- learning_guide ---
    lg = data.get("learning_guide", {})
    if not isinstance(lg, dict):
        lg = {}
        warnings.append("learning_guide 不是对象，已用占位填充。")
    result["learning_guide"]["prerequisites"] = safe_string_list_v12(lg.get("prerequisites"))
    result["learning_guide"]["next_steps"] = safe_string_list_v12(lg.get("next_steps"))

    # --- evidence_map ---
    em = data.get("evidence_map", {})
    if not isinstance(em, dict):
        em = {}
        warnings.append("evidence_map 不是对象，已用占位填充。")
    result["evidence_map"]["key_conclusions"] = safe_dict_list_v12(
        em.get("key_conclusions"), V12_LIST_ITEM_FIELDS["evidence_map.key_conclusions"]
    )

    # --- metadata（由后端写入，不信任 AI 返回）---
    usage = token_usage or {}
    result["metadata"] = {
        "provider": str(provider or ""),
        "model": str(model or ""),
        "generated_at": str(generated_at or ""),
        "chunked": bool(chunked),
        "total_chunks": int(total_chunks),
        "token_usage": {
            "prompt_tokens": int(usage.get("prompt_tokens", 0) or 0),
            "completion_tokens": int(usage.get("completion_tokens", 0) or 0),
            "total_tokens": int(usage.get("total_tokens", 0) or 0),
        },
    }

    return result, warnings


# ============================================================
# ParsedDocument 工厂函数
# ============================================================
def create_empty_parsed_document(
    source_type: str,
    filename: str,
) -> Dict[str, Any]:
    """创建空的 ParsedDocument。"""
    return {
        "source_type": source_type,
        "filename": filename,
        "total_chars": 0,
        "total_pages": None,
        "sections": [],
        "paragraphs": [],
        "evidence": [],
        "preprocess_candidates": {
            "parameters": [],
            "metrics": [],
            "terms": [],
        },
        "warnings": [],
        "metadata": {
            "preprocess_version": "v1.2-stage-B",
        },
    }


def validate_parsed_document(doc: Any) -> Tuple[bool, List[str]]:
    """校验 ParsedDocument 基本结构。"""
    errors: List[str] = []
    if not isinstance(doc, dict):
        return False, ["ParsedDocument 不是字典。"]
    required = ("source_type", "filename", "total_chars", "sections",
                "paragraphs", "evidence", "preprocess_candidates", "warnings")
    for k in required:
        if k not in doc:
            errors.append(f"ParsedDocument 缺失字段: {k}")
    return (len(errors) == 0), errors
