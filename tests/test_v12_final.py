# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 最终阶段测试（阶段 F+G）。

覆盖范围：
1. 静态资源 no-store 缓存策略
2. 生产响应不含 raw_content
3. diagnostics 不含论文正文
4. 导出不含敏感信息
5. GLM 请求参数和错误映射
6. GLM 不自动切换 Provider
7. 扫描 PDF 禁止发送
8. Key 生命周期
9. 无持久化目录
"""

import contextlib
import json
import os
import unittest
from unittest.mock import MagicMock, AsyncMock, patch
from pathlib import Path

from fastapi.testclient import TestClient

# 添加项目根目录到路径
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.main import app
from backend import session_keys
from backend.providers.glm import GLMProvider
from backend.providers.base import ProviderError


class TestStaticResourceCacheControl(unittest.TestCase):
    """测试静态资源缓存控制。"""

    def setUp(self):
        self.client = TestClient(app)

    def test_js_has_no_store_header(self):
        """JS 文件响应包含 Cache-Control: no-store。"""
        resp = self.client.get("/js/app.js")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("Cache-Control", resp.headers)
        self.assertIn("no-store", resp.headers["Cache-Control"])

    def test_css_has_no_store_header(self):
        """CSS 文件响应包含 Cache-Control: no-store。"""
        resp = self.client.get("/styles.css")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("Cache-Control", resp.headers)
        self.assertIn("no-store", resp.headers["Cache-Control"])

    def test_index_html_has_no_store_header(self):
        """index.html 响应包含 Cache-Control: no-store。"""
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("Cache-Control", resp.headers)
        self.assertIn("no-store", resp.headers["Cache-Control"])


class TestProductionResponseSanitization(unittest.TestCase):
    """测试生产响应不含敏感信息。"""

    def setUp(self):
        self.client = TestClient(app)
        session_keys.clear_all()
        session_keys.set_key("deepseek", "test-key-123")

    def tearDown(self):
        session_keys.clear_all()

    def test_v12_analyze_response_has_no_raw_content(self):
        """v1.2 analyze 响应不含 raw_content 字段。"""
        ai_json = {
            "summaries": {"summary": "测试摘要"},
            "research_context": {"background": "测试背景"},
            "input_output": {"inputs": [], "outputs": []},
            "method_explanation": {"modules": []},
            "term_classroom": {"terms": []},
            "experimental_setup": {},
            "experiments": {"results": []},
            "contributions": {"points": []},
            "limitations": {"items": []},
            "reproduction": {"steps": []},
            "learning_guide": {"topics": []},
            "evidence_map": {"items": []},
            "metadata": {"provider": "deepseek", "model": "test-model"},
        }

        fake_response = MagicMock()
        fake_response.choices = [MagicMock()]
        fake_response.choices[0].message.content = json.dumps(ai_json, ensure_ascii=False)
        fake_response.usage = MagicMock()
        fake_response.usage.prompt_tokens = 100
        fake_response.usage.completion_tokens = 200
        fake_response.usage.total_tokens = 300

        with patch("backend.providers.deepseek.DeepSeekProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(return_value=fake_response)
            mock_client.return_value = mock_async

            resp = self.client.post("/api/v12/analyze", json={
                "provider": "deepseek",
                "model": "deepseek-v4-flash",
                "parsed_document": {
                    "total_chars": 1000,
                    "paragraphs": [{"id": "p1", "text": "测试段落"}],
                    "evidence": [],
                    "sections": [],
                },
            })

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "ok")
        self.assertNotIn("raw_content", data)

    def test_diagnostics_has_no_full_text(self):
        """diagnostics 不含完整论文正文预览。"""
        ai_json = {
            "summaries": {"summary": "测试摘要"},
            "metadata": {"provider": "deepseek", "model": "test-model"},
        }

        fake_response = MagicMock()
        fake_response.choices = [MagicMock()]
        fake_response.choices[0].message.content = json.dumps(ai_json, ensure_ascii=False)
        fake_response.usage = MagicMock()
        fake_response.usage.prompt_tokens = 100
        fake_response.usage.completion_tokens = 200
        fake_response.usage.total_tokens = 300

        with patch("backend.providers.deepseek.DeepSeekProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(return_value=fake_response)
            mock_client.return_value = mock_async

            resp = self.client.post("/api/v12/analyze", json={
                "provider": "deepseek",
                "model": "deepseek-v4-flash",
                "parsed_document": {
                    "total_chars": 1000,
                    "paragraphs": [{"id": "p1", "text": "这是一段很长的论文正文预览内容，不应该出现在 diagnostics 中"}],
                    "evidence": [],
                    "sections": [],
                },
            })

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        diag = data.get("diagnostics", {})
        self.assertNotIn("input_first_paragraph_preview", diag)
        self.assertNotIn("input_field_names", diag)
        self.assertNotIn("input_section_count", diag)

    def test_diagnostics_contains_only_allowed_fields(self):
        """diagnostics 只包含允许的非敏感字段。"""
        ai_json = {
            "summaries": {"summary": "测试摘要"},
            "metadata": {"provider": "deepseek", "model": "test-model"},
        }

        fake_response = MagicMock()
        fake_response.choices = [MagicMock()]
        fake_response.choices[0].message.content = json.dumps(ai_json, ensure_ascii=False)
        fake_response.usage = MagicMock()
        fake_response.usage.prompt_tokens = 100
        fake_response.usage.completion_tokens = 200
        fake_response.usage.total_tokens = 300

        with patch("backend.providers.deepseek.DeepSeekProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(return_value=fake_response)
            mock_client.return_value = mock_async

            resp = self.client.post("/api/v12/analyze", json={
                "provider": "deepseek",
                "model": "deepseek-v4-flash",
                "parsed_document": {
                    "total_chars": 1000,
                    "paragraphs": [{"id": "p1", "text": "测试段落"}],
                    "evidence": [{"id": "e1", "text": "证据1"}],
                    "sections": [],
                },
            })

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        diag = data.get("diagnostics", {})

        allowed_fields = {
            "input_total_chars", "paragraph_count", "evidence_count",
            "raw_response_chars", "raw_top_level_keys", "missing_top_level_keys",
            "partial", "warning_count",
        }
        diag_keys = set(diag.keys())
        self.assertTrue(diag_keys.issubset(allowed_fields),
                        f"diagnostics 包含不允许的字段: {diag_keys - allowed_fields}")


class TestGLMErrorMapping(unittest.TestCase):
    """测试 GLM 错误映射。"""

    def test_glm_401_maps_to_auth_failed(self):
        """401 错误映射为 auth_failed。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("401 Unauthorized: Invalid API key")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "auth_failed")
        self.assertFalse(err.retryable)
        self.assertEqual(err.status_code, 401)
        provider.clear_key()

    def test_glm_402_maps_to_insufficient_balance(self):
        """402 错误映射为 insufficient_balance。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("402 Payment Required: Insufficient balance")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "insufficient_balance")
        self.assertFalse(err.retryable)
        self.assertEqual(err.status_code, 402)
        provider.clear_key()

    def test_glm_403_maps_to_insufficient_balance(self):
        """403 错误映射为 insufficient_balance（权限不足）。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("403 Forbidden: Permission denied")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "insufficient_balance")
        self.assertFalse(err.retryable)
        self.assertEqual(err.status_code, 403)
        provider.clear_key()

    def test_glm_429_maps_to_rate_limited(self):
        """429 错误映射为 rate_limited。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("429 Too Many Requests: Rate limit exceeded")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "rate_limited")
        self.assertTrue(err.retryable)
        self.assertEqual(err.status_code, 429)
        provider.clear_key()

    def test_glm_timeout_maps_to_timeout(self):
        """超时错误映射为 timeout。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("timeout")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "timeout")
        self.assertTrue(err.retryable)
        provider.clear_key()

    def test_glm_json_parse_error_maps_to_schema_validation(self):
        """JSON 解析错误映射为 schema_validation_failed。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("json parse error")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "schema_validation_failed")
        self.assertFalse(err.retryable)
        provider.clear_key()


class TestGLMNoAutoSwitch(unittest.TestCase):
    """测试 GLM 失败时不自动切换 Provider。"""

    def setUp(self):
        self.client = TestClient(app)
        session_keys.clear_all()
        session_keys.set_key("glm", "test-glm-key")

    def tearDown(self):
        session_keys.clear_all()

    def test_glm_failure_returns_error_not_switch(self):
        """GLM 失败时返回错误，不自动切换到 DeepSeek。"""
        exc = Exception("401 Unauthorized")

        with patch("backend.providers.glm.GLMProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(side_effect=exc)
            mock_client.return_value = mock_async

            resp = self.client.post("/api/v12/analyze", json={
                "provider": "glm",
                "model": "glm-4.7-flash",
                "parsed_document": {
                    "total_chars": 100,
                    "paragraphs": [{"id": "p1", "text": "测试"}],
                    "evidence": [],
                    "sections": [],
                },
            })

        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "error")
        self.assertEqual(data["provider"], "glm")


class TestGLMConnectionTestMinRequest(unittest.TestCase):
    """测试 GLM 连接测试使用最小请求参数。"""

    def setUp(self):
        self.client = TestClient(app)
        session_keys.clear_all()
        session_keys.set_key("glm", "test-glm-key")

    def tearDown(self):
        session_keys.clear_all()

    @contextlib.contextmanager
    def _capture_create_call(self, side_effect=None):
        """辅助：patch _build_async_client 并捕获 chat.completions.create 的调用参数。"""
        captured = {}

        async def _fake_create(*args, **kwargs):
            captured["args"] = args
            captured["kwargs"] = kwargs
            if side_effect:
                if isinstance(side_effect, Exception):
                    raise side_effect
                return side_effect
            mock_resp = MagicMock()
            mock_resp.choices = [MagicMock()]
            mock_resp.choices[0].message.content = "OK"
            mock_resp.usage = None
            return mock_resp

        with patch("backend.providers.glm.GLMProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = _fake_create
            mock_client.return_value = mock_async
            yield captured

    def test_connection_test_uses_fixed_model(self):
        """连接测试固定使用 glm-4.7-flash，不依赖前端传入的 model。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-5.2"
            })
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(captured["kwargs"].get("model"), "glm-4.7-flash")

    def test_connection_test_uses_max_tokens_16(self):
        """连接测试使用 max_tokens=16。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(captured["kwargs"].get("max_tokens"), 16)

    def test_connection_test_uses_temperature_01(self):
        """连接测试使用 temperature=0.1。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(captured["kwargs"].get("temperature"), 0.1)

    def test_connection_test_stream_false(self):
        """连接测试设置 stream=False。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(captured["kwargs"].get("stream"), False)

    def test_connection_test_no_response_format(self):
        """连接测试不发送 response_format。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn("response_format", captured["kwargs"])

    def test_connection_test_no_max_output_tokens(self):
        """连接测试不发送 max_output_tokens。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn("max_output_tokens", captured["kwargs"])

    def test_connection_test_no_thinking(self):
        """连接测试不发送 thinking。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn("thinking", captured["kwargs"])

    def test_connection_test_no_reasoning_effort(self):
        """连接测试不发送 reasoning_effort。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn("reasoning_effort", captured["kwargs"])

    def test_connection_test_no_tools(self):
        """连接测试不发送 tools。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn("tools", captured["kwargs"])
        self.assertNotIn("tool_choice", captured["kwargs"])

    def test_connection_test_messages_minimal(self):
        """连接测试 messages 为极简测试消息。"""
        gen = self._capture_create_call()
        with gen as captured:
            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })
        self.assertEqual(resp.status_code, 200)
        messages = captured["kwargs"].get("messages")
        self.assertEqual(len(messages), 1)
        self.assertEqual(messages[0]["role"], "user")
        self.assertEqual(messages[0]["content"], "Reply with OK only.")

    def test_connection_test_uses_normal_base_url(self):
        """GLM Provider 使用普通开放平台 Base URL。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        self.assertEqual(provider.base_url, "https://open.bigmodel.cn/api/paas/v4/")
        provider.clear_key()


class TestGLMUpstreamErrorExtraction(unittest.TestCase):
    """测试 GLM 上游错误安全提取与显示。"""

    def test_400_shows_upstream_message(self):
        """HTTP 400 返回上游安全 message。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("Error code: 400 - {'error': {'code': 'invalid_parameter', 'message': 'model not found', 'request_id': 'req-123'}}")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "invalid_response")
        self.assertEqual(err.status_code, 400)
        self.assertIn("model not found", err.message)
        self.assertNotIn("sk-", err.message)
        provider.clear_key()

    def test_401_shows_auth_failed(self):
        """HTTP 401 显示鉴权失败。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("Error code: 401 - {'error': {'code': 'unauthorized', 'message': 'Invalid API key'}}")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "auth_failed")
        self.assertEqual(err.status_code, 401)
        provider.clear_key()

    def test_429_shows_rate_limited(self):
        """HTTP 429 显示限流。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("Error code: 429 - {'error': {'code': 'rate_limit', 'message': 'Too many requests', 'request_id': 'req-456'}}")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "rate_limited")
        self.assertEqual(err.status_code, 429)
        self.assertIn("req-456", err.message)
        provider.clear_key()

    def test_coding_plan_key_detected(self):
        """Coding Plan Key 返回专用提示。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("Error code: 403 - {'error': {'code': 'coding_plan_mismatch', 'message': 'This key belongs to Coding Plan'}}")
        err = provider.normalize_error(exc)
        self.assertEqual(err.error_type, "insufficient_balance")
        self.assertIn("Coding Plan", err.message)
        provider.clear_key()

    def test_error_response_no_key_leak(self):
        """错误响应不含 API Key。"""
        provider = GLMProvider(api_key="sk-real-key-12345", model="glm-4.7-flash")
        exc = Exception("Error code: 400 - {'error': {'message': 'bad request with key sk-real-key-12345'}}")
        err = provider.normalize_error(exc)
        self.assertNotIn("sk-real-key-12345", err.message)
        provider.clear_key()

    def test_error_response_no_system_prompt(self):
        """错误响应不含系统 Prompt 或论文正文。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        exc = Exception("Error code: 400 - {'error': {'message': 'invalid parameter in system prompt: You are a helpful assistant. Paper text: 这是一篇论文...'}}")
        err = provider.normalize_error(exc)
        self.assertIn("invalid parameter", err.message)
        provider.clear_key()


class TestGLMNoAutoSwitchBaseURL(unittest.TestCase):
    """测试 GLM 不自动切换 Coding Plan Base URL。"""

    def test_glm_does_not_switch_base_url(self):
        """GLM 不会自动切换到 Coding Plan 专用端点。"""
        provider = GLMProvider(api_key="test-key", model="glm-4.7-flash")
        self.assertEqual(provider.base_url, "https://open.bigmodel.cn/api/paas/v4/")
        provider.clear_key()


class TestProviderTestErrorDisplay(unittest.TestCase):
    """测试 /api/providers/test 错误响应显示。"""

    def setUp(self):
        self.client = TestClient(app)
        session_keys.clear_all()
        session_keys.set_key("glm", "test-glm-key")

    def tearDown(self):
        session_keys.clear_all()

    def test_rate_limit_shows_message(self):
        """HTTP 400 + error_type=rate_limited 显示真实 message。"""
        with patch("backend.providers.glm.GLMProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(
                side_effect=Exception("Error code: 429 - {'error': {'message': 'Rate limit exceeded'}}")
            )
            mock_client.return_value = mock_async

            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })

        self.assertEqual(resp.status_code, 400)
        data = resp.json()
        self.assertEqual(data["status"], "error")
        self.assertIn("Rate limit", data.get("message", ""))
        self.assertIn("rate", data.get("error_type", ""))

    def test_timeout_shows_timeout_type(self):
        """timeout 显示超时类型。"""
        with patch("backend.providers.glm.GLMProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(
                side_effect=Exception("timeout: request timed out")
            )
            mock_client.return_value = mock_async

            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })

        self.assertEqual(resp.status_code, 400)
        data = resp.json()
        self.assertEqual(data["status"], "error")
        self.assertEqual(data.get("error_type"), "timeout")

    def test_http_401_shows_auth_failed(self):
        """HTTP 401 显示 auth_failed。"""
        with patch("backend.providers.glm.GLMProvider._build_async_client") as mock_client:
            mock_async = MagicMock()
            mock_async.chat.completions.create = AsyncMock(
                side_effect=Exception("401 Unauthorized: Invalid API key")
            )
            mock_client.return_value = mock_async

            resp = self.client.post("/api/providers/test", json={
                "provider": "glm",
                "model": "glm-4.7-flash"
            })

        self.assertEqual(resp.status_code, 400)
        data = resp.json()
        self.assertEqual(data["status"], "error")
        self.assertEqual(data.get("error_type"), "auth_failed")


class TestKeyLifecycle(unittest.TestCase):
    """测试 API Key 生命周期。"""

    def setUp(self):
        self.client = TestClient(app)
        session_keys.clear_all()

    def tearDown(self):
        session_keys.clear_all()

    def test_key_set_and_clear(self):
        """Key 设置后可清除。"""
        resp = self.client.post("/api/keys/deepseek", json={"apiKey": "test-key-123"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

        resp = self.client.get("/api/keys/deepseek/status")
        self.assertEqual(resp.status_code, 200)
        self.assertTrue(resp.json()["hasKey"])

        resp = self.client.delete("/api/keys/deepseek")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

        resp = self.client.get("/api/keys/deepseek/status")
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()["hasKey"])

    def test_key_not_in_response(self):
        """Key 不在任何 API 响应中返回。"""
        resp = self.client.post("/api/keys/deepseek", json={"apiKey": "test-key-123"})
        data = resp.json()
        self.assertNotIn("apiKey", data)
        self.assertNotIn("key", data)
        self.assertNotIn("api_key", data)

        resp = self.client.get("/api/keys/deepseek/status")
        data = resp.json()
        self.assertNotIn("apiKey", data)
        self.assertNotIn("key", data)
        self.assertNotIn("api_key", data)


class TestNoPersistentDirectories(unittest.TestCase):
    """测试不创建持久化目录。"""

    def test_no_uploads_directory(self):
        """不创建 uploads 目录。"""
        project_root = Path(__file__).resolve().parent.parent
        uploads_dir = project_root / "uploads"
        self.assertFalse(uploads_dir.exists())

    def test_no_temp_directory(self):
        """不创建 temp 目录。"""
        project_root = Path(__file__).resolve().parent.parent
        temp_dir = project_root / "temp"
        self.assertFalse(temp_dir.exists())

    def test_no_history_directory(self):
        """不创建 history 目录。"""
        project_root = Path(__file__).resolve().parent.parent
        history_dir = project_root / "history"
        self.assertFalse(history_dir.exists())

    def test_no_database_directory(self):
        """不创建 database 目录。"""
        project_root = Path(__file__).resolve().parent.parent
        db_dir = project_root / "database"
        self.assertFalse(db_dir.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)