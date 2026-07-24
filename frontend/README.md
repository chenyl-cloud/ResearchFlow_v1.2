# ResearchFlow v1.2 前端

## 概述

ResearchFlow v1.2 前端是本地科研论文 AI 讲解工具的用户界面，配合 FastAPI 后端提供完整的论文分析体验。

**Provider 状态**：
- DeepSeek：真实连接与分析已验收（默认）
- GLM：实验性（代码、Mock 测试和错误诊断已完成；真实连接因上游限流/超时暂缓）

## 架构说明

- 单页应用（SPA），基于原生 HTML/CSS/JavaScript
- 通过 fetch API 与本地后端（127.0.0.1:8000）通信
- 文档导入：PDF/DOCX/TXT/MD 文件和粘贴文本
- 13 模块讲解结果渲染
- 长论文分块确认与进度展示
- Markdown/JSON 导出

## 核心文件

```
frontend/
├── index.html              # 主页面
├── styles.css              # 样式表
├── js/
│   ├── version.js          # 版本管理（防止浏览器缓存）
│   ├── document_importer.js # 文档导入模块
│   ├── explanation_renderer.js # 讲解结果渲染器
│   ├── chunk_confirm_dialog.js # 分块确认对话框
│   ├── exporter.js         # Markdown/JSON 导出器
│   ├── ai_panel.js         # AI 面板交互
│   └── app.js              # 前端主逻辑
└── tests/
    ├── test_cases.js       # 离线规则测试用例
    └── test_runner.html    # 测试运行页面
```

## 功能模块

### 1. DocumentImporter（文档导入）
- PDF/DOCX/TXT/MD 文件导入
- 直接粘贴文本
- 文件大小限制检查
- 扫描 PDF 检测

### 2. ExplanationRenderer（讲解渲染）
- 13 模块结构化展示
- 证据映射与跳转
- 不同类型内容样式区分

### 3. ChunkConfirmDialog（分块确认）
- 长论文分块预览
- 跳过块选择
- 请求数预估

### 4. Exporter（导出）
- Markdown 报告导出
- JSON 数据导出
- 敏感信息过滤

### 5. AIPanel（AI 面板）
- Provider 选择（DeepSeek/GLM）
- API Key 管理
- 模型配置
- 连接测试

## 安全特性

- API Key 仅通过 fetch 发送至本地后端内存
- 不使用 localStorage/sessionStorage/IndexedDB/Cookie
- 发送后立即清空输入框
- 所有动态文本使用 textContent，不使用 innerHTML

## 前端缓存控制

- 后端返回 `Cache-Control: no-store` 头
- 所有 JS/CSS 资源添加版本参数（?v=1.2.0）
- 版本号集中管理在 version.js

## 使用方式

1. 启动后端服务（见根目录 README.md）
2. 浏览器访问 http://127.0.0.1:8000
3. 选择 AI Provider 并输入 API Key
4. 导入论文文件或粘贴文本
5. 点击「开始分析」
6. 查看 13 模块讲解结果
7. 可选：导出 Markdown/JSON 报告