# -*- coding: utf-8 -*-
"""
DeepSeek API Provider。

核验来源：https://api-docs.deepseek.com/
- Base URL (OpenAI 格式): https://api.deepseek.com
- 推荐模型: deepseek-v4-flash, deepseek-v4-pro
- 即将弃用: deepseek-chat, deepseek-reasoner
- JSON 输出: response_format={"type": "json_object"}
- OpenAI SDK 兼容

错误码映射：
- 401 → auth_failed (Key 无效)
- 402 → insufficient_balance (余额不足)
- 429 → rate_limited (限流)
- 4xx (其他) → invalid_response
- 超时 → timeout
- 连接错误 → network_error
"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator, Dict, Optional

from backend.providers.base import BaseProvider, ProviderError


class DeepSeekProvider(BaseProvider):
    """DeepSeek API Provider。"""

    DISPLAY_NAME = "DeepSeek"
    DEFAULT_BASE_URL = "https://api.deepseek.com"
    DEFAULT_MODEL = "deepseek-v4-flash"
    AVAILABLE_MODELS = ("deepseek-v4-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner")

    # v1.2 输出 13 模块完整 JSON 需要更大输出窗口
    # 6000 tokens 会导致 JSON 截断，所有模块显示"论文未提供"
    V12_MAX_OUTPUT_TOKENS = 8000   # brief 模式
    V12_DETAILED_MAX_OUTPUT_TOKENS = 16000  # detailed 模式

    @property
    def provider_id(self) -> str:
        return "deepseek"

    def _build_client(self):
        """构造 OpenAI SDK 客户端（同步版，按需创建）。"""
        from openai import OpenAI
        return OpenAI(
            api_key=self._api_key or "missing",
            base_url=self._base_url,
            timeout=self._timeout,
        )

    def _build_async_client(self):
        """构造 OpenAI SDK 异步客户端。"""
        from openai import AsyncOpenAI
        return AsyncOpenAI(
            api_key=self._api_key or "missing",
            base_url=self._base_url,
            timeout=self._timeout,
        )

    def set_max_output_tokens(self, tokens: int) -> None:
        """动态设置最大输出 tokens（v1.2 detailed 模式需要更大窗口）。"""
        if isinstance(tokens, int) and tokens > 0:
            self._max_output_tokens = tokens

    async def test_connection(self) -> Dict[str, Any]:
        """测试 Key 是否有效（发送最简 chat 请求）。"""
        try:
            client = self._build_async_client()
            response = await self._run_with_timeout(
                client.chat.completions.create(
                    model=self._model,
                    messages=[{"role": "user", "content": "ping"}],
                    max_tokens=4,
                    temperature=0.0,
                ),
                timeout=min(self._timeout, 30.0),
                on_timeout_msg="DeepSeek 连接测试超时，请检查网络或稍后重试。",
            )
            return {
                "success": True,
                "message": "DeepSeek 连接成功。",
                "model": self._model,
                "provider": self.provider_id,
            }
        except ProviderError:
            raise
        except Exception as exc:
            err = self.normalize_error(exc)
            raise err from exc

    async def analyze(self, system_prompt: str, user_prompt: str) -> Dict[str, Any]:
        """非流式分析，要求 JSON 输出。"""
        try:
            client = self._build_async_client()
            response = await self._run_with_timeout(
                client.chat.completions.create(
                    model=self._model,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    response_format={"type": "json_object"},
                    max_tokens=self._max_output_tokens,
                    temperature=self._temperature,
                ),
                timeout=self._timeout,
                on_timeout_msg="DeepSeek 请求超时，请稍后重试或缩短输入内容。",
            )
            content = ""
            if response and response.choices:
                content = response.choices[0].message.content or ""
            usage: Dict[str, Any] = {}
            if response and getattr(response, "usage", None):
                usage = {
                    "prompt_tokens": getattr(response.usage, "prompt_tokens", 0),
                    "completion_tokens": getattr(response.usage, "completion_tokens", 0),
                    "total_tokens": getattr(response.usage, "total_tokens", 0),
                }
            self._last_usage = usage
            return {
                "content": content,
                "usage": usage,
                "model": self._model,
                "provider": self.provider_id,
            }
        except ProviderError:
            raise
        except Exception as exc:
            raise self.normalize_error(exc) from exc

    async def stream_analyze(
        self, system_prompt: str, user_prompt: str
    ) -> AsyncIterator[str]:
        """v1.1 流式降级为非流式单次返回。"""
        result = await self.analyze(system_prompt, user_prompt)
        yield result.get("content", "")

    def normalize_error(self, error: Exception) -> ProviderError:
        """将 DeepSeek/OpenAI SDK 异常映射为 ProviderError。"""
        msg = str(error) if error else ""
        # 防止 Key 出现在错误信息中
        msg = self._redact_key(msg)
        msg_lower = msg.lower()

        # OpenAI SDK 的 APIStatusError 通常有 status_code 属性
        status_code = 0
        for attr in ("status_code", "code", "http_status"):
            v = getattr(error, attr, None)
            if isinstance(v, int):
                status_code = v
                break

        # 从消息体推断
        if status_code == 0:
            if "401" in msg or "authentication" in msg_lower or "unauthorized" in msg_lower:
                status_code = 401
            elif "402" in msg or "balance" in msg_lower or "insufficient" in msg_lower:
                status_code = 402
            elif "429" in msg or "rate" in msg_lower:
                status_code = 429
            elif "413" in msg or "too long" in msg_lower or "context length" in msg_lower:
                status_code = 413
            elif "timeout" in msg_lower or "timed out" in msg_lower:
                return ProviderError("timeout", "请求超时，请稍后重试。", retryable=True)
            elif "connection" in msg_lower or "network" in msg_lower or "apierror" in msg_lower:
                return ProviderError("network_error", "网络连接错误，请检查网络后重试。", retryable=True)

        if status_code == 401:
            return ProviderError("auth_failed", "API Key 无效或已过期，请检查后重新输入。", retryable=False, status_code=401)
        if status_code == 402:
            return ProviderError("insufficient_balance", "账户余额不足，请充值后再使用。", retryable=False, status_code=402)
        if status_code == 429:
            return ProviderError("rate_limited", "请求过于频繁，请稍后再试。", retryable=True, status_code=429)
        if status_code == 413:
            return ProviderError("context_length_exceeded", "输入过长，请缩短发送范围。", retryable=False, status_code=413)
        if 400 <= status_code < 500:
            return ProviderError("invalid_response", f"请求被拒绝（HTTP {status_code}）。", retryable=False, status_code=status_code)
        if status_code >= 500:
            return ProviderError("network_error", f"服务端错误（HTTP {status_code}），请稍后重试。", retryable=True, status_code=status_code)

        # JSON 解析类错误
        if "json" in msg_lower or "parse" in msg_lower:
            return ProviderError("schema_validation_failed", "AI 响应格式错误，无法解析为 JSON。", retryable=False)

        return ProviderError("unknown", msg or "未知错误。", retryable=False)
