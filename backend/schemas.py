# -*- coding: utf-8 -*-
"""
ResearchFlow 结构化分析结果 Schema 定义与校验。

本模块从 03_demo/analysis_schema.py 迁移并适配为后端独立模块。
定义唯一的 10 模块结构，提供创建空结构、校验和标准化函数。
不依赖 Pydantic，仅使用 Python 标准库。

重要约束：
- 不伪造事实，缺失信息统一填占位文本
- 所有动态文本转为字符串
- 不包含任何 API Key 或敏感信息
"""

import json

# ============================================================
# 缺失信息占位文本
# ============================================================
MISSING_INFO_TEXT = "输入材料未提供该信息，需结合论文原文核验。"

# ============================================================
# 顶层必需字段
# ============================================================
REQUIRED_TOP_LEVEL_KEYS = [
    "meta",
    "research_problem",
    "input_output",
    "method_chain",
    "flow_diagram",
    "assumptions_params",
    "evaluation",
    "concepts",
    "limitations",
    "reproduction_roadmap",
    "verification",
]

# ============================================================
# 各模块必要子字段定义
# ============================================================
MODULE_FIELDS = {
    "meta": {
        "required": ["one_sentence_summary"],
        "optional": ["mode", "title", "model"],
    },
    "research_problem": {
        "required": ["problem_statement", "background_and_importance", "research_objective"],
    },
    "input_output": {
        "required": ["inputs", "outputs", "task_definition"],
    },
    "method_chain": {
        "required": ["modules", "causal_chain"],
    },
    "flow_diagram": {
        "required": ["steps"],
    },
    "assumptions_params": {
        "required": ["key_assumptions", "key_parameters", "experimental_setup"],
    },
    "evaluation": {
        "required": ["metrics", "results", "evidence_strength"],
    },
    "concepts": {
        "required": ["core_concepts", "prerequisites"],
    },
    "limitations": {
        "required": ["strengths", "boundaries", "limitations"],
    },
    "reproduction_roadmap": {
        "required": ["code_reading", "reproduction_roadmap", "future_research_directions"],
    },
    "verification": {
        "required": ["completeness_score", "missing_info", "verification_tips", "disclaimer"],
    },
}

# 对象列表中每项必需的子字段
LIST_ITEM_FIELDS = {
    "input_output.inputs": ["name", "type", "description"],
    "input_output.outputs": ["name", "type", "description"],
    "method_chain.modules": ["name", "purpose", "input", "output"],
    "flow_diagram.steps": ["id", "name", "detail"],
    "assumptions_params.key_parameters": ["name", "value", "note"],
    "evaluation.metrics": ["name", "description"],
    "concepts.core_concepts": ["term", "definition", "role_in_paper"],
    "reproduction_roadmap.code_reading": ["step", "title", "content"],
    "reproduction_roadmap.reproduction_roadmap": ["phase", "duration", "tasks"],
}


# ============================================================
# 类型辅助函数
# ============================================================
def safe_string(value):
    """将任意值安全转为字符串，None 和空列表返回空字符串或占位文本。"""
    if value is None:
        return MISSING_INFO_TEXT
    if isinstance(value, str):
        return value if value.strip() else MISSING_INFO_TEXT
    if isinstance(value, (list, dict)):
        if not value:
            return MISSING_INFO_TEXT
        try:
            return json.dumps(value, ensure_ascii=False)
        except (TypeError, ValueError):
            return str(value)
    if isinstance(value, (int, float, bool)):
        return str(value)
    return str(value)


def safe_string_list(value):
    """将任意值安全转为字符串列表。"""
    if value is None:
        return [MISSING_INFO_TEXT]
    if isinstance(value, str):
        stripped = value.strip()
        return [stripped] if stripped else [MISSING_INFO_TEXT]
    if isinstance(value, list):
        result = []
        for item in value:
            if isinstance(item, str):
                s = item.strip()
                if s:
                    result.append(s)
            elif item is not None:
                result.append(str(item))
        return result if result else [MISSING_INFO_TEXT]
    return [str(value)]


def safe_dict(value, default_keys):
    """确保 value 是字典，缺失的 key 补占位。"""
    if not isinstance(value, dict):
        return {k: MISSING_INFO_TEXT for k in default_keys}
    for k in default_keys:
        if k not in value or value[k] is None:
            value[k] = MISSING_INFO_TEXT
    return value


def safe_dict_list(value, item_keys):
    """确保 value 是字典列表，每项包含所有必需 key。"""
    if not isinstance(value, list) or not value:
        return [{k: MISSING_INFO_TEXT for k in item_keys}]
    result = []
    for item in value:
        if not isinstance(item, dict):
            item = {}
        for k in item_keys:
            if k not in item or item[k] is None:
                item[k] = MISSING_INFO_TEXT
            elif not isinstance(item[k], str):
                item[k] = safe_string(item[k])
        result.append(item)
    return result


# ============================================================
# 创建空结构
# ============================================================
def create_empty_analysis(title="未命名论文"):
    """创建包含全部顶层字段的空分析结构。"""
    return {
        "meta": {
            "mode": "empty",
            "title": title,
            "model": "",
            "one_sentence_summary": MISSING_INFO_TEXT,
        },
        "research_problem": {
            "problem_statement": MISSING_INFO_TEXT,
            "background_and_importance": [MISSING_INFO_TEXT],
            "research_objective": MISSING_INFO_TEXT,
        },
        "input_output": {
            "inputs": [{"name": MISSING_INFO_TEXT, "type": MISSING_INFO_TEXT, "description": MISSING_INFO_TEXT}],
            "outputs": [{"name": MISSING_INFO_TEXT, "type": MISSING_INFO_TEXT, "description": MISSING_INFO_TEXT}],
            "task_definition": MISSING_INFO_TEXT,
        },
        "method_chain": {
            "modules": [{"name": MISSING_INFO_TEXT, "purpose": MISSING_INFO_TEXT, "input": MISSING_INFO_TEXT, "output": MISSING_INFO_TEXT}],
            "causal_chain": [MISSING_INFO_TEXT],
        },
        "flow_diagram": {
            "steps": [{"id": 1, "name": MISSING_INFO_TEXT, "detail": MISSING_INFO_TEXT}],
        },
        "assumptions_params": {
            "key_assumptions": [MISSING_INFO_TEXT],
            "key_parameters": [{"name": MISSING_INFO_TEXT, "value": MISSING_INFO_TEXT, "note": MISSING_INFO_TEXT}],
            "experimental_setup": MISSING_INFO_TEXT,
        },
        "evaluation": {
            "metrics": [{"name": MISSING_INFO_TEXT, "description": MISSING_INFO_TEXT}],
            "results": MISSING_INFO_TEXT,
            "evidence_strength": MISSING_INFO_TEXT,
        },
        "concepts": {
            "core_concepts": [{"term": MISSING_INFO_TEXT, "definition": MISSING_INFO_TEXT, "role_in_paper": MISSING_INFO_TEXT}],
            "prerequisites": {
                "required": [MISSING_INFO_TEXT],
                "recommended": [MISSING_INFO_TEXT],
                "advanced": [MISSING_INFO_TEXT],
            },
        },
        "limitations": {
            "strengths": [MISSING_INFO_TEXT],
            "boundaries": [MISSING_INFO_TEXT],
            "limitations": [MISSING_INFO_TEXT],
        },
        "reproduction_roadmap": {
            "code_reading": [{"step": 1, "title": MISSING_INFO_TEXT, "content": MISSING_INFO_TEXT}],
            "reproduction_roadmap": [{"phase": MISSING_INFO_TEXT, "duration": MISSING_INFO_TEXT, "tasks": [MISSING_INFO_TEXT]}],
            "future_research_directions": [MISSING_INFO_TEXT],
        },
        "verification": {
            "completeness_score": MISSING_INFO_TEXT,
            "missing_info": [MISSING_INFO_TEXT],
            "verification_tips": [MISSING_INFO_TEXT],
            "disclaimer": MISSING_INFO_TEXT,
        },
    }


# ============================================================
# 校验函数
# ============================================================
def validate_analysis_structure(data):
    """
    校验分析结果结构是否完整。

    返回 (is_valid, errors)
    errors 为错误字符串列表，为空表示通过。
    """
    errors = []

    if not isinstance(data, dict):
        return False, ["分析结果不是字典类型。"]

    # 检查顶层字段
    for key in REQUIRED_TOP_LEVEL_KEYS:
        if key not in data:
            errors.append(f"缺失顶层字段: {key}")

    if errors:
        return False, errors

    # 检查各模块子字段
    for module_name, spec in MODULE_FIELDS.items():
        module = data.get(module_name)
        if not isinstance(module, dict):
            errors.append(f"模块 {module_name} 不是字典类型。")
            continue
        for field in spec["required"]:
            if field not in module:
                errors.append(f"模块 {module_name} 缺失字段: {field}")

    # 检查对象列表项
    for path, item_keys in LIST_ITEM_FIELDS.items():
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
# 标准化函数
# ============================================================
def normalize_analysis_result(data, title="", model_name=""):
    """
    将模型返回的 JSON 标准化为完整 10 模块结构。

    - 补齐缺失模块和字段
    - 不伪造事实，缺失统一填占位文本
    - 列表保持列表，字典列表保持字典列表
    - 所有动态文本转为字符串
    - meta 写入 mode、title、model、one_sentence_summary
    """
    if not isinstance(data, dict):
        data = {}

    # 以空结构为基础
    result = create_empty_analysis(title)

    # --- meta ---
    meta = data.get("meta", {})
    if not isinstance(meta, dict):
        meta = {}
    result["meta"]["mode"] = "ai_provider"
    result["meta"]["title"] = safe_string(title) if title else safe_string(meta.get("title"))
    result["meta"]["model"] = safe_string(model_name) if model_name else safe_string(meta.get("model", ""))
    result["meta"]["one_sentence_summary"] = safe_string(meta.get("one_sentence_summary"))

    # --- research_problem ---
    rp = data.get("research_problem", {})
    if not isinstance(rp, dict):
        rp = {}
    result["research_problem"]["problem_statement"] = safe_string(rp.get("problem_statement"))
    result["research_problem"]["background_and_importance"] = safe_string_list(rp.get("background_and_importance"))
    result["research_problem"]["research_objective"] = safe_string(rp.get("research_objective"))

    # --- input_output ---
    io = data.get("input_output", {})
    if not isinstance(io, dict):
        io = {}
    result["input_output"]["inputs"] = safe_dict_list(
        io.get("inputs"), LIST_ITEM_FIELDS["input_output.inputs"]
    )
    result["input_output"]["outputs"] = safe_dict_list(
        io.get("outputs"), LIST_ITEM_FIELDS["input_output.outputs"]
    )
    result["input_output"]["task_definition"] = safe_string(io.get("task_definition"))

    # --- method_chain ---
    mc = data.get("method_chain", {})
    if not isinstance(mc, dict):
        mc = {}
    result["method_chain"]["modules"] = safe_dict_list(
        mc.get("modules"), LIST_ITEM_FIELDS["method_chain.modules"]
    )
    result["method_chain"]["causal_chain"] = safe_string_list(mc.get("causal_chain"))

    # --- flow_diagram ---
    fd = data.get("flow_diagram", {})
    if not isinstance(fd, dict):
        fd = {}
    steps = fd.get("steps")
    if isinstance(steps, list) and steps:
        normalized_steps = []
        for i, step in enumerate(steps):
            if not isinstance(step, dict):
                step = {}
            normalized_steps.append({
                "id": step.get("id", i + 1),
                "name": safe_string(step.get("name")),
                "detail": safe_string(step.get("detail")),
            })
        result["flow_diagram"]["steps"] = normalized_steps

    # --- assumptions_params ---
    ap = data.get("assumptions_params", {})
    if not isinstance(ap, dict):
        ap = {}
    result["assumptions_params"]["key_assumptions"] = safe_string_list(ap.get("key_assumptions"))
    result["assumptions_params"]["key_parameters"] = safe_dict_list(
        ap.get("key_parameters"), LIST_ITEM_FIELDS["assumptions_params.key_parameters"]
    )
    result["assumptions_params"]["experimental_setup"] = safe_string(ap.get("experimental_setup"))

    # --- evaluation ---
    ev = data.get("evaluation", {})
    if not isinstance(ev, dict):
        ev = {}
    result["evaluation"]["metrics"] = safe_dict_list(
        ev.get("metrics"), LIST_ITEM_FIELDS["evaluation.metrics"]
    )
    result["evaluation"]["results"] = safe_string(ev.get("results"))
    result["evaluation"]["evidence_strength"] = safe_string(ev.get("evidence_strength"))

    # --- concepts ---
    co = data.get("concepts", {})
    if not isinstance(co, dict):
        co = {}
    result["concepts"]["core_concepts"] = safe_dict_list(
        co.get("core_concepts"), LIST_ITEM_FIELDS["concepts.core_concepts"]
    )
    prereq = co.get("prerequisites", {})
    if not isinstance(prereq, dict):
        prereq = {}
    result["concepts"]["prerequisites"]["required"] = safe_string_list(prereq.get("required"))
    result["concepts"]["prerequisites"]["recommended"] = safe_string_list(prereq.get("recommended"))
    result["concepts"]["prerequisites"]["advanced"] = safe_string_list(prereq.get("advanced"))

    # --- limitations ---
    li = data.get("limitations", {})
    if not isinstance(li, dict):
        li = {}
    result["limitations"]["strengths"] = safe_string_list(li.get("strengths"))
    result["limitations"]["boundaries"] = safe_string_list(li.get("boundaries"))
    result["limitations"]["limitations"] = safe_string_list(li.get("limitations"))

    # --- reproduction_roadmap ---
    rr = data.get("reproduction_roadmap", {})
    if not isinstance(rr, dict):
        rr = {}
    result["reproduction_roadmap"]["code_reading"] = safe_dict_list(
        rr.get("code_reading"), LIST_ITEM_FIELDS["reproduction_roadmap.code_reading"]
    )
    roadmap = rr.get("reproduction_roadmap")
    if isinstance(roadmap, list) and roadmap:
        normalized_roadmap = []
        for item in roadmap:
            if not isinstance(item, dict):
                item = {}
            normalized_roadmap.append({
                "phase": safe_string(item.get("phase")),
                "duration": safe_string(item.get("duration")) if item.get("duration") else "视基础、代码完整度与计算资源而定",
                "tasks": safe_string_list(item.get("tasks")),
            })
        result["reproduction_roadmap"]["reproduction_roadmap"] = normalized_roadmap
    result["reproduction_roadmap"]["future_research_directions"] = safe_string_list(
        rr.get("future_research_directions")
    )

    # --- verification ---
    ve = data.get("verification", {})
    if not isinstance(ve, dict):
        ve = {}
    result["verification"]["completeness_score"] = safe_string(ve.get("completeness_score"))
    result["verification"]["missing_info"] = safe_string_list(ve.get("missing_info"))
    result["verification"]["verification_tips"] = safe_string_list(ve.get("verification_tips"))
    result["verification"]["disclaimer"] = safe_string(ve.get("disclaimer")) if ve.get("disclaimer") else (
        "ResearchFlow 提供文献理解与研究规划辅助，不能替代研究人员的独立判断，"
        "不能自动完成论文复现，也不能验证论文结论的真实性。分析结果需要结合论文原文、"
        "代码和实验数据进行核验。"
    )

    return result
