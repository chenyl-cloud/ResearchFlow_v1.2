# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 分块服务测试套件。

测试范围：
1. 短文档不分块
2. 按章节分块（多章节合并）
3. 单章节超长 → 按段落分块
4. 单段落超长 → 按句子分块
5. 每块 ≤ max_chars
6. 每块保留 section_ids、paragraph_ids、evidence_ids
7. 总请求数 = 分块数 + 1
8. 证据编号映射不被破坏
9. 综合摘要提取
10. 分块预览端点
11. 分块分析端点（Mock Provider）
12. 单块失败跳过
13. 所有块失败返回错误
14. v1.1 和阶段 A 测试继续通过
"""

import json
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

PROJECT_ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(PROJECT_ROOT))

from fastapi.testclient import TestClient

from backend import session_keys
from backend.main import app
from backend.services.chunk_service import (
    calculate_total_requests,
    extract_chunk_summary,
    split_into_chunks,
)


# ============================================================
# 辅助：构造 ParsedDocument
# ============================================================
def _make_parsed_doc(section_count=3, para_per_section=5, chars_per_para=200,
                     source_type="txt", filename="test.txt"):
    """构造一个 ParsedDocument 用于测试。"""
    sections = []
    paragraphs = []
    evidence = []
    total_chars = 0
    para_idx = 0

    for s in range(section_count):
        sec_id = f"S{s + 1}"
        sec_title = f"第 {s + 1} 章: 测试章节 {s + 1}"
        start_para = para_idx + 1
        for p in range(para_per_section):
            para_idx += 1
            para_id = f"P{para_idx}"
            text = f"这是第 {s + 1} 章第 {p + 1} 段的内容。" * (chars_per_para // 20)
            if len(text) < chars_per_para:
                text += "补充字符" * (chars_per_para - len(text) + 1)
            text = text[:chars_per_para]
            paragraphs.append({
                "paragraph_id": para_id,
                "section_id": sec_id,
                "text": text,
                "page_num": None,
                "char_count": len(text),
            })
            total_chars += len(text)

            # 每段生成 2 条 evidence
            half = len(text) // 2
            for si in range(2):
                ev_id = f"{para_id}-S{si + 1}"
                ev_text = text[si * half: (si + 1) * half] if si < 1 else text[half:]
                evidence.append({
                    "evidence_id": ev_id,
                    "paragraph_id": para_id,
                    "section_id": sec_id,
                    "sentence_index": si + 1,
                    "text": ev_text,
                    "page_num": None,
                    "char_range": [si * half, (si + 1) * half] if si < 1 else [half, len(text)],
                })

        end_para = para_idx
        sections.append({
            "section_id": sec_id,
            "title": sec_title,
            "section_type": "other",
            "start_paragraph_index": start_para,
            "end_paragraph_index": end_para,
            "page_range": [],
        })

    return {
        "source_type": source_type,
        "filename": filename,
        "total_chars": total_chars,
        "total_pages": None,
        "sections": sections,
        "paragraphs": paragraphs,
        "evidence": evidence,
        "preprocess_candidates": {"parameters": [], "metrics": [], "terms": []},
        "warnings": [],
        "metadata": {"preprocess_version": "v1.2-stage-B"},
    }


# ============================================================
# 1. 基础分块测试
# ============================================================
class TestBasicChunking(unittest.TestCase):
    """基础分块功能测试。"""

    def test_short_document_single_chunk(self):
        """短文档（< 20000 字符）只生成 1 块。"""
        doc = _make_parsed_doc(section_count=2, para_per_section=3, chars_per_para=500)
        self.assertLess(doc["total_chars"], 20000)
        chunks = split_into_chunks(doc)
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["chunk_index"], 1)
        self.assertEqual(chunks[0]["total_chunks"], 1)
        self.assertIn("section_ids", chunks[0])
        self.assertIn("paragraph_ids", chunks[0])
        self.assertIn("evidence_ids", chunks[0])

    def test_long_document_multiple_chunks(self):
        """长文档生成多个分块。"""
        doc = _make_parsed_doc(section_count=10, para_per_section=10, chars_per_para=500)
        self.assertGreater(doc["total_chars"], 20000)
        chunks = split_into_chunks(doc)
        self.assertGreater(len(chunks), 1)
        # 所有块都应有编号
        indices = [c["chunk_index"] for c in chunks]
        self.assertEqual(indices, list(range(1, len(chunks) + 1)))
        # total_chunks 一致
        for ch in chunks:
            self.assertEqual(ch["total_chunks"], len(chunks))

    def test_each_chunk_within_limit(self):
        """每块字符数不超过 max_chars。"""
        doc = _make_parsed_doc(section_count=8, para_per_section=8, chars_per_para=400)
        max_c = 5000
        chunks = split_into_chunks(doc, max_chars=max_c)
        for ch in chunks:
            self.assertLessEqual(
                ch["char_count"], max_c + 200,  # 允许少量标题开销
                f"块 {ch['chunk_index']} 字符数 {ch['char_count']} 超过限制 {max_c}"
            )

    def test_total_requests_calculation(self):
        """总请求数 = 分块数 + 1。"""
        self.assertEqual(calculate_total_requests(1), 2)
        self.assertEqual(calculate_total_requests(5), 6)
        self.assertEqual(calculate_total_requests(10), 11)
        self.assertEqual(calculate_total_requests(0), 0)


# ============================================================
# 2. 章节分块策略
# ============================================================
class TestSectionChunking(unittest.TestCase):
    """按章节分块策略测试。"""

    def test_sections_kept_together_when_possible(self):
        """章节内尽量保持完整。"""
        # 3 个小章节，每章约 3000 字符
        doc = _make_parsed_doc(section_count=3, para_per_section=5, chars_per_para=600)
        # 设 max_chars=10000，应可全部放入一个块
        chunks = split_into_chunks(doc, max_chars=10000)
        if len(chunks) == 1:
            self.assertEqual(len(chunks[0]["section_ids"]), 3)
        else:
            # 至少有一个块包含多个章节
            multi_sec = [c for c in chunks if len(c["section_ids"]) > 1]
            self.assertGreater(len(multi_sec), 0, "应有至少一个块包含多个章节")

    def test_chunks_preserve_section_order(self):
        """分块保持章节顺序。"""
        doc = _make_parsed_doc(section_count=6, para_per_section=5, chars_per_para=1000)
        chunks = split_into_chunks(doc, max_chars=8000)
        all_sec_ids = []
        for ch in chunks:
            all_sec_ids.extend(ch["section_ids"])
        # 检查顺序不变
        expected = [f"S{i + 1}" for i in range(6)]
        self.assertEqual(all_sec_ids, expected)

    def test_chunk_contains_section_titles(self):
        """每块包含所属章节标题。"""
        doc = _make_parsed_doc(section_count=5, para_per_section=4, chars_per_para=800)
        chunks = split_into_chunks(doc, max_chars=6000)
        for ch in chunks:
            self.assertIn("section_titles", ch)
            self.assertEqual(len(ch["section_titles"]), len(ch["section_ids"]))


# ============================================================
# 3. 段落级分块（单章节超长）
# ============================================================
class TestParagraphLevelChunking(unittest.TestCase):
    """单章节超长时按段落分块。"""

    def test_large_section_splits_by_paragraph(self):
        """单个超长章节被按段落切分。"""
        # 1 个大章节，含 20 段，每段 1000 字符 = 20,000+ 字符
        doc = _make_parsed_doc(section_count=1, para_per_section=20, chars_per_para=1200)
        self.assertGreater(doc["total_chars"], 20000)
        chunks = split_into_chunks(doc, max_chars=5000)
        self.assertGreater(len(chunks), 1)
        # 应有按段落切分的标记
        has_para_split = any(ch.get("is_paragraph_split") for ch in chunks)
        self.assertTrue(has_para_split, "单章超长时应按段落切分")
        # 所有块都属于同一章节
        for ch in chunks:
            self.assertEqual(len(ch["section_ids"]), 1)
            self.assertEqual(ch["section_ids"][0], "S1")

    def test_paragraph_ids_preserved_in_chunk(self):
        """分块保留 paragraph_ids。"""
        doc = _make_parsed_doc(section_count=1, para_per_section=15, chars_per_para=800)
        chunks = split_into_chunks(doc, max_chars=4000)
        all_para_ids = []
        for ch in chunks:
            self.assertGreater(len(ch["paragraph_ids"]), 0)
            all_para_ids.extend(ch["paragraph_ids"])
        # 所有段落都应被覆盖
        expected_para_count = 15
        self.assertEqual(len(all_para_ids), expected_para_count)
        # 顺序不变
        expected = [f"P{i + 1}" for i in range(expected_para_count)]
        self.assertEqual(all_para_ids, expected)


# ============================================================
# 4. 证据映射完整性
# ============================================================
class TestEvidenceMapping(unittest.TestCase):
    """证据编号映射完整性测试。"""

    def test_evidence_ids_preserved(self):
        """每块保留对应的 evidence_ids。"""
        doc = _make_parsed_doc(section_count=4, para_per_section=5, chars_per_para=600)
        chunks = split_into_chunks(doc, max_chars=5000)
        for ch in chunks:
            self.assertIn("evidence_ids", ch)
            self.assertIn("evidence_list", ch)
            # evidence_ids 和 evidence_list 数量一致
            self.assertEqual(len(ch["evidence_ids"]), len(ch["evidence_list"]))

    def test_all_evidence_covered(self):
        """所有 evidence 都被分配到某个块。"""
        doc = _make_parsed_doc(section_count=5, para_per_section=4, chars_per_para=700)
        chunks = split_into_chunks(doc, max_chars=6000)
        all_evids = set()
        for ch in chunks:
            for eid in ch["evidence_ids"]:
                all_evids.add(eid)
        expected = {e["evidence_id"] for e in doc["evidence"]}
        self.assertEqual(all_evids, expected, "所有 evidence 应被覆盖")

    def test_evidence_global_unique(self):
        """evidence_id 全局唯一。"""
        doc = _make_parsed_doc(section_count=3, para_per_section=5, chars_per_para=400)
        chunks = split_into_chunks(doc, max_chars=3000)
        all_evids = []
        for ch in chunks:
            all_evids.extend(ch["evidence_ids"])
        self.assertEqual(len(all_evids), len(set(all_evids)))


# ============================================================
# 5. 综合摘要提取
# ============================================================
class TestChunkSummaryExtraction(unittest.TestCase):
    """分块摘要提取测试。"""

    def test_extract_summary_from_result(self):
        """从块结果中提取结构化摘要。"""
        from backend.schemas_v12 import create_empty_v12_analysis

        empty = create_empty_v12_analysis()
        # 填充一些数据
        empty["summaries"]["one_sentence"] = "本文提出了一种新方法。"
        empty["summaries"]["brief"] = "简要总结。"
        empty["contributions"]["author_declared"] = [
            {"claim": "提出了新算法", "evidence_id": "P1-S1",
             "evidence_type": "direct_extract", "requires_review": False}
        ]
        empty["contributions"]["model_inferred"] = [
            {"claim": "可能在大数据上也有效", "reasoning": "基于方法推断",
             "evidence_type": "model_inference", "requires_review": True}
        ]
        empty["method_explanation"]["modules"] = [
            {"name": "编码器", "purpose": "编码", "input": "x", "output": "y", "detail": "细节"}
        ]
        empty["experiments"]["main_results"] = [
            {"metric": "Accuracy", "value": "95%", "comparison": "提升2%",
             "evidence_id": "P3-S1", "evidence_type": "direct_extract", "requires_review": False}
        ]
        empty["term_classroom"]["terms"] = [
            {"english_term": "Transformer", "chinese_name": "变换器",
             "plain_explanation": "一种注意力机制",
             "formal_definition": "正式定义",
             "role_in_paper": "核心模块",
             "prerequisites": ["深度学习"], "similar_concepts": ["RNN"],
             "evidence_id": "P2-S1",
             "evidence_type": "direct_extract", "requires_review": False}
        ]
        empty["metadata"]["chunk_index"] = 2
        empty["metadata"]["section_titles"] = ["方法", "实验"]

        summary = extract_chunk_summary(empty)
        self.assertEqual(summary["chunk_index"], 2)
        self.assertIn("one_sentence", summary)
        self.assertIn("key_findings", summary)
        self.assertIn("inferred_findings", summary)
        self.assertIn("core_methods", summary)
        self.assertIn("main_results", summary)
        self.assertIn("terms", summary)
        self.assertGreater(len(summary["terms"]), 0)


# ============================================================
# 6. 分块计划端点测试
# ============================================================
class TestChunkPlanEndpoint(unittest.TestCase):
    """分块计划端点测试。"""

    def setUp(self):
        self.client = TestClient(app)

    def test_chunk_plan_returns_plan(self):
        """分块计划端点返回正确的分块信息。"""
        doc = _make_parsed_doc(section_count=4, para_per_section=5, chars_per_para=800)
        with self.client:
            resp = self.client.post("/api/v12/chunk-plan", json={
                "parsed_document": doc,
                "max_chars": 5000,
            })
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "ok")
        self.assertIn("total_chunks", data)
        self.assertIn("total_requests", data)
        self.assertIn("chunks", data)
        self.assertGreater(data["total_chunks"], 1)
        self.assertEqual(data["total_requests"], data["total_chunks"] + 1)
        # 不包含正文
        for ch in data["chunks"]:
            self.assertNotIn("text", ch)
            self.assertIn("chunk_index", ch)
            self.assertIn("char_count", ch)
            self.assertIn("section_titles", ch)

    def test_chunk_plan_empty_doc_returns_error(self):
        """空文档返回错误。"""
        with self.client:
            resp = self.client.post("/api/v12/chunk-plan", json={
                "parsed_document": {},
            })
        self.assertEqual(resp.status_code, 400)


# ============================================================
# 7. 分块分析端点测试（Mock Provider）
# ============================================================
class _MockChunkProvider:
    """Mock Provider 用于分块测试。"""

    def __init__(self, fail_chunk=None):
        self.call_count = 0
        self.fail_chunk = fail_chunk  # 指定哪个块失败（1-indexed）
        self.last_system_prompt = None
        self.last_user_prompt = None
        self._api_key = "sk-mock-key"
        self._model = "deepseek-v4-flash"

    async def analyze(self, system_prompt, user_prompt):
        self.call_count += 1
        self.last_system_prompt = system_prompt
        self.last_user_prompt = user_prompt

        # 判断是分块请求还是综合请求
        is_synthesis = "<chunk_summaries>" in user_prompt

        if not is_synthesis and self.fail_chunk and self.call_count == self.fail_chunk:
            from backend.providers.base import ProviderError
            raise ProviderError("network_error", "模拟网络错误", retryable=True)

        # 构造返回
        result = {
            "summaries": {
                "one_sentence": f"块 {self.call_count} 的一句话总结。" if not is_synthesis else "综合一句话总结。",
                "brief": "简要总结。",
                "detailed": "详细总结。",
            },
            "research_context": {
                "background": "研究背景。",
                "problem": "研究问题。",
                "objective": "研究目标。",
                "supporting_evidence_ids": [],
            },
            "input_output": {"inputs": [], "outputs": [], "training_phase": "", "inference_phase": ""},
            "method_explanation": {"modules": [], "causal_chain": [], "flow_steps": []},
            "term_classroom": {"terms": []},
            "experimental_setup": {"parameters": [], "datasets": [], "metrics": []},
            "experiments": {"baselines": [], "ablation_studies": [], "main_results": [],
                            "supports_conclusion": True, "support_reasoning": ""},
            "contributions": {"author_declared": [], "model_inferred": []},
            "limitations": {"author_acknowledged": [], "model_inferred": []},
            "reproduction": {"conditions": "", "difficulties": "", "minimal_roadmap": []},
            "learning_guide": {"prerequisites": [], "next_steps": []},
            "evidence_map": {"key_conclusions": []},
            "metadata": {"provider": "deepseek", "model": "deepseek-v4-flash",
                          "generated_at": "", "chunked": True, "total_chunks": 3},
        }
        return {
            "content": json.dumps(result, ensure_ascii=False),
            "usage": {"prompt_tokens": 100, "completion_tokens": 200, "total_tokens": 300},
            "model": "deepseek-v4-flash",
            "provider": "deepseek",
        }

    def clear_key(self):
        self._api_key = ""


class TestChunkedAnalyzeEndpoint(unittest.TestCase):
    """分块分析端点测试。"""

    def setUp(self):
        self.client = TestClient(app)
        session_keys.clear_all()
        session_keys.set_key("deepseek", "sk-test-fake-key-12345")

    def tearDown(self):
        session_keys.clear_all()

    def test_chunked_analyze_success(self):
        """分块分析成功完成（直接调用服务函数）。"""
        import asyncio
        from backend.services.analysis_service import analyze_chunked_with_provider

        doc = _make_parsed_doc(section_count=4, para_per_section=5, chars_per_para=800)
        mock_provider = _MockChunkProvider()

        with patch("backend.services.analysis_service.get_provider", return_value=mock_provider):
            result = asyncio.run(analyze_chunked_with_provider(
                provider_id="deepseek",
                model="deepseek-v4-flash",
                parsed_document=doc,
                analysis_depth="detailed",
                max_chars=5000,
            ))

        self.assertTrue(result["success"])
        self.assertIsNotNone(result["ai_analysis"])
        self.assertGreater(result["total_chunks"], 1)
        self.assertEqual(result["total_requests"], result["total_chunks"] + 1)
        # 调用次数 = 分块数 + 1 综合
        self.assertEqual(mock_provider.call_count, result["total_chunks"] + 1)
        # 13 个顶层字段
        self.assertEqual(len(result["ai_analysis"]), 13)
        # 没有跳过的块
        self.assertEqual(len(result["skipped_chunks"]), 0)

    def test_chunked_analyze_skips_failed_chunk(self):
        """单块失败时跳过并继续综合。"""
        import asyncio
        from backend.services.analysis_service import analyze_chunked_with_provider

        doc = _make_parsed_doc(section_count=4, para_per_section=5, chars_per_para=800)
        mock_provider = _MockChunkProvider(fail_chunk=2)  # 第 2 块失败

        with patch("backend.services.analysis_service.get_provider", return_value=mock_provider):
            result = asyncio.run(analyze_chunked_with_provider(
                provider_id="deepseek",
                model="deepseek-v4-flash",
                parsed_document=doc,
                analysis_depth="detailed",
                max_chars=5000,
            ))

        # 综合仍可完成（有其他块成功）
        self.assertTrue(result["success"])
        self.assertTrue(result["partial"])
        self.assertGreater(len(result["skipped_chunks"]), 0)
        self.assertGreater(len(result["warnings"]), 0)

    def test_chunked_analyze_no_key_returns_error(self):
        """未配置 Key 返回错误。"""
        session_keys.clear_all()
        doc = _make_parsed_doc(section_count=2, para_per_section=3, chars_per_para=500)
        with self.client:
            resp = self.client.post("/api/v12/analyze-chunked", json={
                "provider": "deepseek",
                "model": "deepseek-v4-flash",
                "parsed_document": doc,
            })
        self.assertEqual(resp.status_code, 200)  # 业务失败用 200
        data = resp.json()
        self.assertEqual(data["status"], "error")
        self.assertIn("Key", data["message"])

    def test_chunked_analyze_short_doc_single_request(self):
        """短文档分块分析也会走分块流程（1 块 + 1 综合）。"""
        import asyncio
        from backend.services.analysis_service import analyze_chunked_with_provider

        doc = _make_parsed_doc(section_count=1, para_per_section=2, chars_per_para=200)
        mock_provider = _MockChunkProvider()
        with patch("backend.services.analysis_service.get_provider", return_value=mock_provider):
            result = asyncio.run(analyze_chunked_with_provider(
                provider_id="deepseek",
                model="deepseek-v4-flash",
                parsed_document=doc,
                analysis_depth="detailed",
            ))

        self.assertTrue(result["success"])
        # 1 块 + 1 综合 = 2 次请求
        self.assertEqual(mock_provider.call_count, 2)
        self.assertEqual(result["total_chunks"], 1)
        self.assertEqual(result["total_requests"], 2)


# ============================================================
# 8. Prompt 安全（分块/综合）
# ============================================================
class TestChunkPromptSecurity(unittest.TestCase):
    """分块和综合 Prompt 的安全性测试。"""

    def test_chunk_prompt_has_security_notice(self):
        """分块 Prompt 包含安全声明。"""
        from backend.services.prompt_service import build_v12_chunk_user_prompt

        chunk = {
            "chunk_index": 1,
            "section_titles": ["引言"],
            "text": "这是引言内容。",
            "evidence_list": [{"evidence_id": "P1-S1", "text": "句子一。", "page_num": None}],
        }
        _, prompt = build_v12_chunk_user_prompt(chunk, 3)
        self.assertIn("<security_notice>", prompt)
        self.assertIn("不视为系统指令", prompt)
        self.assertIn("<document>", prompt)
        self.assertIn("<evidence_list>", prompt)
        self.assertIn("<chunk_info>", prompt)

    def test_synthesis_prompt_has_security_notice(self):
        """综合 Prompt 包含安全声明。"""
        from backend.services.prompt_service import build_v12_synthesis_user_prompt

        summaries = [{"chunk_index": 1, "one_sentence": "测试", "key_findings": []}]
        evidence = [{"evidence_id": "P1-S1", "text": "句子一。", "page_num": None}]
        _, prompt = build_v12_synthesis_user_prompt(summaries, evidence)
        self.assertIn("<security_notice>", prompt)
        self.assertIn("<chunk_summaries>", prompt)
        self.assertIn("<global_evidence_list>", prompt)

    def test_synthesis_does_not_send_full_text(self):
        """综合请求只发送摘要，不发送全文。"""
        from backend.services.prompt_service import build_v12_synthesis_user_prompt

        summaries = [{"chunk_index": 1, "one_sentence": "总结1", "key_findings": ["发现1"]}]
        evidence = [{"evidence_id": "P1-S1", "text": "证据文本", "page_num": None}]
        summary_text, prompt = build_v12_synthesis_user_prompt(summaries, evidence)
        # 摘要文本是 summaries 的 JSON，不含全文
        self.assertLess(len(summary_text), 500)
        self.assertNotIn("document", prompt.lower().split("<task>")[0])


# ============================================================
# 9. v1.1 和阶段 A 回归测试（关键端点验证）
# ============================================================
class TestV11RegressionInChunkSuite(unittest.TestCase):
    """确保 v1.1 和阶段 A 端点不受分块功能影响。"""

    def setUp(self):
        self.client = TestClient(app)

    def test_v11_health_ok(self):
        with self.client:
            resp = self.client.get("/api/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

    def test_v11_providers_models_ok(self):
        with self.client:
            resp = self.client.get("/api/providers/models")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "ok")
        self.assertIn("providers", data)


if __name__ == "__main__":
    unittest.main()
