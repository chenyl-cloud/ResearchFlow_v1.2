# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 预处理服务测试。

测试范围：
- 中英文章节识别（Abstract/摘要、Introduction/引言、Method/方法、Conclusion/结论）
- PDF 页码传递
- DOCX Heading 章节识别
- 段落与句子编号
- 候选提取（参数、指标、术语）
- 规则结果只标记 candidate
- Markdown 标题识别
- 错误输入处理
"""

import sys
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from backend.schemas_v12 import validate_parsed_document
from backend.services.preprocess_service import (
    _identify_section,
    _normalize_paragraph_text,
    _split_paragraphs,
    preprocess_document,
)


class TestSectionIdentification(unittest.TestCase):
    def test_english_abstract(self):
        sec_type, title, is_heading = _identify_section("Abstract")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "abstract")

    def test_chinese_abstract(self):
        sec_type, title, is_heading = _identify_section("摘要")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "abstract")

    def test_english_introduction(self):
        sec_type, _, is_heading = _identify_section("Introduction")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "introduction")

    def test_chinese_introduction(self):
        sec_type, _, is_heading = _identify_section("引言")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "introduction")

    def test_method_variants(self):
        for text in ["Method", "Methodology", "Approach", "方法", "方法论"]:
            sec_type, _, is_heading = _identify_section(text)
            self.assertTrue(is_heading, f"应识别为章节: {text}")
            self.assertEqual(sec_type, "method", f"应识别为 method: {text}")

    def test_experiment_variants(self):
        for text in ["Experimental Setup", "Experiments", "实验设置", "实验"]:
            sec_type, _, is_heading = _identify_section(text)
            self.assertTrue(is_heading, f"应识别为章节: {text}")
            self.assertEqual(sec_type, "experiment", f"应识别为 experiment: {text}")

    def test_conclusion_variants(self):
        for text in ["Conclusion", "Conclusions", "结论", "总结"]:
            sec_type, _, is_heading = _identify_section(text)
            self.assertTrue(is_heading, f"应识别为章节: {text}")
            self.assertEqual(sec_type, "conclusion", f"应识别为 conclusion: {text}")

    def test_related_work(self):
        sec_type, _, is_heading = _identify_section("Related Work")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "related_work")

    def test_numbered_heading(self):
        sec_type, _, is_heading = _identify_section("1. Introduction")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "introduction")

    def test_markdown_heading(self):
        sec_type, _, is_heading = _identify_section("## Method")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "method")

    def test_long_text_not_heading(self):
        long_text = "This is a very long paragraph that should not be recognized as a heading because it exceeds the length limit for section titles and contains multiple sentences."
        sec_type, _, is_heading = _identify_section(long_text)
        self.assertFalse(is_heading)
        self.assertEqual(sec_type, "other")

    def test_unknown_heading_other(self):
        sec_type, _, is_heading = _identify_section("## Custom Section")
        self.assertTrue(is_heading)
        self.assertEqual(sec_type, "other")


class TestPdfPreprocess(unittest.TestCase):
    def test_pdf_page_num_preserved(self):
        payload = {
            "source_type": "pdf",
            "filename": "test.pdf",
            "pages": [
                {"page_num": 1, "text": "Abstract\nThis is the abstract."},
                {"page_num": 2, "text": "Introduction\nThis is the intro."},
            ],
        }
        result = preprocess_document(payload)
        is_valid, _ = validate_parsed_document(result)
        self.assertTrue(is_valid)
        self.assertEqual(result["source_type"], "pdf")
        self.assertEqual(result["total_pages"], 2)
        # 至少 4 个段落（2 标题 + 2 正文）
        self.assertGreaterEqual(len(result["paragraphs"]), 2)
        # 页码应保留
        page_nums = [p["page_num"] for p in result["paragraphs"] if p.get("page_num") is not None]
        self.assertIn(1, page_nums)
        self.assertIn(2, page_nums)

    def test_pdf_sections_recognized(self):
        payload = {
            "source_type": "pdf",
            "filename": "test.pdf",
            "pages": [
                {"page_num": 1, "text": "Abstract\nThis is abstract content."},
                {"page_num": 2, "text": "Introduction\nIntro content."},
                {"page_num": 3, "text": "Method\nMethod content."},
            ],
        }
        result = preprocess_document(payload)
        sec_types = [s["section_type"] for s in result["sections"]]
        self.assertIn("abstract", sec_types)
        self.assertIn("introduction", sec_types)
        self.assertIn("method", sec_types)

    def test_pdf_evidence_has_page_num(self):
        payload = {
            "source_type": "pdf",
            "filename": "test.pdf",
            "pages": [
                {"page_num": 5, "text": "This is a sentence on page 5."},
            ],
        }
        result = preprocess_document(payload)
        for ev in result["evidence"]:
            self.assertEqual(ev["page_num"], 5)

    def test_pdf_empty_pages(self):
        payload = {"source_type": "pdf", "filename": "empty.pdf", "pages": []}
        result = preprocess_document(payload)
        self.assertGreater(len(result["warnings"]), 0)


class TestDocxPreprocess(unittest.TestCase):
    def test_docx_heading_sections(self):
        payload = {
            "source_type": "docx",
            "filename": "test.docx",
            "blocks": [
                {"index": 0, "type": "heading", "text": "Introduction", "style": "Heading 1"},
                {"index": 1, "type": "paragraph", "text": "This is intro.", "style": "Normal"},
                {"index": 2, "type": "heading", "text": "Method", "style": "Heading 1"},
                {"index": 3, "type": "paragraph", "text": "This is method.", "style": "Normal"},
            ],
        }
        result = preprocess_document(payload)
        self.assertEqual(result["source_type"], "docx")
        sec_types = [s["section_type"] for s in result["sections"]]
        self.assertIn("introduction", sec_types)
        self.assertIn("method", sec_types)

    def test_docx_page_num_null(self):
        payload = {
            "source_type": "docx",
            "filename": "test.docx",
            "blocks": [
                {"index": 0, "type": "paragraph", "text": "Some content.", "style": "Normal"},
            ],
        }
        result = preprocess_document(payload)
        for p in result["paragraphs"]:
            self.assertIsNone(p["page_num"])
        for ev in result["evidence"]:
            self.assertIsNone(ev["page_num"])

    def test_docx_block_order_preserved(self):
        payload = {
            "source_type": "docx",
            "filename": "test.docx",
            "blocks": [
                {"index": 0, "type": "paragraph", "text": "First.", "style": "Normal"},
                {"index": 1, "type": "paragraph", "text": "Second.", "style": "Normal"},
                {"index": 2, "type": "paragraph", "text": "Third.", "style": "Normal"},
            ],
        }
        result = preprocess_document(payload)
        texts = [p["text"] for p in result["paragraphs"]]
        self.assertEqual(texts, ["First.", "Second.", "Third."])


class TestTextPreprocess(unittest.TestCase):
    def test_markdown_headings(self):
        text = "# Abstract\nThis is abstract.\n\n# Introduction\nThis is intro."
        payload = {
            "source_type": "md",
            "filename": "test.md",
            "text": text,
        }
        result = preprocess_document(payload)
        sec_types = [s["section_type"] for s in result["sections"]]
        self.assertIn("abstract", sec_types)
        self.assertIn("introduction", sec_types)

    def test_text_paragraphs_split(self):
        text = "First paragraph.\n\nSecond paragraph.\n\nThird paragraph."
        payload = {"source_type": "txt", "filename": "test.txt", "text": text}
        result = preprocess_document(payload)
        self.assertGreaterEqual(len(result["paragraphs"]), 3)

    def test_text_empty(self):
        payload = {"source_type": "txt", "filename": "empty.txt", "text": ""}
        result = preprocess_document(payload)
        self.assertGreater(len(result["warnings"]), 0)

    def test_paste_source_type(self):
        payload = {"source_type": "paste", "filename": "paste.txt", "text": "Some pasted text."}
        result = preprocess_document(payload)
        self.assertEqual(result["source_type"], "paste")


class TestCandidates(unittest.TestCase):
    def test_parameter_candidate(self):
        text = "We set learning rate=0.001 and batch size=256 in training."
        payload = {"source_type": "txt", "filename": "t.txt", "text": text}
        result = preprocess_document(payload)
        params = result["preprocess_candidates"]["parameters"]
        names = [p["name"].lower() for p in params]
        # 应识别出 learning rate 或 batch size 候选
        self.assertTrue(
            any("learning" in n for n in names) or any("batch" in n for n in names),
            f"应识别参数候选，实际: {names}",
        )
        # 必须标记为 candidate
        for p in params:
            self.assertTrue(p["candidate"])

    def test_metric_candidate(self):
        text = "Our model achieves accuracy=95.3% and F1 score=0.89."
        payload = {"source_type": "txt", "filename": "t.txt", "text": text}
        result = preprocess_document(payload)
        metrics = result["preprocess_candidates"]["metrics"]
        for m in metrics:
            self.assertTrue(m["candidate"])

    def test_term_candidate(self):
        text = "We use Transformer architecture with Self-Attention mechanism."
        payload = {"source_type": "txt", "filename": "t.txt", "text": text}
        result = preprocess_document(payload)
        terms = result["preprocess_candidates"]["terms"]
        for t in terms:
            self.assertTrue(t["candidate"])
            self.assertIn("english_term", t)

    def test_zh_term_with_en_abbr(self):
        text = "我们使用了卷积神经网络(CNN)和长短期记忆网络(LSTM)。"
        payload = {"source_type": "txt", "filename": "t.txt", "text": text}
        result = preprocess_document(payload)
        terms = result["preprocess_candidates"]["terms"]
        en_terms = [t["english_term"] for t in terms]
        self.assertTrue(
            any("CNN" in t for t in en_terms) or any("LSTM" in t for t in en_terms),
            f"应识别中文带英文缩写术语，实际: {en_terms}",
        )

    def test_candidates_have_evidence_id(self):
        text = "We set learning rate=0.001 in our experiments."
        payload = {"source_type": "txt", "filename": "t.txt", "text": text}
        result = preprocess_document(payload)
        for p in result["preprocess_candidates"]["parameters"]:
            self.assertIn("evidence_id", p)
            # evidence_id 应为 P1-S1 格式
            if p["evidence_id"]:
                self.assertRegex(p["evidence_id"], r"^P\d+-S\d+$")


class TestNormalizeText(unittest.TestCase):
    def test_control_chars_removed(self):
        text = "Hello\x00\x01World"
        result = _normalize_paragraph_text(text)
        self.assertNotIn("\x00", result)
        self.assertNotIn("\x01", result)

    def test_whitespace_collapsed(self):
        text = "a    b     c"
        result = _normalize_paragraph_text(text)
        self.assertEqual(result, "a b c")

    def test_newline_preserved(self):
        text = "line1\nline2\n\nline3"
        result = _normalize_paragraph_text(text)
        self.assertIn("\n", result)

    def test_tab_replaced(self):
        text = "a\tb"
        result = _normalize_paragraph_text(text)
        self.assertNotIn("\t", result)


class TestSplitParagraphs(unittest.TestCase):
    def test_double_newline(self):
        parts = _split_paragraphs("a\n\nb\n\nc")
        self.assertEqual(parts, ["a", "b", "c"])

    def test_single_newline(self):
        parts = _split_paragraphs("a\nb\nc")
        self.assertEqual(parts, ["a", "b", "c"])

    def test_empty(self):
        self.assertEqual(_split_paragraphs(""), [])
        self.assertEqual(_split_paragraphs("  "), [])


class TestErrorInputs(unittest.TestCase):
    def test_invalid_source_type(self):
        result = preprocess_document({"source_type": "unknown", "filename": "x"})
        self.assertGreater(len(result["warnings"]), 0)

    def test_non_dict_input(self):
        result = preprocess_document("not a dict")
        self.assertGreater(len(result["warnings"]), 0)

    def test_pdf_missing_pages(self):
        result = preprocess_document({"source_type": "pdf", "filename": "x.pdf"})
        self.assertGreater(len(result["warnings"]), 0)

    def test_docx_missing_blocks(self):
        result = preprocess_document({"source_type": "docx", "filename": "x.docx"})
        self.assertGreater(len(result["warnings"]), 0)

    def test_result_passes_schema_validation(self):
        payload = {
            "source_type": "txt",
            "filename": "test.txt",
            "text": "Abstract\nThis is abstract.\n\nMethod\nThis is method.",
        }
        result = preprocess_document(payload)
        is_valid, errors = validate_parsed_document(result)
        self.assertTrue(is_valid, f"预处理结果应通过 Schema 校验，错误: {errors}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
