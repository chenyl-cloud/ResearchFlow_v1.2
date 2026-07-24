# -*- coding: utf-8 -*-
"""
ResearchFlow 后端服务层。

包含：
- prompt_service: Prompt 组装与防注入
- analysis_service: AI 分析编排（调用 Provider + Schema 校验 + evidence 校验）
"""

from backend.services.prompt_service import (
    build_system_prompt,
    build_user_prompt,
    MAX_INPUT_LENGTH,
)
from backend.services.analysis_service import analyze_with_provider

__all__ = [
    "build_system_prompt",
    "build_user_prompt",
    "MAX_INPUT_LENGTH",
    "analyze_with_provider",
]
