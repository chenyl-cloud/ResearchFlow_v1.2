# -*- coding: utf-8 -*-
"""
ResearchFlow Local AI Backend 配置常量。

仅定义本机后端运行所需的基础配置，不包含任何敏感信息。
- HOST 固定为 127.0.0.1，禁止监听 0.0.0.0 或局域网地址。
- 不读取环境变量，不读取 .env 文件，不创建日志或用户数据目录。
"""

from typing import Final

APP_NAME: Final[str] = "ResearchFlow Local AI Backend"
APP_VERSION: Final[str] = "0.1.0"
HOST: Final[str] = "127.0.0.1"
PORT: Final[int] = 8000
API_PREFIX: Final[str] = "/api"
