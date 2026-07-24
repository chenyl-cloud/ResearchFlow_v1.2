# -*- coding: utf-8 -*-
"""
ResearchFlow Local AI Backend 包。

当前为 v1.1 核心集成迭代版本，包含：
- FastAPI 应用入口（main.py）
- 配置常量（config.py）
- Schema 校验（schemas.py）
- Key 会话管理（session_keys.py）
- Provider 抽象层（providers/）
- 分析服务（services/）

安全约束：
- 只监听 127.0.0.1
- Key 仅存于进程内存
- 不调用任何外部 API（除非用户主动触发）
"""
