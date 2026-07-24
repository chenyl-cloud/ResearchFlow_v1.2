# -*- coding: utf-8 -*-
"""
ResearchFlow v1.2 阶段 A：文档解析服务。

支持：
- PDF（文本型）按页提取，保留页码
- DOCX 段落 + Heading 1/2/3 + 表格单元格纯文本，保持原始顺序
- 纯文本基础规范化与段落切分

严格内存模式：
- 全部在 BytesIO 中解析，不写入任何磁盘文件
- 不调用 UploadFile/File()/request.form()/multipart
- 不保存全局原始文件字节
- 请求结束后由函数作用域自然解除引用

资源约束：
- 同一时间只允许一个解析任务（由 main.py 中的 asyncio.Lock 控制）
- pypdf 和 python-docx 是同步库，调用方应使用 asyncio.to_thread 包装
"""

from __future__ import annotations

import io
import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

# ============================================================
# 常量
# ============================================================

# 文件大小上限（字节）
MAX_PDF_BYTES: int = 15 * 1024 * 1024        # 15 MB
MAX_DOCX_BYTES: int = 10 * 1024 * 1024       # 10 MB
MAX_TEXT_CHARS: int = 200_000                # 200,000 字符

# 内容上限
MAX_PDF_PAGES: int = 200
MAX_TOTAL_CHARS: int = 200_000

# 扫描 PDF 检测阈值
SCAN_DETECTION_MIN_PAGES: int = 3
SCAN_DETECTION_AVG_CHARS_THRESHOLD: int = 50

# 乱码检测阈值
GARBLED_RATIO_THRESHOLD: float = 0.30

# 通用警告前缀
WARNING_PDF_EXTRACTION_LIMIT = (
    "PDF 文本提取可能存在顺序异常：双栏、表格、图注、页眉页脚、"
    "复杂字体或数学公式可能导致阅读顺序与原文不一致。"
    "请用户在 AI 讲解前核对分页预览。"
)


# ============================================================
# 文件名清理
# ============================================================

# 允许的文件名字符集：字母、数字、中文、日文、韩文、空格、._-
_FILENAME_ALLOWED_RE = re.compile(
    r"[^A-Za-z0-9\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af\s._-]"
)


def sanitize_filename(filename: Optional[str]) -> str:
    """清理文件名，仅用于显示。

    - 去除路径分隔符（/ \\）
    - 去除控制字符
    - 替换异常字符为下划线
    - 限制长度
    - 返回纯文本，不作为路径使用
    """
    if not filename:
        return "未命名文档"
    # 规范化 Unicode
    name = unicodedata.normalize("NFC", str(filename))
    # 去除路径分隔符
    name = name.replace("/", "_").replace("\\", "_")
    # 去除控制字符
    name = "".join(ch for ch in name if unicodedata.category(ch)[0] != "C")
    # 替换其他异常字符
    name = _FILENAME_ALLOWED_RE.sub("_", name)
    # 压缩空白
    name = re.sub(r"\s+", " ", name).strip()
    # 限制长度
    if len(name) > 100:
        name = name[:100].rstrip()
    if not name:
        return "未命名文档"
    return name


# ============================================================
# PDF 解析
# ============================================================

def parse_pdf_bytes(data: bytes, filename: str = "未命名.pdf") -> Dict[str, Any]:
    """解析 PDF 字节流，返回按页结构化文本。

    全程在 BytesIO 中处理，不写入磁盘。
    pypdf 是同步库，调用方应使用 asyncio.to_thread 包装。

    返回结构：
    {
        "filename": str,
        "pages": [{"page_num": int, "text": str, "char_count": int}],
        "total_pages": int,
        "total_chars": int,
        "is_scanned": bool,
        "extraction_quality": "good" | "poor" | "empty",
        "warning": Optional[str],
        "truncated": bool
    }
    """
    result: Dict[str, Any] = {
        "filename": sanitize_filename(filename),
        "pages": [],
        "total_pages": 0,
        "total_chars": 0,
        "is_scanned": False,
        "extraction_quality": "empty",
        "warning": None,
        "truncated": False,
    }

    if not data:
        result["warning"] = "PDF 文件为空"
        return result

    # 在 BytesIO 中解析，不写入磁盘
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        result["warning"] = f"pypdf 未安装: {exc}"
        return result

    buffer = io.BytesIO(data)
    try:
        try:
            reader = PdfReader(buffer)
        except Exception as exc:
            result["warning"] = f"PDF 解析失败: {type(exc).__name__}"
            return result

        total_pages = len(reader.pages)
        result["total_pages"] = total_pages

        # 页数超限
        if total_pages > MAX_PDF_PAGES:
            result["warning"] = (
                f"PDF 页数 {total_pages} 超过上限 {MAX_PDF_PAGES}，"
                f"仅解析前 {MAX_PDF_PAGES} 页。"
            )
            result["truncated"] = True
            pages_to_parse = reader.pages[:MAX_PDF_PAGES]
        else:
            pages_to_parse = reader.pages

        pages: List[Dict[str, Any]] = []
        total_chars = 0
        truncated_by_chars = False

        for idx, page in enumerate(pages_to_parse):
            try:
                text = page.extract_text() or ""
            except Exception:
                text = ""
            # 规范化文本
            text = _normalize_text(text)
            char_count = len(text)
            pages.append({
                "page_num": idx + 1,
                "text": text,
                "char_count": char_count,
            })
            total_chars += char_count
            # 字符数超限：停止继续提取，明确返回截断状态
            if total_chars > MAX_TOTAL_CHARS:
                result["warning"] = (
                    f"提取字符数已达上限 {MAX_TOTAL_CHARS}，"
                    f"已提取至第 {idx + 1} 页，后续页未提取。"
                    f"建议使用更短的文档或分段分析。"
                )
                result["truncated"] = True
                truncated_by_chars = True
                break

        result["pages"] = pages
        result["total_chars"] = total_chars

        # 空文本检测
        if total_chars == 0:
            result["extraction_quality"] = "empty"
            result["warning"] = (
                "未能从 PDF 提取任何文本。可能是扫描型 PDF 或受保护文档。"
                "当前版本暂不支持 OCR，请提供文本型 PDF 或直接粘贴文本。"
            )
            result["is_scanned"] = total_pages >= SCAN_DETECTION_MIN_PAGES
        else:
            # 扫描 PDF 检测
            avg_chars = total_chars / max(total_pages, 1)
            if (
                total_pages >= SCAN_DETECTION_MIN_PAGES
                and avg_chars < SCAN_DETECTION_AVG_CHARS_THRESHOLD
            ):
                result["is_scanned"] = True
                result["extraction_quality"] = "poor"
                result["warning"] = (
                    f"检测到疑似扫描型 PDF（平均每页 {avg_chars:.1f} 字符）。"
                    f"当前版本暂不支持 OCR，请提供文本型 PDF 或直接粘贴文本。"
                )
            else:
                # 乱码比例检测
                garbled_ratio = _compute_garbled_ratio(pages)
                if garbled_ratio > GARBLED_RATIO_THRESHOLD:
                    result["extraction_quality"] = "poor"
                    result["warning"] = (
                        f"提取文本中替换字符/乱码比例较高（{garbled_ratio:.1%}），"
                        f"可能因嵌入字体或编码问题导致。"
                        f"请核对分页预览，必要时改用粘贴文本。"
                    )
                else:
                    result["extraction_quality"] = "good"
                    # 仅在非截断、非扫描、非乱码时附加通用提取限制提示
                    if not truncated_by_chars:
                        result["warning"] = WARNING_PDF_EXTRACTION_LIMIT

        return result
    finally:
        # 释放 BytesIO 和 reader 引用
        buffer.close()


# ============================================================
# DOCX 解析
# ============================================================

def parse_docx_bytes(data: bytes, filename: str = "未命名.docx") -> Dict[str, Any]:
    """解析 DOCX 字节流，返回保持原始顺序的 blocks。

    必须保持段落和表格在 document.xml 中的原始出现顺序，
    不能先遍历 paragraphs 再遍历 tables。

    全程在 BytesIO 中处理，不写入磁盘。
    python-docx 是同步库，调用方应使用 asyncio.to_thread 包装。

    返回结构：
    {
        "filename": str,
        "blocks": [
            {"index": 0, "type": "paragraph", "text": str, "style": str},
            {"index": 1, "type": "heading", "text": str, "style": "Heading 1", "level": 1},
            {"index": 2, "type": "table", "text": str, "style": "Table", "rows": int, "cols": int}
        ],
        "total_blocks": int,
        "total_chars": int,
        "warning": Optional[str],
        "truncated": bool
    }
    """
    result: Dict[str, Any] = {
        "filename": sanitize_filename(filename),
        "blocks": [],
        "total_blocks": 0,
        "total_chars": 0,
        "warning": None,
        "truncated": False,
    }

    if not data:
        result["warning"] = "DOCX 文件为空"
        return result

    try:
        from docx import Document
        from docx.document import Document as _Document
        from docx.oxml.ns import qn
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError as exc:
        result["warning"] = f"python-docx 未安装: {exc}"
        return result

    buffer = io.BytesIO(data)
    try:
        try:
            doc = Document(buffer)
        except Exception as exc:
            result["warning"] = f"DOCX 解析失败: {type(exc).__name__}"
            return result

        # 关键：按原始顺序遍历 body 子元素
        # python-docx 的 doc.paragraphs 和 doc.tables 会分别遍历，
        # 破坏原始顺序。必须直接遍历 doc.element.body 的子元素。
        body = doc.element.body
        blocks: List[Dict[str, Any]] = []
        total_chars = 0
        truncated = False

        block_index = 0
        for child in body.iterchildren():
            tag = child.tag
            if tag == qn("w:p"):
                # 段落
                para = Paragraph(child, doc)
                text = _normalize_text(para.text or "")
                if not text:
                    # 空段落跳过，不占 block_index
                    continue
                style_name = ""
                level = 0
                try:
                    if para.style and para.style.name:
                        style_name = str(para.style.name)
                except Exception:
                    style_name = ""

                # 识别 Heading 级别
                block_type = "paragraph"
                if style_name:
                    heading_match = re.match(r"^[Hh]eading\s*([1-6])", style_name)
                    if heading_match:
                        level = int(heading_match.group(1))
                        block_type = "heading"

                # 字符数超限检测
                if total_chars + len(text) > MAX_TOTAL_CHARS:
                    result["warning"] = (
                        f"提取字符数已达上限 {MAX_TOTAL_CHARS}，"
                        f"已提取 {block_index} 个块，后续内容未提取。"
                    )
                    truncated = True
                    break

                blocks.append({
                    "index": block_index,
                    "type": block_type,
                    "text": text,
                    "style": style_name,
                    **({"level": level} if block_type == "heading" else {}),
                })
                total_chars += len(text)
                block_index += 1

            elif tag == qn("w:tbl"):
                # 表格
                table = Table(child, doc)
                # 提取所有单元格纯文本，保持行列顺序
                rows_text: List[List[str]] = []
                flat_text_parts: List[str] = []
                num_rows = 0
                num_cols = 0
                try:
                    for row in table.rows:
                        num_rows += 1
                        row_cells: List[str] = []
                        for cell in row.cells:
                            cell_text = _normalize_text(cell.text or "")
                            row_cells.append(cell_text)
                            flat_text_parts.append(cell_text)
                        rows_text.append(row_cells)
                        num_cols = max(num_cols, len(row_cells))
                except Exception:
                    pass

                flat_text = " | ".join(part for part in flat_text_parts if part)
                if not flat_text:
                    continue

                if total_chars + len(flat_text) > MAX_TOTAL_CHARS:
                    result["warning"] = (
                        f"提取字符数已达上限 {MAX_TOTAL_CHARS}，"
                        f"已提取 {block_index} 个块，后续内容未提取。"
                    )
                    truncated = True
                    break

                blocks.append({
                    "index": block_index,
                    "type": "table",
                    "text": flat_text,
                    "style": "Table",
                    "rows": num_rows,
                    "cols": num_cols,
                })
                total_chars += len(flat_text)
                block_index += 1
            # 其他类型（sectPr 等）忽略

        result["blocks"] = blocks
        result["total_blocks"] = len(blocks)
        result["total_chars"] = total_chars
        result["truncated"] = truncated

        if blocks:
            result["warning"] = (
                "DOCX 已提取段落、Heading 和表格单元格纯文本。"
                "图片、复杂表格样式、批注、修订记录、页眉页脚、脚注未提取。"
            )
        else:
            result["warning"] = "未从 DOCX 提取到任何文本内容。"

        return result
    finally:
        buffer.close()


# ============================================================
# 文本解析（基础规范化与段落切分）
# ============================================================

def parse_text_content(
    text: str,
    filename: str = "未命名.txt",
    source_type: str = "txt"
) -> Dict[str, Any]:
    """对纯文本做基础规范化与段落切分。

    本阶段只做基础处理：
    - 去除控制字符
    - 合并多余空白
    - 按空行或单换行切分段落
    - 字符数限制

    不实现完整章节规则、证据编号或 AI 分析。
    """
    result: Dict[str, Any] = {
        "filename": sanitize_filename(filename),
        "source_type": source_type if source_type in ("txt", "md", "paste") else "txt",
        "paragraphs": [],
        "total_paragraphs": 0,
        "total_chars": 0,
        "warning": None,
        "truncated": False,
    }

    if not text:
        result["warning"] = "文本内容为空"
        return result

    # 字符数限制
    if len(text) > MAX_TEXT_CHARS:
        text = text[:MAX_TEXT_CHARS]
        result["truncated"] = True
        result["warning"] = (
            f"文本长度 {len(text)} 超过上限 {MAX_TEXT_CHARS}，已截断。"
        )

    # 规范化
    text = _normalize_text(text)

    # 段落切分：优先按空行，其次按单换行
    paragraphs: List[Dict[str, Any]] = []
    # 先按双换行（空行）切分
    raw_paras = re.split(r"\n\s*\n", text)
    para_index = 0
    total_chars = 0
    for raw in raw_paras:
        para_text = raw.strip()
        if not para_text:
            continue
        # 单换行合并为空格（除非是 Markdown 中的列表项）
        if not _is_markdown_list_item(para_text):
            para_text = re.sub(r"\n", " ", para_text)
            para_text = re.sub(r"\s+", " ", para_text).strip()
        paragraphs.append({
            "index": para_index,
            "text": para_text,
            "char_count": len(para_text),
        })
        total_chars += len(para_text)
        para_index += 1

    result["paragraphs"] = paragraphs
    result["total_paragraphs"] = len(paragraphs)
    result["total_chars"] = total_chars

    if not paragraphs:
        result["warning"] = "文本规范化后无有效段落"

    return result


# ============================================================
# 内部辅助函数
# ============================================================

def _normalize_text(text: str) -> str:
    """规范化文本：去除控制字符、合并多余空白。"""
    if not text:
        return ""
    # 去除控制字符（保留 \t \n）
    text = "".join(
        ch for ch in text
        if unicodedata.category(ch)[0] != "C" or ch in "\t\n"
    )
    # 替换 \t 为空格
    text = text.replace("\t", " ")
    # 合并连续空格（保留换行）
    text = re.sub(r"[ ]{2,}", " ", text)
    # 去除行首尾空格
    lines = [line.strip() for line in text.split("\n")]
    text = "\n".join(lines)
    return text.strip()


def _is_markdown_list_item(text: str) -> bool:
    """检测是否是 Markdown 列表项（保留换行）。"""
    return bool(re.match(r"^\s*[-*+]\s+", text))


def _compute_garbled_ratio(pages: List[Dict[str, Any]]) -> float:
    """计算乱码/替换字符比例。

    检测 Unicode 替换字符 U+FFFD 和其他异常字符。
    """
    total = 0
    garbled = 0
    for page in pages:
        text = page.get("text", "")
        if not text:
            continue
        total += len(text)
        for ch in text:
            # U+FFFD 替换字符
            if ch == "\ufffd":
                garbled += 1
            # 私有区字符
            elif 0xE000 <= ord(ch) <= 0xF8FF:
                garbled += 1
            # 控制字符（不应出现在提取文本中）
            elif unicodedata.category(ch)[0] == "C":
                garbled += 1
    if total == 0:
        return 0.0
    return garbled / total


# ============================================================
# Content-Type 与大小限制
# ============================================================

# 各解析类型的元信息
PARSE_LIMITS: Dict[str, Dict[str, Any]] = {
    "pdf": {
        "max_bytes": MAX_PDF_BYTES,
        "content_types": ("application/pdf",),
        "endpoint": "/api/parse/pdf",
    },
    "docx": {
        "max_bytes": MAX_DOCX_BYTES,
        "content_types": (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
        "endpoint": "/api/parse/docx",
    },
}


def get_content_type(request: Any) -> str:
    """安全获取请求的 Content-Type（小写，去除参数）。"""
    raw = ""
    try:
        raw = request.headers.get("content-type", "") or ""
    except Exception:
        raw = ""
    # 去除 ; boundary=... 等参数
    return raw.split(";")[0].strip().lower()


def get_content_length(request: Any) -> int:
    """安全获取请求的 Content-Length，无效时返回 -1。"""
    try:
        return int(request.headers.get("content-length", "-1") or "-1")
    except (ValueError, TypeError):
        return -1
