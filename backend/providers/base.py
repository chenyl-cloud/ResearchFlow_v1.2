# -*- coding: utf-8 -*-
"""
ResearchFlow AI Provider 抽象基类。

所有 Provider 必须继承此类并实现：
- test_connection(): 测试 Key 是否有效
- analyze(): 非流式分析
- stream_analyze(): 流式分析（v1.1 可降级为非流式）
- normalize_error(): 统一错误类型映射

安全约束：
- API Key 仅存于实例的 _api_key 字段（进程内存）
- 不在异常信息中包含 Key
- 不在日志中记录 Key 或请求正文
"""

from __future__ import annotations

import asyncio
from abc import ABC, abstractmethod
from typing import Any, AsyncIterator, Dict, Optional


class ProviderError(Exception):
    """Provider 统一异常。

    Attributes:
        error_type: 统一错误类型字符串
        message: 用户可见错误消息（不含 Key 或敏感信息）
        retryable: 是否可由用户确认后重试
        status_code: HTTP 状态码（如 401/402/429），未知时为 0
    """

    def __init__(
        self,
        error_type: str,
        message: str,
        retryable: bool = False,
        status_code: int = 0,
    ) -> None:
        super().__init__(message)
        self.error_type = error_type
        self.message = message
        self.retryable = retryable
        self.status_code = status_code

    def to_dict(self) -> Dict[str, Any]:
        """转为可序列化字典（用于 API 响应）。"""
        return {
            "error_type": self.error_type,
            "message": self.message,
            "retryable": self.retryable,
            "status_code": self.status_code,
        }


class BaseProvider(ABC):
    """AI Provider 抽象基类。"""

    DISPLAY_NAME: str = "Base Provider"
    DEFAULT_BASE_URL: str = ""
    DEFAULT_MODEL: str = ""
    AVAILABLE_MODELS: tuple = ()

    def __init__(
        self,
        api_key: str,
        model: str,
        base_url: str = "",
        timeout: float = 90.0,
        max_output_tokens: int = 6000,
        temperature: float = 0.1,
    ) -> None:
        if not api_key or not isinstance(api_key, str):
            raise ProviderError(
                "auth_failed",
                "未配置 API Key，请先在页面输入 Key。",
                retryable=False,
                status_code=401,
            )
        self._api_key: Optional[str] = api_key
        self._model = model or self.DEFAULT_MODEL
        self._base_url = base_url or self.DEFAULT_BASE_URL
        self._timeout = timeout
        self._max_output_tokens = max_output_tokens
        self._temperature = temperature
        self._last_usage: Optional[Dict[str, Any]] = None

    # ----- 公共属性 -----
    @property
    def provider_id(self) -> str:
        return "base"

    @property
    def display_name(self) -> str:
        return self.DISPLAY_NAME

    @property
    def model(self) -> str:
        return self._model

    @property
    def base_url(self) -> str:
        return self._base_url

    def get_usage(self) -> Optional[Dict[str, Any]]:
        """获取上次请求的 Token 用量。"""
        return self._last_usage

    def clear_key(self) -> None:
        """显式清除内存中的 Key 引用。"""
        if self._api_key is not None:
            self._api_key = ""
        self._api_key = None

    def set_max_output_tokens(self, tokens: int) -> None:
        """动态设置最大输出 tokens。

        子类可覆盖以提供 v1.2 专用上限。BaseProvider 默认接受任意正值，
        但仍受 Provider 实际模型限制约束。
        """
        if isinstance(tokens, int) and tokens > 0:
            self._max_output_tokens = tokens

    # ----- 抽象方法 -----
    @abstractmethod
    async def test_connection(self) -> Dict[str, Any]:
        """测试 API Key 和连接是否有效。

        返回: {success: bool, message: str, model: str}
        """
        raise NotImplementedError

    @abstractmethod
    async def analyze(self, system_prompt: str, user_prompt: str) -> Dict[str, Any]:
        """非流式分析。

        返回: {content: str, usage: Dict, model: str}
        """
        raise NotImplementedError

    @abstractmethod
    async def stream_analyze(
        self, system_prompt: str, user_prompt: str
    ) -> AsyncIterator[str]:
        """流式分析，逐块返回文本。v1.1 可降级为非流式单次返回。"""
        raise NotImplementedError

    @abstractmethod
    def normalize_error(self, error: Exception) -> ProviderError:
        """将 Provider 特定异常转换为统一 ProviderError。"""
        raise NotImplementedError

    # ----- 通用辅助 -----
    @staticmethod
    def _redact_key(text: str) -> str:
        """从文本中擦除可能的 API Key 片段（防御性）。"""
        if not text:
            return ""
        import re
        # 擦除 sk- 开头的连续长字符串
        cleaned = re.sub(r"sk-[A-Za-z0-9_\-]{6,}", "sk-***REDACTED***", text)
        # 擦除明显的 Bearer Token
        cleaned = re.sub(r"Bearer\s+[A-Za-z0-9_\-\.]{10,}", "Bearer ***REDACTED***", cleaned)
        return cleaned

    @staticmethod
    async def _run_with_timeout(coro, timeout: float, on_timeout_msg: str) -> Any:
        """带超时的协程执行。"""
        try:
            return await asyncio.wait_for(coro, timeout=timeout)
        except asyncio.TimeoutError as exc:
            raise ProviderError("timeout", on_timeout_msg, retryable=True) from exc
