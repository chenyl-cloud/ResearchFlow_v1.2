# -*- coding: utf-8 -*-
"""
ResearchFlow Local AI Backend FastAPI 应用入口（v1.1）。

功能：
- 健康检查 /api/health
- API Key 管理 /api/keys/{provider} (POST/DELETE) + /api/keys/{provider}/status (GET)
- Provider 信息 /api/providers/models
- 连接测试 /api/providers/test
- AI 分析 /api/ai/analyze
- 静态前端托管（根路径 / 提供 frontend/index.html）

安全约束：
- 只监听 127.0.0.1，不监听 0.0.0.0
- 不启用 CORS（同源）
- 不记录请求正文或 Key
- 不在错误响应中包含 Key
- Key 仅存于 session_keys 模块级字典（进程内存）
- 进程退出后 Key 自动清除
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend import session_keys
from backend.config import APP_NAME, APP_VERSION, API_PREFIX
from backend.providers import list_providers
from backend.providers.base import ProviderError
from backend.services import analyze_with_provider
from backend.services import document_parser

# ============================================================
# 日志配置：仅记录级别和事件名，不记录请求体或 Key
# ============================================================
logging.basicConfig(
    level=logging.WARNING,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("researchflow")
# 关闭 uvicorn 访问日志中的请求体记录
access_logger = logging.getLogger("uvicorn.access")
access_logger.setLevel(logging.WARNING)


# ============================================================
# 请求模型
# ============================================================
class KeyRequest(BaseModel):
    apiKey: str = Field(..., description="API Key，仅存于后端内存")


class ProviderTestRequest(BaseModel):
    provider: str = Field(..., description="Provider ID: deepseek 或 glm")
    model: str = Field(..., description="模型名称，如 deepseek-v4-flash")


class AIAnalyzeRequest(BaseModel):
    provider: str = Field(..., description="Provider ID: deepseek 或 glm")
    model: str = Field(..., description="模型名称")
    scope: str = Field("all", description="发送范围: all/summary/goals/method/params/eval/limitations")
    result: Dict[str, Any] = Field(..., description="规则分析结果（或子集）")


# ============================================================
# FastAPI 应用
# ============================================================
app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION,
    description=(
        "ResearchFlow 本机 AI 后端 v1.2。"
        "提供 DeepSeek / GLM 双 Provider AI 增强、API Key 仅内存存储、"
        "论文 13 模块讲解、长论文分块分析、前端缓存控制。只监听 127.0.0.1。"
    ),
    docs_url=None,
    redoc_url=None,
)


@app.middleware("http")
async def add_no_cache_headers(request: Request, call_next):
    """为前端业务资源添加 Cache-Control: no-store 头，防止浏览器缓存旧版本脚本。"""
    response = await call_next(request)
    path = request.url.path
    # 业务脚本、样式、HTML 不缓存
    if (path.endswith(".js") or path.endswith(".css") or 
        path.endswith(".html") or path == "/" or path == "/index.html"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "Thu, 01 Jan 1970 00:00:00 GMT"
    return response


# ============================================================
# 前端静态文件托管
# ============================================================
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"


@app.exception_handler(404)
async def not_found_handler(request: Request, exc: HTTPException):
    """404 处理：API 返回 JSON，其他路径返回 index.html（SPA 兜底）。"""
    path = request.url.path
    if path.startswith(API_PREFIX):
        return JSONResponse(
            {"status": "error", "message": "接口不存在", "path": path},
            status_code=404,
        )
    # 非 API 路径：尝试返回 index.html
    index_path = FRONTEND_DIR / "index.html"
    if index_path.exists():
        return FileResponse(str(index_path))
    return JSONResponse({"status": "error", "message": "前端文件未找到"}, status_code=404)


# ============================================================
# 1. 健康检查
# ============================================================
@app.get(f"{API_PREFIX}/health")
def health() -> dict:
    """健康检查端点。"""
    return {
        "status": "ok",
        "app": APP_NAME,
        "version": APP_VERSION,
        "host": "127.0.0.1",
    }


# ============================================================
# 2. API Key 管理
# ============================================================
@app.post(f"{API_PREFIX}/keys/{{provider}}")
def set_key(provider: str, payload: KeyRequest) -> dict:
    """设置 Provider 的 API Key（仅内存）。"""
    pid = (provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {provider}"},
            status_code=400,
        )
    api_key = (payload.apiKey or "").strip()
    if not api_key:
        return JSONResponse(
            {"status": "error", "message": "API Key 不能为空"},
            status_code=400,
        )
    ok = session_keys.set_key(pid, api_key)
    if not ok:
        return JSONResponse(
            {"status": "error", "message": "Key 设置失败"},
            status_code=400,
        )
    # 不记录 Key 内容，仅记录事件
    logger.warning("Key set for provider=%s (value redacted)", pid)
    return {"status": "ok", "provider": pid}


@app.delete(f"{API_PREFIX}/keys/{{provider}}")
def delete_key(provider: str) -> dict:
    """清除 Provider 的 API Key。"""
    pid = (provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {provider}"},
            status_code=400,
        )
    session_keys.clear_key(pid)
    logger.warning("Key cleared for provider=%s", pid)
    return {"status": "ok", "provider": pid}


@app.get(f"{API_PREFIX}/keys/{{provider}}/status")
def key_status(provider: str) -> dict:
    """查询 Provider 的 Key 状态（不返回 Key 本身）。"""
    pid = (provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {provider}"},
            status_code=400,
        )
    has_key = session_keys.is_configured(pid)
    return {
        "status": "ok",
        "provider": pid,
        "hasKey": has_key,
        "message": session_keys.get_status(pid),
    }


# ============================================================
# 3. Provider 信息
# ============================================================
@app.get(f"{API_PREFIX}/providers/models")
def providers_models() -> dict:
    """返回所有支持的 Provider 及其可用模型列表。"""
    return {"status": "ok", "providers": list_providers()}


# ============================================================
# 4. 连接测试
# ============================================================
@app.post(f"{API_PREFIX}/providers/test")
async def providers_test(payload: ProviderTestRequest) -> dict:
    """测试 Provider 连接是否可用。"""
    pid = (payload.provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {payload.provider}"},
            status_code=400,
        )
    api_key = session_keys.get_key(pid)
    if not api_key:
        return JSONResponse(
            {"status": "error", "message": f"未配置 {pid} 的 API Key，请先设置 Key"},
            status_code=401,
        )
    model = (payload.model or "").strip()
    if not model:
        return JSONResponse(
            {"status": "error", "message": "模型名称不能为空"},
            status_code=400,
        )

    from backend.providers import get_provider
    try:
        provider = get_provider(pid, api_key=api_key, model=model)
    except ProviderError as exc:
        logger.warning("Provider create failed: %s (redacted)", exc.error_type)
        return JSONResponse(
            {"status": "error", "message": exc.message, "error_type": exc.error_type},
            status_code=400,
        )

    try:
        result = await provider.test_connection()
        return {
            "status": "ok",
            "provider": pid,
            "model": model,
            "message": result.get("message", "连接成功"),
        }
    except ProviderError as exc:
        logger.warning("Provider test failed: %s (redacted)", exc.error_type)
        return JSONResponse(
            {"status": "error", "message": exc.message, "error_type": exc.error_type},
            status_code=400,
        )
    except Exception as exc:
        # 不暴露原始异常细节（可能含 Key）
        logger.warning("Provider test unknown error (redacted)")
        return JSONResponse(
            {"status": "error", "message": "连接测试失败，请检查 Key 和模型名称是否正确"},
            status_code=500,
        )
    finally:
        provider.clear_key()


# ============================================================
# 5. AI 分析
# ============================================================
@app.post(f"{API_PREFIX}/ai/analyze")
async def ai_analyze(payload: AIAnalyzeRequest) -> dict:
    """执行 AI 分析。

    前端发送 {provider, model, scope, result}，其中 result 是规则分析结果或其子集。
    后端将 result 转为文档+证据，调用 Provider，返回标准化的 10 模块 JSON。
    """
    pid = (payload.provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {payload.provider}"},
            status_code=400,
        )
    model = (payload.model or "").strip()
    if not model:
        return JSONResponse(
            {"status": "error", "message": "模型名称不能为空"},
            status_code=400,
        )
    if not isinstance(payload.result, dict) or not payload.result:
        return JSONResponse(
            {"status": "error", "message": "规则分析结果为空，请先完成本地解析"},
            status_code=400,
        )

    # 从规则结果中提取文档和证据
    rule_result = payload.result
    title = _extract_title(rule_result)
    document_text = _result_to_document(rule_result)
    evidence_list = _extract_evidence(rule_result)

    # 调用分析服务
    analysis = await analyze_with_provider(
        provider_id=pid,
        model=model,
        title=title,
        content=document_text,
        send_scope=payload.scope or "selected",
        evidence_list=evidence_list,
        task_hint="请基于上述规则分析结果，输出完整的 10 模块结构化 JSON。"
                  "保留规则已提取的事实，补齐缺失模块时使用占位文本，不得伪造作者、数据集或结果。",
    )

    if not analysis.get("success"):
        err = analysis.get("error") or {}
        return JSONResponse(
            {
                "status": "error",
                "message": err.get("message", "AI 分析失败"),
                "error_type": err.get("error_type", "unknown"),
                "retryable": err.get("retryable", False),
                "model": model,
                "provider": pid,
            },
            status_code=200,  # 业务失败用 200 + status=error，避免前端 fetch 抛错
        )

    # 格式化 AI 结果为可展示文本（JSON 字符串）
    ai_analysis = analysis.get("ai_analysis", {})
    raw_content = analysis.get("raw_content", "")
    display_text = _format_ai_result(ai_analysis, raw_content)

    return {
        "status": "ok",
        "result": display_text,
        "ai_analysis": ai_analysis,
        "raw_content": raw_content,
        "usage": analysis.get("usage", {}),
        "model": analysis.get("model", model),
        "provider": analysis.get("provider", pid),
        "duration_ms": analysis.get("duration_ms", 0),
        "send_scope": analysis.get("send_scope", payload.scope),
        "truncated": analysis.get("truncated", False),
    }


# ============================================================
# 6. 文档解析（v1.2 阶段 A）
# ============================================================
# 同一时间只允许一个 PDF/DOCX 解析任务
_parse_lock = asyncio.Lock()


class TextParseRequest(BaseModel):
    """文本解析请求。"""
    text: str = Field(..., description="待解析的文本内容")
    filename: str = Field("未命名.txt", description="文件名（仅用于显示）")
    source_type: str = Field("txt", description="来源类型: txt/md/paste")


async def _receive_raw_body(
    request: Request,
    max_bytes: int,
    expected_content_types: tuple,
    endpoint_name: str,
) -> tuple:
    """使用 Request.stream() 分块接收原始请求体，严格内存模式。

    - 禁止 UploadFile、File()、request.form()、multipart
    - 在累加过程中检测大小，超限立即中止并返回 413
    - Content-Length 已超限时，在读取正文前直接返回 413
    - Content-Type 不匹配时返回 415

    返回 (data: bytes, error_response: Optional[JSONResponse])
    若 error_response 不为 None，则 data 为空字节。
    """
    # 1. Content-Type 校验
    actual_ct = document_parser.get_content_type(request)
    if actual_ct not in expected_content_types:
        return b"", JSONResponse(
            {
                "status": "error",
                "message": (
                    f"{endpoint_name} 仅接受 Content-Type: "
                    f"{', '.join(expected_content_types)}，"
                    f"禁止使用 multipart/form-data。收到: {actual_ct or '空'}"
                ),
            },
            status_code=415,
        )

    # 2. Content-Length 预检：若头部已声明超限，直接拒绝，不读取正文
    declared_length = document_parser.get_content_length(request)
    if declared_length > max_bytes:
        return b"", JSONResponse(
            {
                "status": "error",
                "message": (
                    f"请求体大小 {declared_length} 字节超过上限 {max_bytes} 字节"
                    f"（{max_bytes / 1024 / 1024:.1f} MB），已拒绝。"
                ),
            },
            status_code=413,
        )

    # 3. 分块接收，累加检测大小
    buffer = bytearray()
    try:
        async for chunk in request.stream():
            if not chunk:
                continue
            buffer.extend(chunk)
            if len(buffer) > max_bytes:
                # 立即停止累积，返回 413
                return b"", JSONResponse(
                    {
                        "status": "error",
                        "message": (
                            f"请求体大小超过上限 {max_bytes} 字节"
                            f"（{max_bytes / 1024 / 1024:.1f} MB），"
                            f"已停止接收。"
                        ),
                    },
                    status_code=413,
                )
    except Exception as exc:
        logger.warning("%s stream read error (redacted)", endpoint_name)
        return b"", JSONResponse(
            {"status": "error", "message": "请求体接收失败"},
            status_code=400,
        )

    return bytes(buffer), None


@app.post(f"{API_PREFIX}/parse/pdf")
async def parse_pdf(request: Request) -> JSONResponse:
    """解析 PDF（文本型），按页提取文本，保留页码。

    - 请求体必须是原始 PDF 二进制
    - Content-Type: application/pdf
    - 禁止 FormData、multipart、UploadFile、File()、request.form()
    - 使用 Request.stream() 分块接收
    - 最大 15 MB
    """
    # Content-Type 与大小预检
    data, err = await _receive_raw_body(
        request,
        max_bytes=document_parser.MAX_PDF_BYTES,
        expected_content_types=document_parser.PARSE_LIMITS["pdf"]["content_types"],
        endpoint_name="/api/parse/pdf",
    )
    if err is not None:
        return err

    # 文件名（仅用于显示，从查询参数获取并清理）
    raw_filename = request.query_params.get("filename", "未命名.pdf")
    filename = document_parser.sanitize_filename(raw_filename)

    # 并发限制：同一时间只允许一个解析任务
    async with _parse_lock:
        # pypdf 是同步库，使用 asyncio.to_thread 避免阻塞事件循环
        try:
            result = await asyncio.to_thread(
                document_parser.parse_pdf_bytes, data, filename
            )
        except Exception as exc:
            logger.warning("/api/parse/pdf failed (redacted)")
            return JSONResponse(
                {"status": "error", "message": f"PDF 解析失败: {type(exc).__name__}"},
                status_code=500,
            )
        finally:
            # 解析完成后立即解除原始字节引用
            del data

    return JSONResponse({"status": "ok", **result})


@app.post(f"{API_PREFIX}/parse/docx")
async def parse_docx(request: Request) -> JSONResponse:
    """解析 DOCX，保持段落与表格原始顺序。

    - 请求体必须是原始 DOCX 二进制
    - Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document
    - 禁止 FormData、multipart、UploadFile、File()、request.form()
    - 使用 Request.stream() 分块接收
    - 最大 10 MB
    """
    data, err = await _receive_raw_body(
        request,
        max_bytes=document_parser.MAX_DOCX_BYTES,
        expected_content_types=document_parser.PARSE_LIMITS["docx"]["content_types"],
        endpoint_name="/api/parse/docx",
    )
    if err is not None:
        return err

    raw_filename = request.query_params.get("filename", "未命名.docx")
    filename = document_parser.sanitize_filename(raw_filename)

    async with _parse_lock:
        try:
            result = await asyncio.to_thread(
                document_parser.parse_docx_bytes, data, filename
            )
        except Exception as exc:
            logger.warning("/api/parse/docx failed (redacted)")
            return JSONResponse(
                {"status": "error", "message": f"DOCX 解析失败: {type(exc).__name__}"},
                status_code=500,
            )
        finally:
            del data

    return JSONResponse({"status": "ok", **result})


@app.post(f"{API_PREFIX}/parse/text")
async def parse_text(payload: TextParseRequest) -> JSONResponse:
    """解析纯文本，基础规范化与段落切分。

    - 接收 JSON：text、filename、source_type
    - 最大 200,000 字符
    - 本阶段只做基础规范化与段落切分
    - 不实现完整章节规则、证据编号或 AI 分析
    """
    text = payload.text or ""
    if not text:
        return JSONResponse(
            {"status": "error", "message": "文本内容为空"},
            status_code=400,
        )

    if len(text) > document_parser.MAX_TEXT_CHARS:
        return JSONResponse(
            {
                "status": "error",
                "message": (
                    f"文本长度 {len(text)} 超过上限 "
                    f"{document_parser.MAX_TEXT_CHARS} 字符"
                ),
            },
            status_code=413,
        )

    filename = document_parser.sanitize_filename(payload.filename)
    source_type = (payload.source_type or "txt").strip().lower()

    try:
        result = document_parser.parse_text_content(text, filename, source_type)
    except Exception as exc:
        logger.warning("/api/parse/text failed (redacted)")
        return JSONResponse(
            {"status": "error", "message": f"文本解析失败: {type(exc).__name__}"},
            status_code=500,
        )

    return JSONResponse({"status": "ok", **result})


# ============================================================
# 7. v1.2 论文讲解：预处理与分析（阶段 B+C+E）
# ============================================================
from backend.services import preprocess_service
from backend.services.analysis_service import analyze_v12_with_provider, analyze_chunked_with_provider


class V12PreprocessRequest(BaseModel):
    """v1.2 预处理请求。

    根据 source_type 不同，必须包含对应字段：
    - pdf: pages
    - docx: blocks
    - txt/md/paste: text
    """
    source_type: str = Field(..., description="pdf|docx|txt|md|paste")
    filename: str = Field("未命名文档", description="文件名（仅用于显示）")
    pages: Optional[List[Dict[str, Any]]] = Field(None, description="PDF pages（来自 /api/parse/pdf）")
    blocks: Optional[List[Dict[str, Any]]] = Field(None, description="DOCX blocks（来自 /api/parse/docx）")
    text: Optional[str] = Field(None, description="纯文本内容（txt/md/paste）")


class V12AnalyzeRequest(BaseModel):
    """v1.2 分析请求。"""
    provider: str = Field(..., description="Provider ID: deepseek 或 glm")
    model: str = Field(..., description="模型名称")
    parsed_document: Dict[str, Any] = Field(..., description="ParsedDocument（来自 /api/v12/preprocess）")
    analysis_depth: str = Field("detailed", description="brief 或 detailed")


@app.post(f"{API_PREFIX}/v12/preprocess")
async def v12_preprocess(payload: V12PreprocessRequest) -> JSONResponse:
    """v1.2 本地预处理：将阶段 A 解析结果转为 ParsedDocument。

    - 输入：阶段 A 返回的 PDF pages / DOCX blocks / TXT/MD/paste text
    - 输出：统一 ParsedDocument，包含 sections、paragraphs、evidence、preprocess_candidates
    - 不调用 AI，不写入磁盘，不保存全局状态
    """
    payload_dict = payload.model_dump() if hasattr(payload, "model_dump") else payload.dict()

    try:
        result = preprocess_service.preprocess_document(payload_dict)
    except Exception as exc:
        logger.warning("/api/v12/preprocess failed (redacted)")
        return JSONResponse(
            {"status": "error", "message": f"预处理失败: {type(exc).__name__}"},
            status_code=500,
        )

    # 不保留 payload 引用（无全局状态）
    return JSONResponse({"status": "ok", "parsed_document": result})


@app.post(f"{API_PREFIX}/v12/analyze")
async def v12_analyze(payload: V12AnalyzeRequest) -> JSONResponse:
    """v1.2 论文讲解分析：调用 DeepSeek/GLM 生成 13 块讲解。

    - 输入：provider、model、parsed_document、analysis_depth
    - 输出：13 块 v1.2 Schema + partial/warnings/invalid_evidence_count
    - 单次正文最大 20,000 字符，超出返回 413
    - Key 从 session_keys 内存读取
    - 失败不自动重试
    - 不在日志/响应中包含 Key 或论文正文
    """
    pid = (payload.provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {payload.provider}"},
            status_code=400,
        )

    model = (payload.model or "").strip()
    if not model:
        return JSONResponse(
            {"status": "error", "message": "模型名称不能为空"},
            status_code=400,
        )

    if not isinstance(payload.parsed_document, dict) or not payload.parsed_document:
        return JSONResponse(
            {"status": "error", "message": "parsed_document 为空"},
            status_code=400,
        )

    depth = (payload.analysis_depth or "detailed").strip().lower()
    if depth not in ("brief", "detailed"):
        depth = "detailed"

    try:
        analysis = await analyze_v12_with_provider(
            provider_id=pid,
            model=model,
            parsed_document=payload.parsed_document,
            analysis_depth=depth,
        )
    except Exception as exc:
        logger.warning("/api/v12/analyze failed (redacted)")
        return JSONResponse(
            {"status": "error", "message": f"分析失败: {type(exc).__name__}"},
            status_code=500,
        )

    if not analysis.get("success"):
        err = analysis.get("error") or {}
        return JSONResponse(
            {
                "status": "error",
                "message": err.get("message", "AI 分析失败"),
                "error_type": err.get("error_type", "unknown"),
                "retryable": err.get("retryable", False),
                "status_code": err.get("status_code", 0),
                "model": model,
                "provider": pid,
                "analysis_depth": depth,
            },
            status_code=200,  # 业务失败用 200 + status=error，避免前端 fetch 抛错
        )

    return JSONResponse({
        "status": "ok",
        "ai_analysis": analysis.get("ai_analysis"),
        "usage": analysis.get("usage", {}),
        "model": analysis.get("model", model),
        "provider": analysis.get("provider", pid),
        "duration_ms": analysis.get("duration_ms", 0),
        "analysis_depth": analysis.get("analysis_depth", depth),
        "partial": analysis.get("partial", False),
        "invalid_evidence_count": analysis.get("invalid_evidence_count", 0),
        "warnings": analysis.get("warnings", []),
        "diagnostics": analysis.get("diagnostics"),
    })


class V12ChunkPlanRequest(BaseModel):
    """v1.2 分块计划请求。"""
    parsed_document: Dict[str, Any] = Field(..., description="ParsedDocument")
    max_chars: int = Field(20000, description="单块最大字符数，默认 20000")


class V12ChunkedAnalyzeRequest(BaseModel):
    """v1.2 分块分析请求。"""
    provider: str = Field(..., description="Provider ID: deepseek 或 glm")
    model: str = Field(..., description="模型名称")
    parsed_document: Dict[str, Any] = Field(..., description="ParsedDocument")
    analysis_depth: str = Field("detailed", description="brief 或 detailed")
    max_chars: int = Field(20000, description="单块最大字符数")


@app.post(f"{API_PREFIX}/v12/chunk-plan")
async def v12_chunk_plan(payload: V12ChunkPlanRequest) -> JSONResponse:
    """生成分块计划（不调用 AI，仅计算分块）。

    返回分块列表、总字符数、总请求数，供前端确认。
    """
    from backend.services.chunk_service import (
        calculate_total_requests,
        split_into_chunks,
    )

    if not isinstance(payload.parsed_document, dict) or not payload.parsed_document:
        return JSONResponse(
            {"status": "error", "message": "parsed_document 为空"},
            status_code=400,
        )

    try:
        max_c = payload.max_chars or 20000
        if max_c < 1000:
            max_c = 20000
        chunks = split_into_chunks(payload.parsed_document, max_chars=max_c)
        total_chunks = len(chunks)
        total_requests = calculate_total_requests(total_chunks)

        # 返回精简的分块信息（不含正文，避免泄漏全文）
        chunk_infos = []
        for ch in chunks:
            chunk_infos.append({
                "chunk_index": ch.get("chunk_index"),
                "char_count": ch.get("char_count", 0),
                "section_ids": ch.get("section_ids", []),
                "section_titles": ch.get("section_titles", []),
                "paragraph_count": len(ch.get("paragraph_ids", [])),
                "evidence_count": len(ch.get("evidence_ids", [])),
                "is_paragraph_split": ch.get("is_paragraph_split", False),
                "parent_section": ch.get("parent_section", ""),
            })

        return JSONResponse({
            "status": "ok",
            "total_chars": payload.parsed_document.get("total_chars", 0),
            "total_chunks": total_chunks,
            "total_requests": total_requests,
            "max_chars_per_chunk": max_c,
            "chunks": chunk_infos,
        })
    except Exception as exc:
        logger.warning("/api/v12/chunk-plan failed (redacted)")
        return JSONResponse(
            {"status": "error", "message": f"分块计划失败: {type(exc).__name__}"},
            status_code=500,
        )


@app.post(f"{API_PREFIX}/v12/analyze-chunked")
async def v12_analyze_chunked(payload: V12ChunkedAnalyzeRequest) -> JSONResponse:
    """v1.2 长论文分块分析：逐块调用 + 最终综合。

    - 输入：provider、model、parsed_document、analysis_depth、max_chars
    - 流程：分块 → 逐块分析 → 提取摘要 → 综合分析 → 返回
    - 总请求数 = 分块数 + 1（综合）
    - 失败不自动重试，不在日志中记录正文或 Key
    """
    pid = (payload.provider or "").strip().lower()
    if pid not in session_keys.SUPPORTED_PROVIDERS:
        return JSONResponse(
            {"status": "error", "message": f"不支持的 Provider: {payload.provider}"},
            status_code=400,
        )

    model = (payload.model or "").strip()
    if not model:
        return JSONResponse(
            {"status": "error", "message": "模型名称不能为空"},
            status_code=400,
        )

    if not isinstance(payload.parsed_document, dict) or not payload.parsed_document:
        return JSONResponse(
            {"status": "error", "message": "parsed_document 为空"},
            status_code=400,
        )

    depth = (payload.analysis_depth or "detailed").strip().lower()
    if depth not in ("brief", "detailed"):
        depth = "detailed"

    max_c = payload.max_chars or 20000
    if max_c < 1000:
        max_c = 20000

    try:
        analysis = await analyze_chunked_with_provider(
            provider_id=pid,
            model=model,
            parsed_document=payload.parsed_document,
            analysis_depth=depth,
            max_chars=max_c,
        )
    except Exception as exc:
        logger.warning("/api/v12/analyze-chunked failed (redacted)")
        return JSONResponse(
            {"status": "error", "message": f"分块分析失败: {type(exc).__name__}"},
            status_code=500,
        )

    if not analysis.get("success"):
        err = analysis.get("error") or {}
        return JSONResponse(
            {
                "status": "error",
                "message": err.get("message", "分块分析失败"),
                "error_type": err.get("error_type", "unknown"),
                "retryable": err.get("retryable", False),
                "status_code": err.get("status_code", 0),
                "model": model,
                "provider": pid,
                "analysis_depth": depth,
                "total_chunks": analysis.get("total_chunks", 0),
                "total_requests": analysis.get("total_requests", 0),
                "skipped_chunks": analysis.get("skipped_chunks", []),
                "chunk_results": analysis.get("chunk_results", []),
                "warnings": analysis.get("warnings", []),
            },
            status_code=200,  # 业务失败用 200 + status=error
        )

    return JSONResponse({
        "status": "ok",
        "ai_analysis": analysis.get("ai_analysis"),
        "chunk_results": analysis.get("chunk_results", []),
        "chunk_summaries": analysis.get("chunk_summaries", []),
        "skipped_chunks": analysis.get("skipped_chunks", []),
        "total_chunks": analysis.get("total_chunks", 0),
        "total_requests": analysis.get("total_requests", 0),
        "usage": analysis.get("usage", {}),
        "model": analysis.get("model", model),
        "provider": analysis.get("provider", pid),
        "duration_ms": analysis.get("duration_ms", 0),
        "analysis_depth": analysis.get("analysis_depth", depth),
        "partial": analysis.get("partial", False),
        "invalid_evidence_count": analysis.get("invalid_evidence_count", 0),
        "warnings": analysis.get("warnings", []),
    })


# ============================================================
# 辅助函数
# ============================================================
def _extract_title(rule_result: Dict[str, Any]) -> str:
    """从规则结果中提取标题。"""
    meta = rule_result.get("meta") or {}
    if isinstance(meta, dict):
        title = meta.get("title") or meta.get("one_sentence_summary") or ""
        if isinstance(title, str) and title.strip():
            return title.strip()
    return "未命名论文"


def _result_to_document(rule_result: Dict[str, Any]) -> str:
    """把规则分析结果序列化为文档文本（作为 AI 输入）。

    使用紧凑 JSON 表示，保留所有规则已提取的字段。
    """
    try:
        return json.dumps(rule_result, ensure_ascii=False)
    except (TypeError, ValueError):
        return str(rule_result)


def _extract_evidence(rule_result: Dict[str, Any]) -> List[Dict[str, Any]]:
    """从规则结果中提取 evidence 列表。"""
    evidence = rule_result.get("evidenceList") or rule_result.get("evidence") or []
    if not isinstance(evidence, list):
        return []
    result = []
    for idx, ev in enumerate(evidence):
        if not isinstance(ev, dict):
            continue
        ev_id = str(ev.get("id") or ev.get("evidence_id") or f"ev_{idx + 1:03d}")
        ev_text = str(ev.get("text") or ev.get("content") or ev.get("sentence") or "")
        ev_section = str(ev.get("section") or ev.get("source") or "")
        if ev_text:
            result.append({"id": ev_id, "text": ev_text, "section": ev_section})
    return result


def _format_ai_result(ai_analysis: Dict[str, Any], raw_content: str) -> str:
    """把 AI 分析结果格式化为可展示文本。"""
    if ai_analysis:
        try:
            return json.dumps(ai_analysis, ensure_ascii=False, indent=2)
        except (TypeError, ValueError):
            pass
    return raw_content or "（AI 返回空结果）"


# ============================================================
# 静态文件挂载（必须在所有 API 路由之后）
# ============================================================
if FRONTEND_DIR.exists():
    # 挂载 js/、tests/、css 等子目录
    js_dir = FRONTEND_DIR / "js"
    tests_dir = FRONTEND_DIR / "tests"
    if js_dir.exists():
        app.mount("/js", StaticFiles(directory=str(js_dir)), name="js")
    if tests_dir.exists():
        app.mount("/tests", StaticFiles(directory=str(tests_dir)), name="tests")


@app.get("/")
def serve_index() -> FileResponse:
    """根路径返回前端主页。"""
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="前端 index.html 未找到")
    return FileResponse(str(index_path))


@app.get("/index.html")
def serve_index_alias() -> FileResponse:
    """index.html 别名。"""
    return serve_index()


@app.get("/styles.css")
def serve_styles() -> FileResponse:
    """样式表。"""
    path = FRONTEND_DIR / "styles.css"
    if not path.exists():
        raise HTTPException(status_code=404, detail="styles.css 未找到")
    return FileResponse(str(path), media_type="text/css")


# ============================================================
# 应用关闭事件：清除所有 Key
# ============================================================
@app.on_event("shutdown")
def on_shutdown():
    """应用关闭时清除所有 Key。"""
    session_keys.clear_all()
    logger.warning("Application shutdown: all keys cleared.")
