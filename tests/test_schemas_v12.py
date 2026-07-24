# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 Schema 测试。

测试范围：
- create_empty_v12_analysis 返回 13 个顶层字段
- validate_v12_structure 对完整/缺失字段的判定
- normalize_v12_result 补齐缺失字段
- model_inferred 强制 requires_review=True
- ParsedDocument 工厂函数
"""

import sys
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from backend.schemas_v12 import (
    EVIDENCE_TYPE_MODEL_INFERENCE,
    MISSING_INFO_TEXT_V12,
    V12_TOP_LEVEL_KEYS,
    _apply_field_aliases,
    create_empty_parsed_document,
    create_empty_v12_analysis,
    normalize_v12_result,
    safe_dict_list_v12,
    safe_string_v12,
    safe_string_list_v12,
    validate_parsed_document,
    validate_v12_structure,
)


class TestV12EmptyStructure(unittest.TestCase):
    def test_empty_analysis_has_13_top_level_keys(self):
        empty = create_empty_v12_analysis()
        self.assertEqual(len(V12_TOP_LEVEL_KEYS), 13)
        for key in V12_TOP_LEVEL_KEYS:
            self.assertIn(key, empty, f"缺失顶层字段: {key}")

    def test_empty_analysis_passes_validation(self):
        empty = create_empty_v12_analysis()
        is_valid, errors = validate_v12_structure(empty)
        self.assertTrue(is_valid, f"空结构应通过校验，错误: {errors}")

    def test_empty_analysis_uses_missing_info_text(self):
        empty = create_empty_v12_analysis()
        self.assertEqual(empty["summaries"]["one_sentence"], MISSING_INFO_TEXT_V12)
        self.assertEqual(empty["research_context"]["background"], MISSING_INFO_TEXT_V12)


class TestV12Validation(unittest.TestCase):
    def test_missing_top_level_field_fails(self):
        data = create_empty_v12_analysis()
        del data["summaries"]
        is_valid, errors = validate_v12_structure(data)
        self.assertFalse(is_valid)
        self.assertTrue(any("summaries" in e for e in errors))

    def test_missing_subfield_fails(self):
        data = create_empty_v12_analysis()
        del data["summaries"]["one_sentence"]
        is_valid, errors = validate_v12_structure(data)
        self.assertFalse(is_valid)
        self.assertTrue(any("one_sentence" in e for e in errors))

    def test_non_dict_fails(self):
        is_valid, _ = validate_v12_structure("not a dict")
        self.assertFalse(is_valid)
        is_valid, _ = validate_v12_structure(None)
        self.assertFalse(is_valid)

    def test_list_item_missing_field(self):
        data = create_empty_v12_analysis()
        data["input_output"]["inputs"] = [{"name": "x"}]  # 缺 type, description
        is_valid, errors = validate_v12_structure(data)
        self.assertFalse(is_valid)
        self.assertTrue(any("input_output.inputs" in e for e in errors))


class TestV12Normalize(unittest.TestCase):
    def test_normalize_fills_missing_fields(self):
        # 只有 summaries 部分字段
        partial = {"summaries": {"one_sentence": "测试论文"}}
        normalized, warnings = normalize_v12_result(partial, provider="deepseek", model="m1")
        # 应补齐所有 13 个顶层字段
        for key in V12_TOP_LEVEL_KEYS:
            self.assertIn(key, normalized)
        # summaries.brief 应为占位
        self.assertEqual(normalized["summaries"]["one_sentence"], "测试论文")
        self.assertEqual(normalized["summaries"]["brief"], MISSING_INFO_TEXT_V12)
        # metadata 应被后端写入
        self.assertEqual(normalized["metadata"]["provider"], "deepseek")
        self.assertEqual(normalized["metadata"]["model"], "m1")
        # 应有警告
        self.assertTrue(len(warnings) > 0)

    def test_normalize_non_dict_input(self):
        normalized, warnings = normalize_v12_result("invalid", provider="p", model="m")
        for key in V12_TOP_LEVEL_KEYS:
            self.assertIn(key, normalized)
        self.assertTrue(len(warnings) > 0)

    def test_model_inferred_forced_requires_review(self):
        data = {
            "contributions": {
                "model_inferred": [
                    {"claim": "这是推断", "reasoning": "依据", "evidence_type": "direct_extract", "requires_review": False}
                ]
            },
            "limitations": {
                "model_inferred": [
                    {"claim": "推断局限", "reasoning": "依据", "evidence_type": "direct_extract", "requires_review": False}
                ]
            },
        }
        normalized, _ = normalize_v12_result(data)
        for item in normalized["contributions"]["model_inferred"]:
            self.assertTrue(item["requires_review"])
            self.assertEqual(item["evidence_type"], EVIDENCE_TYPE_MODEL_INFERENCE)
        for item in normalized["limitations"]["model_inferred"]:
            self.assertTrue(item["requires_review"])
            self.assertEqual(item["evidence_type"], EVIDENCE_TYPE_MODEL_INFERENCE)

    def test_normalize_metadata_token_usage(self):
        normalized, _ = normalize_v12_result(
            {}, provider="p", model="m",
            token_usage={"prompt_tokens": 100, "completion_tokens": 50, "total_tokens": 150},
        )
        self.assertEqual(normalized["metadata"]["token_usage"]["prompt_tokens"], 100)
        self.assertEqual(normalized["metadata"]["token_usage"]["total_tokens"], 150)


class TestSafeHelpers(unittest.TestCase):
    def test_safe_string_v12(self):
        self.assertEqual(safe_string_v12(None), MISSING_INFO_TEXT_V12)
        self.assertEqual(safe_string_v12(""), MISSING_INFO_TEXT_V12)
        self.assertEqual(safe_string_v12("  "), MISSING_INFO_TEXT_V12)
        self.assertEqual(safe_string_v12("hello"), "hello")
        self.assertEqual(safe_string_v12(123), "123")
        self.assertEqual(safe_string_v12([]), MISSING_INFO_TEXT_V12)
        self.assertEqual(safe_string_v12([1, 2]), "[1, 2]")

    def test_safe_string_list_v12(self):
        self.assertEqual(safe_string_list_v12(None), [])
        self.assertEqual(safe_string_list_v12(""), [])
        self.assertEqual(safe_string_list_v12("a"), ["a"])
        self.assertEqual(safe_string_list_v12(["a", "b", ""]), ["a", "b"])
        self.assertEqual(safe_string_list_v12([1, 2]), ["1", "2"])

    def test_safe_dict_list_v12(self):
        items = safe_dict_list_v12(
            [{"name": "x"}],
            ("name", "value"),
        )
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["name"], "x")
        self.assertEqual(items[0]["value"], MISSING_INFO_TEXT_V12)

    def test_safe_dict_list_v12_non_list(self):
        """v1.2 修复后，字符串输入会被转为单项字典列表（而非空列表）。

        本轮修复：模型返回字符串形式的 inputs（如 "机器人当前观测"）时，
        safe_dict_list_v12 应将其转为单项字典列表以保留内容，避免被丢弃为空。
        """
        items = safe_dict_list_v12("not a list", ("name",))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["name"], "not a list")


class TestParsedDocumentFactory(unittest.TestCase):
    def test_create_empty_parsed_document(self):
        doc = create_empty_parsed_document("pdf", "test.pdf")
        self.assertEqual(doc["source_type"], "pdf")
        self.assertEqual(doc["filename"], "test.pdf")
        self.assertEqual(doc["total_chars"], 0)
        self.assertIsNone(doc["total_pages"])
        self.assertEqual(doc["sections"], [])
        self.assertEqual(doc["paragraphs"], [])
        self.assertEqual(doc["evidence"], [])
        self.assertIn("parameters", doc["preprocess_candidates"])
        self.assertIn("metrics", doc["preprocess_candidates"])
        self.assertIn("terms", doc["preprocess_candidates"])
        self.assertEqual(doc["warnings"], [])

    def test_validate_parsed_document(self):
        doc = create_empty_parsed_document("txt", "t.txt")
        is_valid, errors = validate_parsed_document(doc)
        self.assertTrue(is_valid, f"errors: {errors}")

    def test_validate_parsed_document_missing_field(self):
        is_valid, errors = validate_parsed_document({"source_type": "txt"})
        self.assertFalse(is_valid)
        self.assertTrue(len(errors) > 0)

    def test_validate_parsed_document_non_dict(self):
        is_valid, _ = validate_parsed_document("not a dict")
        self.assertFalse(is_valid)


# ============================================================
# v1.2 字段名兼容映射与类型安全转换测试（本轮新增）
# ============================================================
class TestV12FieldAliases(unittest.TestCase):
    """测试 _apply_field_aliases 对常见字段名变体的映射。"""

    def test_input_output_singular_to_plural(self):
        """input/output（单数）→ inputs/outputs（复数）。"""
        data = {
            "input_output": {
                "input": "机器人当前观测",
                "output": "动作序列",
                "training": "联合训练",
                "inference": "候选动作搜索",
            }
        }
        applied = _apply_field_aliases(data)
        io = data["input_output"]
        self.assertIn("inputs", io)
        self.assertIn("outputs", io)
        self.assertIn("training_phase", io)
        self.assertIn("inference_phase", io)
        self.assertNotIn("input", io)
        self.assertNotIn("output", io)
        self.assertNotIn("training", io)
        self.assertNotIn("inference", io)
        self.assertEqual(io["inputs"], "机器人当前观测")
        self.assertEqual(io["outputs"], "动作序列")
        self.assertEqual(io["training_phase"], "联合训练")
        self.assertEqual(io["inference_phase"], "候选动作搜索")
        self.assertTrue(any("input->inputs" in a for a in applied))

    def test_training_stage_alias(self):
        """training_stage → training_phase。"""
        data = {"input_output": {"training_stage": "阶段A", "inference_stage": "阶段B"}}
        _apply_field_aliases(data)
        io = data["input_output"]
        self.assertIn("training_phase", io)
        self.assertIn("inference_phase", io)
        self.assertEqual(io["training_phase"], "阶段A")
        self.assertEqual(io["inference_phase"], "阶段B")

    def test_top_level_methodology_to_method_explanation(self):
        """methodology → method_explanation。"""
        data = {"methodology": {"modules": []}}
        _apply_field_aliases(data)
        self.assertIn("method_explanation", data)
        self.assertNotIn("methodology", data)

    def test_top_level_terminology_to_term_classroom(self):
        """terminology → term_classroom。"""
        data = {"terminology": {"terms": []}}
        _apply_field_aliases(data)
        self.assertIn("term_classroom", data)
        self.assertNotIn("terminology", data)

    def test_alias_does_not_overwrite_canonical(self):
        """标准字段已存在时，丢弃别名，不覆盖。"""
        data = {
            "method_explanation": {"modules": [{"name": "标准"}]},
            "methodology": {"modules": [{"name": "应被丢弃"}]},
        }
        _apply_field_aliases(data)
        self.assertEqual(data["method_explanation"]["modules"][0]["name"], "标准")
        self.assertNotIn("methodology", data)


class TestV12SafeDictListStringCompat(unittest.TestCase):
    """测试 safe_dict_list_v12 对字符串输入的兼容转换。"""

    def test_string_input_becomes_single_item_dict(self):
        """字符串 inputs → 单项字典列表（填入第一个 key）。"""
        items = safe_dict_list_v12("机器人当前观测", ("name", "type", "description"))
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["name"], "机器人当前观测")
        self.assertEqual(items[0]["type"], MISSING_INFO_TEXT_V12)
        self.assertEqual(items[0]["description"], MISSING_INFO_TEXT_V12)

    def test_empty_string_returns_empty_list(self):
        items = safe_dict_list_v12("   ", ("name",))
        self.assertEqual(items, [])

    def test_list_of_strings_becomes_dict_list(self):
        """列表中含字符串项时，每项转为单项字典。"""
        items = safe_dict_list_v12(
            ["机器人当前观测", "历史动作", "目标位置"],
            ("name", "type", "description"),
        )
        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]["name"], "机器人当前观测")
        self.assertEqual(items[1]["name"], "历史动作")
        self.assertEqual(items[2]["name"], "目标位置")

    def test_dict_list_preserves_existing_fields(self):
        items = safe_dict_list_v12(
            [{"name": "x", "type": "tensor"}],
            ("name", "type", "description"),
        )
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["name"], "x")
        self.assertEqual(items[0]["type"], "tensor")
        self.assertEqual(items[0]["description"], MISSING_INFO_TEXT_V12)


class TestV12NormalizeStandardInput(unittest.TestCase):
    """测试 normalize 保留标准字段名输入的合法内容（不丢弃）。"""

    def test_normalize_preserves_standard_input_output(self):
        """标准字段名输入必须保留全部内容。"""
        data = {
            "input_output": {
                "inputs": ["机器人当前观测", "历史动作", "目标位置"],
                "outputs": ["未来状态预测", "动作序列"],
                "training_phase": "联合优化三种损失：重建、状态预测、奖励预测",
                "inference_phase": "评估候选动作序列并选择最优",
            }
        }
        normalized, warnings = normalize_v12_result(data)
        io = normalized["input_output"]
        self.assertEqual(len(io["inputs"]), 3)
        self.assertEqual(io["inputs"][0]["name"], "机器人当前观测")
        self.assertEqual(io["inputs"][1]["name"], "历史动作")
        self.assertEqual(io["inputs"][2]["name"], "目标位置")
        self.assertEqual(len(io["outputs"]), 2)
        self.assertEqual(io["outputs"][0]["name"], "未来状态预测")
        self.assertEqual(io["outputs"][1]["name"], "动作序列")
        self.assertIn("重建", io["training_phase"])
        self.assertIn("状态预测", io["training_phase"])
        self.assertIn("奖励预测", io["training_phase"])
        self.assertIn("候选动作序列", io["inference_phase"])
        # 不应有 input_output 相关警告
        for w in warnings:
            self.assertNotIn("input_output 不是对象", w)


class TestV12NormalizeAliasCompat(unittest.TestCase):
    """测试 normalize 对字段名变体输入的兼容（不全部变占位）。"""

    def test_normalize_maps_singular_input_output(self):
        """模型返回 input/output 单数 + training/inference 简写时必须正确映射。"""
        data = {
            "input_output": {
                "input": "机器人当前观测、历史动作和目标位置",
                "output": "未来状态预测和动作序列",
                "training": "联合训练",
                "inference": "候选动作搜索",
            }
        }
        normalized, warnings = normalize_v12_result(data)
        io = normalized["input_output"]
        # inputs 应来自 input（字符串转为单项数组）
        self.assertEqual(len(io["inputs"]), 1)
        self.assertIn("机器人当前观测", io["inputs"][0]["name"])
        self.assertEqual(len(io["outputs"]), 1)
        self.assertIn("未来状态预测", io["outputs"][0]["name"])
        self.assertEqual(io["training_phase"], "联合训练")
        self.assertEqual(io["inference_phase"], "候选动作搜索")
        # 应有兼容映射警告
        self.assertTrue(any("兼容映射" in w for w in warnings))

    def test_normalize_maps_top_level_methodology(self):
        """methodology → method_explanation。"""
        data = {
            "methodology": {
                "modules": [{"name": "encoder", "purpose": "编码"}],
                "causal_chain": ["A→B"],
            }
        }
        normalized, _ = normalize_v12_result(data)
        me = normalized["method_explanation"]
        self.assertEqual(len(me["modules"]), 1)
        self.assertEqual(me["modules"][0]["name"], "encoder")
        self.assertEqual(me["causal_chain"], ["A→B"])


class TestV12NormalizeModuleIsolation(unittest.TestCase):
    """测试单个模块错误不清空其他模块。"""

    def test_one_broken_module_does_not_clear_others(self):
        """input_output 是非对象时，summaries 仍应保留。"""
        data = {
            "summaries": {"one_sentence": "测试论文核心贡献"},
            "input_output": "这不是一个对象",  # 故意错误
        }
        normalized, warnings = normalize_v12_result(data)
        self.assertEqual(normalized["summaries"]["one_sentence"], "测试论文核心贡献")
        # input_output 应被填充为占位结构
        self.assertEqual(normalized["input_output"]["inputs"], [])
        self.assertEqual(normalized["input_output"]["training_phase"], MISSING_INFO_TEXT_V12)
        # 应有警告
        self.assertTrue(any("input_output 不是对象" in w for w in warnings))


class TestV12NormalizeDiagnosticsFriendly(unittest.TestCase):
    """测试 normalize 产生的 warnings 可用于 diagnostics。"""

    def test_warnings_include_missing_top_level(self):
        normalized, warnings = normalize_v12_result({})
        missing_warning_count = sum(1 for w in warnings if "缺失顶层字段" in w)
        # 至少应报告大部分缺失的顶层字段
        self.assertGreater(missing_warning_count, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
