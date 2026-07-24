# -*- coding: utf-8 -*-
"""
ResearchFlow AI Provider 抽象层。

支持的 Provider：
- DeepSeek (https://api.deepseek.com)
- GLM (https://open.bigmodel.cn/api/paas/v4/)

所有 Provider 继承 BaseProvider，使用 OpenAI SDK 进行调用。
API Key 仅存于 Provider 实例的 _api_key 字段（进程内存），
进程退出后自动失效。
"""

from backend.providers.base import BaseProvider, ProviderError
from backend.providers.deepseek import DeepSeekProvider
from backend.providers.glm import GLMProvider

__all__ = [
    "BaseProvider",
    "ProviderError",
    "DeepSeekProvider",
    "GLMProvider",
    "get_provider",
    "list_providers",
]


def get_provider(provider_id: str, api_key: str, model: str = "") -> BaseProvider:
    """根据 provider_id 创建 Provider 实例。"""
    pid = (provider_id or "").strip().lower()
    if pid == "deepseek":
        return DeepSeekProvider(api_key=api_key, model=model or DeepSeekProvider.DEFAULT_MODEL)
    if pid == "glm":
        return GLMProvider(api_key=api_key, model=model or GLMProvider.DEFAULT_MODEL)
    raise ProviderError("unsupported_provider", f"不支持的 Provider: {provider_id}", retryable=False)


def list_providers() -> dict:
    """返回所有 Provider 的元信息（不含 Key）。"""
    return {
        "deepseek": {
            "display_name": DeepSeekProvider.DISPLAY_NAME,
            "default_model": DeepSeekProvider.DEFAULT_MODEL,
            "available_models": list(DeepSeekProvider.AVAILABLE_MODELS),
            "base_url": DeepSeekProvider.DEFAULT_BASE_URL,
        },
        "glm": {
            "display_name": GLMProvider.DISPLAY_NAME,
            "default_model": GLMProvider.DEFAULT_MODEL,
            "available_models": list(GLMProvider.AVAILABLE_MODELS),
            "base_url": GLMProvider.DEFAULT_BASE_URL,
        },
    }
