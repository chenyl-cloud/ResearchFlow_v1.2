# -*- coding: utf-8 -*-
"""
ResearchFlow API Key 会话管理模块。

安全约束：
1. Key 仅存于本模块的 _session_keys 字典（进程内存）
2. Key 不写入磁盘、不写入日志、不写入错误信息
3. Key 不通过 API 返回给前端
4. 进程退出后 Key 自动清除
5. 不读取系统环境变量或旧 secrets.toml

支持的 provider_id：
- deepseek
- glm
"""

from typing import Dict, Tuple

# ============================================================
# 内存中的 Key 存储（模块级变量，进程退出即清除）
# ============================================================
_session_keys: Dict[str, str] = {}

# 支持的 Provider 列表
SUPPORTED_PROVIDERS: Tuple[str, ...] = ("deepseek", "glm")


def _validate_provider(provider_id: str) -> bool:
    """校验 provider_id 是否受支持。"""
    return provider_id in SUPPORTED_PROVIDERS


def set_key(provider_id: str, api_key: str) -> bool:
    """
    设置 Provider 的 API Key（仅内存）。

    参数:
        provider_id: "deepseek" 或 "glm"
        api_key: API Key 字符串

    返回:
        bool: 是否设置成功
    """
    if not _validate_provider(provider_id):
        return False
    if not api_key or not isinstance(api_key, str):
        return False
    # 直接存入内存字典
    _session_keys[provider_id] = api_key
    return True


def get_key(provider_id: str) -> str:
    """
    获取 Key。不存在时返回空字符串。

    注意：此函数仅供后端 Provider 调用，不得用于 API 响应。
    """
    return _session_keys.get(provider_id, "")


def clear_key(provider_id: str) -> bool:
    """清除指定 Provider 的 Key。"""
    if provider_id in _session_keys:
        # 先清空值，再删除键，减少 Key 在内存中残留时间
        _session_keys[provider_id] = ""
        del _session_keys[provider_id]
        return True
    return False


def clear_all() -> None:
    """清除所有 Key。服务停止时调用。"""
    for k in list(_session_keys.keys()):
        _session_keys[k] = ""
    _session_keys.clear()


def get_status(provider_id: str) -> str:
    """
    返回 Key 状态：未配置 / 已配置。

    不返回 Key 内容，仅返回状态字符串。
    """
    if not _validate_provider(provider_id):
        return "未知 Provider"
    return "已配置" if _session_keys.get(provider_id) else "未配置"


def is_configured(provider_id: str) -> bool:
    """检查指定 Provider 的 Key 是否已配置。"""
    return bool(_session_keys.get(provider_id))
