# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 证据编号服务测试。

测试范围：
- 句子切分（中英文句号、问号、感叹号、换行）
- 小数（3.14）不被误切
- 缩写（e.g. i.e. et al.）不被误切
- evidence_id 格式 P{段}-S{句}
- build_evidence_from_paragraphs 全局唯一
- 页码保留（PDF）/ 页码为 null（DOCX/TXT）
- evidence_id 校验
- 无效 evidence_id 降级
"""

import sys
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from backend.services.evidence_service import (
    build_evidence_from_paragraphs,
    collect_evidence_ids_from_v12_result,
    downgrade_invalid_evidence,
    generate_evidence_id,
    split_sentences,
    validate_v12_evidence_ids,
)


class TestSplitSentences(unittest.TestCase):
    def test_chinese_period(self):
        text = "这是第一句。这是第二句。这是第三句。"
        sents = split_sentences(text)
        self.assertEqual(len(sents), 3)
        self.assertEqual(sents[0][2], "这是第一句")
        self.assertEqual(sents[1][2], "这是第二句")
        self.assertEqual(sents[2][2], "这是第三句")

    def test_english_period(self):
        text = "This is sentence one. This is sentence two. This is sentence three."
        sents = split_sentences(text)
        self.assertEqual(len(sents), 3)
        self.assertIn("one", sents[0][2])
        self.assertIn("two", sents[1][2])
        self.assertIn("three", sents[2][2])

    def test_question_exclamation(self):
        text = "What is this? That is great! Why?"
        sents = split_sentences(text)
        self.assertEqual(len(sents), 3)

    def test_newline_as_boundary(self):
        text = "First line\nSecond line\nThird line"
        sents = split_sentences(text)
        self.assertEqual(len(sents), 3)
        self.assertEqual(sents[0][2], "First line")
        self.assertEqual(sents[1][2], "Second line")

    def test_decimal_not_split(self):
        text = "The value is 3.14 and rate is 0.001."
        sents = split_sentences(text)
        # 3.14 和 0.001 不应被切开，仅末尾的 . 是句界
        self.assertEqual(len(sents), 1)
        self.assertIn("3.14", sents[0][2])
        self.assertIn("0.001", sents[0][2])

    def test_abbreviation_e_g_not_split(self):
        text = "Use layers, e.g. conv and relu. Then pool."
        sents = split_sentences(text)
        # e.g. 不应被切开
        self.assertEqual(len(sents), 2)
        self.assertIn("e.g.", sents[0][2])

    def test_abbreviation_i_e_not_split(self):
        text = "Use a buffer, i.e. a queue. Then process."
        sents = split_sentences(text)
        self.assertEqual(len(sents), 2)
        self.assertIn("i.e.", sents[0][2])

    def test_version_number_not_split(self):
        text = "We use Python 3.10.2 and PyTorch 1.12.1 in our experiments."
        sents = split_sentences(text)
        # 仅末尾 . 是句界
        self.assertEqual(len(sents), 1)

    def test_empty_text(self):
        self.assertEqual(split_sentences(""), [])
        self.assertEqual(split_sentences(None), [])

    def test_whitespace_only(self):
        self.assertEqual(split_sentences("   \n  \n  "), [])

    def test_char_range_offsets(self):
        text = "abc。def。"
        sents = split_sentences(text)
        self.assertEqual(len(sents), 2)
        # 验证 char_range 与句子文本对应
        for start, end, s in sents:
            self.assertEqual(text[start:end], s)


class TestGenerateEvidenceId(unittest.TestCase):
    def test_format(self):
        self.assertEqual(generate_evidence_id(1, 1), "P1-S1")
        self.assertEqual(generate_evidence_id(3, 2), "P3-S2")
        self.assertEqual(generate_evidence_id(100, 99), "P100-S99")


class TestBuildEvidence(unittest.TestCase):
    def test_build_basic(self):
        paragraphs = [
            {"paragraph_id": "P1", "section_id": "S1", "text": "句一。句二。", "page_num": 1},
            {"paragraph_id": "P2", "section_id": "S1", "text": "句三。句四。", "page_num": 2},
        ]
        evidence = build_evidence_from_paragraphs(paragraphs)
        self.assertEqual(len(evidence), 4)
        ids = [e["evidence_id"] for e in evidence]
        self.assertIn("P1-S1", ids)
        self.assertIn("P1-S2", ids)
        self.assertIn("P2-S1", ids)
        self.assertIn("P2-S2", ids)

    def test_pdf_page_num_preserved(self):
        paragraphs = [
            {"paragraph_id": "P1", "section_id": "S1", "text": "句一。", "page_num": 5},
        ]
        evidence = build_evidence_from_paragraphs(paragraphs)
        self.assertEqual(evidence[0]["page_num"], 5)

    def test_docx_page_num_null(self):
        paragraphs = [
            {"paragraph_id": "P1", "section_id": "S1", "text": "句一。", "page_num": None},
        ]
        evidence = build_evidence_from_paragraphs(paragraphs)
        self.assertIsNone(evidence[0]["page_num"])

    def test_global_uniqueness(self):
        paragraphs = [
            {"paragraph_id": "P1", "section_id": "S1", "text": "句一。句二。", "page_num": None},
            {"paragraph_id": "P1", "section_id": "S1", "text": "句三。", "page_num": None},  # 同 P1
        ]
        evidence = build_evidence_from_paragraphs(paragraphs)
        ids = [e["evidence_id"] for e in evidence]
        # 全局唯一：重复的 P1-S1 应被跳过
        self.assertEqual(len(ids), len(set(ids)))

    def test_evidence_has_char_range(self):
        paragraphs = [
            {"paragraph_id": "P1", "section_id": "S1", "text": "abc。def。", "page_num": None},
        ]
        evidence = build_evidence_from_paragraphs(paragraphs)
        for ev in evidence:
            self.assertIn("char_range", ev)
            self.assertIsInstance(ev["char_range"], list)
            self.assertEqual(len(ev["char_range"]), 2)

    def test_empty_paragraphs(self):
        self.assertEqual(build_evidence_from_paragraphs([]), [])

    def test_invalid_paragraph_id_skipped(self):
        paragraphs = [
            {"paragraph_id": "", "section_id": "S1", "text": "句。", "page_num": 1},
            {"paragraph_id": "P1", "section_id": "S1", "text": "", "page_num": 1},
        ]
        evidence = build_evidence_from_paragraphs(paragraphs)
        self.assertEqual(evidence, [])


class TestEvidenceValidation(unittest.TestCase):
    def test_validate_finds_invalid(self):
        ai_result = {
            "research_context": {"supporting_evidence_ids": ["P1-S1", "P1-S2", "P9-S9"]},
            "term_classroom": {"terms": [{"evidence_id": "P1-S1"}, {"evidence_id": "P7-S7"}]},
        }
        valid_evidence = [
            {"evidence_id": "P1-S1", "text": "a"},
            {"evidence_id": "P1-S2", "text": "b"},
        ]
        invalid, valid_ref = validate_v12_evidence_ids(ai_result, valid_evidence)
        self.assertIn("P9-S9", invalid)
        self.assertIn("P7-S7", invalid)
        self.assertIn("P1-S1", valid_ref)
        self.assertIn("P1-S2", valid_ref)

    def test_validate_all_valid(self):
        ai_result = {"x": {"evidence_id": "P1-S1"}}
        valid_evidence = [{"evidence_id": "P1-S1", "text": "a"}]
        invalid, _ = validate_v12_evidence_ids(ai_result, valid_evidence)
        self.assertEqual(invalid, [])

    def test_collect_evidence_ids(self):
        ai_result = {
            "a": {"evidence_id": "P1-S1"},
            "b": {"evidence_ids": ["P1-S2", "P2-S1"]},
            "c": {"supporting_evidence_ids": ["P3-S1"]},
            "d": {"nested": {"evidence_id": "P4-S1"}},
            "e": [{"evidence_id": "P5-S1"}, {"evidence_id": "P1-S1"}],  # 重复
        }
        ids = collect_evidence_ids_from_v12_result(ai_result)
        self.assertIn("P1-S1", ids)
        self.assertIn("P1-S2", ids)
        self.assertIn("P2-S1", ids)
        self.assertIn("P3-S1", ids)
        self.assertIn("P4-S1", ids)
        self.assertIn("P5-S1", ids)
        # 不重复
        self.assertEqual(len(ids), len(set(ids)))


class TestDowngradeInvalidEvidence(unittest.TestCase):
    def test_downgrade_marks_requires_review(self):
        ai_result = {
            "term_classroom": {
                "terms": [
                    {"english_term": "X", "evidence_id": "P9-S9", "evidence_type": "direct_extract"}
                ]
            }
        }
        downgraded = downgrade_invalid_evidence(ai_result, ["P9-S9"])
        self.assertTrue(len(downgraded) > 0)
        term = ai_result["term_classroom"]["terms"][0]
        self.assertTrue(term["requires_review"])
        self.assertEqual(term["evidence_type"], "needs_verification")
        self.assertIn("P9-S9", term["reasoning"])

    def test_downgrade_clears_invalid_from_list(self):
        ai_result = {
            "research_context": {
                "supporting_evidence_ids": ["P1-S1", "P9-S9", "P9-S8"],
            }
        }
        downgrade_invalid_evidence(ai_result, ["P9-S9", "P9-S8"])
        # 有效的 P1-S1 保留，无效的移除
        self.assertIn("P1-S1", ai_result["research_context"]["supporting_evidence_ids"])
        self.assertNotIn("P9-S9", ai_result["research_context"]["supporting_evidence_ids"])
        self.assertNotIn("P9-S8", ai_result["research_context"]["supporting_evidence_ids"])

    def test_downgrade_empty_invalid_no_op(self):
        ai_result = {"x": {"evidence_id": "P1-S1"}}
        result = downgrade_invalid_evidence(ai_result, [])
        self.assertEqual(result, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
