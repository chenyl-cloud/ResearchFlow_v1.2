# ResearchFlow v1.2 本地 AI 论文讲解助手

## 版本

- **ResearchFlow v1.2** 论文讲解型助手重构版
- 个人科研论文 AI 讲解工具（本机运行）
- DeepSeek 真实连接与分析已验收
- GLM（实验性）：代码、Mock 测试和错误诊断已完成；真实连接因上游限流/超时暂缓
- 13 模块结构化论文讲解
- PDF/DOCX/TXT/MD 文件导入支持
- 长论文自动分块分析

## 目录结构

```
backend
│  ├─ __init__.py
│  ├─ main.py              # FastAPI 应用入口（所有 API 端点）
│  ├─ config.py            # 配置常量（HOST=127.0.0.1）
│  ├─ schemas.py           # v1.1 Schema（兼容）
│  ├─ schemas_v12.py       # v1.2 13 模块结构化分析结果 Schema
│  ├─ session_keys.py      # API Key 进程内存管理
│  ├─ providers
│  │  ├─ __init__.py
│  │  ├─ base.py           # BaseProvider 抽象基类
│  │  ├─ deepseek.py       # DeepSeek Provider
│  │  └─ glm.py            # 智谱 GLM Provider
│  └─ services
│     ├─ __init__.py
│     ├─ prompt_service.py # Prompt 组装与防注入
│     ├─ analysis_service.py # AI 分析编排
│     ├─ preprocess_service.py # 文档预处理（分段、证据构建）
│     ├─ chunk_service.py  # 长论文分块策略
│     └─ evidence_service.py # 证据映射与验证
├─ frontend
│  ├─ index.html           # 主页面
│  ├─ styles.css           # 样式表
│  ├─ js
│  │  ├─ version.js        # 版本管理（防止浏览器缓存）
│  │  ├─ document_importer.js # 文档导入（PDF/DOCX/TXT/MD/粘贴）
│  │  ├─ explanation_renderer.js # 13 模块讲解结果渲染
│  │  ├─ chunk_confirm_dialog.js # 分块确认对话框
│  │  ├─ exporter.js       # Markdown/JSON 导出
│  │  ├─ ai_panel.js       # AI 面板交互
│  │  └─ app.js            # 前端主逻辑
│  ├─ tests
│  │  ├─ test_cases.js     # 离线规则测试
│  │  └─ test_runner.html  # 测试运行页面
│  └─ README.md
├─ tests
│  ├─ __init__.py
│  ├─ test_backend.py      # 后端测试
│  ├─ test_analysis_service_v12.py # v1.2 分析服务测试
│  ├─ test_chunk_service.py # 分块服务测试
│  ├─ test_document_parser.py # 文档解析测试
│  ├─ test_evidence_service.py # 证据服务测试
│  ├─ test_preprocess_service.py # 预处理服务测试
│  ├─ test_schemas_v12.py  # v1.2 Schema 测试
│  └─ run_tests.py         # 测试运行器
├─ start_researchflow.bat  # 一键启动脚本
├─ requirements.txt        # 依赖列表
├─ .gitignore
└─ README.md               # 本文档
```

## 功能

### 核心功能

- **13 模块结构化论文讲解**：
  - 总结、研究背景与问题、输入输出与训练推理、方法模块与因果链、术语课堂
  - 实验设置、实验结果、贡献、局限性、复现路径、学习指南、证据地图、元数据
- **多文件格式支持**：PDF（文本型）、DOCX、TXT、Markdown、直接粘贴文本
- **长论文分块分析**：超过 20,000 字符自动分块，综合分析各块摘要
- **双 Provider 支持**：DeepSeek（默认）、GLM（可选）
- **证据映射**：每个结论可追溯到原文段落
- **Markdown/JSON 导出**：结构化讲解结果导出

### 安全特性

- API Key 仅存于后端进程内存，不写入磁盘
- 不进入浏览器 localStorage/sessionStorage/IndexedDB/Cookie
- 生产响应不含 raw_content、完整论文正文、系统 Prompt
- 只监听 127.0.0.1，不监听 0.0.0.0
- 服务退出后 Key 和状态自动清除

## 支持的文件格式

| 格式 | 最大大小 | 说明 |
|------|----------|------|
| PDF | 15 MB | 文本型 PDF，扫描件自动检测并禁止发送 |
| DOCX | 10 MB | 保留段落、表格、标题顺序 |
| TXT | 2 MB | 浏览器本地读取 |
| MD | 2 MB | 浏览器本地读取 |
| 粘贴文本 | 200,000 字符 | 直接输入文本框 |

## 127.0.0.1 的含义

服务仅监听本机回环地址（127.0.0.1），意味着：
- 只有本机浏览器可以访问
- 局域网内其他设备无法访问
- 互联网无法访问
- 不向外部暴露任何端口

**数据处理说明**：
- 文件读取、文本提取、预处理和证据构建在本机完成
- 用户确认后，选定文本发送至 DeepSeek 或 GLM API
- API Key 仅存于后端进程内存

## API Key 生命周期

1. 用户在页面输入框手动输入 Key
2. 通过 fetch 发送到 http://127.0.0.1:8000/api/keys/{provider}
3. 后端存入 `session_keys` 模块级字典（进程内存）
4. 前端输入框立即清空
5. Key 用于后续 AI 请求的 Authorization Header
6. 用户点击「清除 Key」或按 Ctrl+C 停止服务时清除
7. 服务退出后 Key 自动失效

## 文件和论文内容处理

- 文件通过浏览器 FileReader 读取或直接发送二进制到后端
- PDF/DOCX 使用 pypdf/python-docx 在后端解析
- 解析结果（parsed_document）由后端持有，仅存于进程内存
- 不保存到磁盘、不创建 uploads/temp/history 目录
- 页面刷新后文档状态丢失（需重新导入）
- 新文档导入时清除旧文档状态

## DeepSeek/GLM 使用方式

### 默认 Provider

- **DeepSeek** 为默认 Provider（真实连接与分析已验收）
- 默认模型：deepseek-v4-flash
- Base URL：https://api.deepseek.com

### 可选 Provider

- **GLM** 为可选 Provider（实验性）
- 默认模型：glm-4.7-flash
- Base URL：https://open.bigmodel.cn/api/paas/v4/
- 使用前需在页面选择 GLM 并输入 API Key
- **注意**：GLM 代码、Mock 测试和错误诊断已完成；真实连接因上游限流/超时暂缓，不影响 DeepSeek 主流程使用

### 模型列表

模型列表从 Provider 配置动态读取，不在前端硬编码。

## 短论文和长论文流程

### 短论文（≤ 20,000 字符）

1. 导入文档 → 解析 → 预处理（分段、证据构建）
2. 单次调用 /api/v12/analyze
3. 总请求数 = 1
4. 直接返回 13 模块讲解结果

### 长论文（> 20,000 字符）

1. 导入文档 → 解析 → 预处理
2. 调用 /api/v12/chunk-plan 计算分块方案
3. 调用 /api/v12/analyze-chunked 执行分块分析
4. 分块数 N，总请求数 = N + 1（每块 1 次 + 综合 1 次）
5. 综合请求仅使用各块结构化摘要，不重复发送全文

## 导出方式

- **Markdown 导出**：结构化讲解结果，不含敏感信息
- **JSON 导出**：完整 v1.2 Schema 数据，不含 raw_content、API Key、系统 Prompt
- 导出由用户主动点击触发
- 文件名仅作为显示元数据，不作为路径

## 已知限制

- **扫描 PDF**：无可提取文字时自动识别，禁止发送给模型
- **双栏 PDF**：文本提取顺序可能不准确
- **表格**：复杂表格可能丢失格式信息
- **公式**：LaTeX 公式保留文本形式，不渲染
- **图片**：不支持图片内容分析
- **长论文**：单块最大 20,000 字符，超长章节按段落切分

## 后端 API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/health | 健康检查 |
| POST | /api/keys/{provider} | 设置 API Key |
| DELETE | /api/keys/{provider} | 清除 API Key |
| GET | /api/keys/{provider}/status | 查询 Key 状态 |
| GET | /api/providers/models | 获取可用模型列表 |
| POST | /api/providers/test | 测试 Provider 连接 |
| POST | /api/parse/pdf | PDF 解析 |
| POST | /api/parse/docx | DOCX 解析 |
| POST | /api/parse/text | 文本解析 |
| POST | /api/v12/preprocess | 文档预处理 |
| POST | /api/v12/chunk-plan | 分块计划 |
| POST | /api/v12/analyze | 单次分析（短文档） |
| POST | /api/v12/analyze-chunked | 分块分析（长文档） |

支持的 Provider：`deepseek`、`glm`

## 启动方式

### 一键启动

双击 `start_researchflow.bat`，脚本会：
1. 使用项目自身 `.venv`
2. 启动 FastAPI 后端（仅监听 127.0.0.1:8000）
3. 健康检查通过后打开浏览器
4. 不自动输入 Key

### 手动启动

```
uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

访问地址：http://127.0.0.1:8000

## 停止方式

在运行窗口中按 `Ctrl + C`，服务会：
- 清除所有 API Key
- 释放 8000 端口
- 无残留进程

## 依赖

- fastapi==0.139.1
- uvicorn==0.51.0
- openai==2.45.0
- pypdf==5.6.1
- python-docx==1.1.2

## 测试

### 后端测试（Mock，不调用真实 API）

```
.venv\Scripts\python.exe tests\run_tests.py
```

所有测试均使用 Mock，不调用真实 DeepSeek 或 GLM API。

## 安全边界

- 只监听 127.0.0.1，不监听 0.0.0.0
- 不启用 CORS（同源）
- 不读取系统环境变量、.env 或 secrets.toml
- API Key 仅存于进程内存
- 不记录请求正文或 Key
- 不在错误响应中包含 Key
- 生产响应不含 raw_content 和论文正文预览
- 不自动发送任何 AI 请求（均由用户点击触发）
- 不自动重试付费请求
- 不创建 uploads/temp/history/database 等持久化目录

## v1.2 完成状态

### 已完成

- [x] 本机 FastAPI 运行（仅监听 127.0.0.1）
- [x] PDF/DOCX/TXT/MD/粘贴文本导入
- [x] DeepSeek 真实论文分析（已验收）
- [x] 13 模块结构化讲解
- [x] 证据映射与验证（可跳回原文）
- [x] 长论文分块分析（>20,000 字符自动分块）
- [x] Markdown/JSON 导出
- [x] 内存 Key 管理（不持久化）
- [x] 无历史记录和无论文持久化
- [x] 前端缓存修复（no-store + 版本参数）
- [x] 生产响应脱敏（不含 raw_content、论文正文、系统 Prompt）
- [x] 安全与隐私审计
- [x] 311 项测试全部通过

### 暂缓项

- [ ] GLM 真实连接稳定性（代码、Mock 测试和错误诊断已完成；真实连接因上游限流/超时暂缓）
- [ ] 扫描 PDF OCR
- [ ] 图像、图表和公式理解
- [ ] 复杂双栏 PDF 排版恢复

## 真实 API 人工验收

### DeepSeek（已验收）

以下步骤已手动执行验证：

1. 双击 `start_researchflow.bat` 启动服务
2. 导入或粘贴一段论文文本
3. 在 API Key 输入框手动输入 DeepSeek API Key
4. 点击「测试连接」，确认连接成功
5. 点击「开始分析」，确认 13 模块讲解结果正确渲染
6. 点击「清除 Key」，确认状态变为未配置
7. **重要**：不把 Key 发给 TRAE、聊天、GitHub 或写入任何文件
8. 测试完成后按 `Ctrl+C` 关闭服务

### GLM（实验性，未真实验收）

GLM 代码、Mock 测试和错误诊断已完成，真实连接受上游限流/超时影响暂缓。使用时需注意：

- 选择 GLM Provider 并输入 API Key
- 连接测试可能因上游限流返回 429 错误
- 不影响 DeepSeek 主流程使用