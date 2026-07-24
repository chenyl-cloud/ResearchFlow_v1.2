/**
 * ResearchFlow 分块确认对话框（v1.2 生产版）
 *
 * 不再独立进行前端分块。所有分块信息来自后端 /api/v12/chunk-plan 端点返回值。
 * 后端是分块唯一事实来源：单块上限、分块数量、章节范围、请求次数均以后端返回为准。
 *
 * 全局对象：ChunkConfirm
 */

var ChunkConfirm = ChunkConfirm || {};

// 后端默认单块上限（仅用于显示参考；实际以后端返回的 max_chars_per_chunk 为准）
ChunkConfirm.BACKEND_DEFAULT_MAX_CHARS = 20000;

// 后端返回的分块计划
ChunkConfirm.plan = null;

ChunkConfirm._els = {};

ChunkConfirm.init = function () {
  ChunkConfirm._els.chunkSummary = document.getElementById("chunkSummary");
  ChunkConfirm._els.chunkList = document.getElementById("chunkList");
  ChunkConfirm._els.chunkConfirm = document.getElementById("chunkConfirm");
  ChunkConfirm._els.chunkConfirmText = document.getElementById("chunkConfirmText");
  ChunkConfirm._els.startAnalyzeBtn = document.getElementById("startAnalyzeBtn");

  if (ChunkConfirm._els.chunkConfirm) {
    ChunkConfirm._els.chunkConfirm.addEventListener("change", function () {
      ChunkConfirm._updateStartButton();
    });
  }
};

/**
 * 渲染后端返回的分块计划。
 * @param {object} plan - /api/v12/chunk-plan 返回值
 *   {
 *     total_chars, total_chunks, total_requests, max_chars_per_chunk,
 *     chunks: [{chunk_index, char_count, section_ids, section_titles,
 *               paragraph_count, evidence_count, is_paragraph_split, parent_section}]
 *   }
 */
ChunkConfirm.renderPlan = function (plan) {
  ChunkConfirm.plan = plan;
  ChunkConfirm._render();
};

/**
 * 兼容旧 API 名称（仅用于测试或向后兼容，生产流程不再调用前端分块算法）。
 * 如果调用方仍传入 generateChunks(fullText, detailLevel)，会忽略参数并清空状态。
 */
ChunkConfirm.generateChunks = function () {
  // 已废弃：前端不再独立分块。清空状态等待后端 chunk-plan。
  ChunkConfirm.plan = null;
  ChunkConfirm._render();
};

ChunkConfirm._render = function () {
  ChunkConfirm._renderSummary();
  ChunkConfirm._renderChunkList();
  ChunkConfirm._updateConfirmText();
  ChunkConfirm._resetConfirm();
};

ChunkConfirm._renderSummary = function () {
  var container = ChunkConfirm._els.chunkSummary;
  if (!container) return;

  container.textContent = "";

  if (!ChunkConfirm.plan) {
    var empty = document.createElement("div");
    empty.style.padding = "20px";
    empty.style.textAlign = "center";
    empty.style.color = "var(--text-muted)";
    empty.style.fontSize = "0.88rem";
    empty.textContent = "正在从后端获取分块计划...";
    container.appendChild(empty);
    return;
  }

  var plan = ChunkConfirm.plan;
  var totalChunks = plan.total_chunks || 0;
  var totalRequests = plan.total_requests || 0;
  var totalChars = plan.total_chars || 0;
  var maxPerChunk = plan.max_chars_per_chunk || ChunkConfirm.BACKEND_DEFAULT_MAX_CHARS;
  var isShortDoc = plan.is_short_document === true;
  var isLongDocument = plan.is_long_document === true || totalChunks > 1;

  var stats = document.createElement("div");
  stats.className = "chunk-stats";

  // 短文档：分块数显示"不适用"，不显示单块上限
  // 长文档：分块数显示实际值，显示单块上限
  var items;
  if (isShortDoc) {
    items = [
      { value: "不适用", label: "分块数" },
      { value: totalRequests, label: "总请求数" },
      { value: ChunkConfirm._formatChars(totalChars), label: "总字符数" },
      { value: "否", label: "长文档" }
    ];
  } else {
    items = [
      { value: totalChunks, label: "分块数（后端）" },
      { value: totalRequests, label: "总请求数（后端）" },
      { value: ChunkConfirm._formatChars(totalChars), label: "总字符数" },
      { value: ChunkConfirm._formatChars(maxPerChunk), label: "单块上限" }
    ];
    if (isLongDocument) {
      items.push({ value: "是", label: "长文档" });
    } else {
      items.push({ value: "否", label: "长文档" });
    }
  }

  for (var i = 0; i < items.length; i++) {
    var item = document.createElement("div");
    item.className = "chunk-stat";

    var val = document.createElement("div");
    val.className = "chunk-stat-value";
    val.textContent = items[i].value;
    item.appendChild(val);

    var label = document.createElement("div");
    label.className = "chunk-stat-label";
    label.textContent = items[i].label;
    item.appendChild(label);

    stats.appendChild(item);
  }

  container.appendChild(stats);
};

ChunkConfirm._renderChunkList = function () {
  var container = ChunkConfirm._els.chunkList;
  if (!container) return;

  container.textContent = "";

  // 短文档：不显示分块列表，显示提示信息
  if (ChunkConfirm.plan && ChunkConfirm.plan.is_short_document === true) {
    var shortNote = document.createElement("div");
    shortNote.style.padding = "20px";
    shortNote.style.textAlign = "center";
    shortNote.style.color = "var(--text-secondary)";
    shortNote.style.fontSize = "0.9rem";
    shortNote.textContent = "本文档为短文档（≤ 20,000 字符），无需分块，将进行单次分析。";
    container.appendChild(shortNote);
    return;
  }

  if (!ChunkConfirm.plan || !ChunkConfirm.plan.chunks || ChunkConfirm.plan.chunks.length === 0) {
    var empty = document.createElement("div");
    empty.style.padding = "20px";
    empty.style.textAlign = "center";
    empty.style.color = "var(--text-muted)";
    empty.style.fontSize = "0.88rem";
    empty.textContent = "暂无分块信息";
    container.appendChild(empty);
    return;
  }

  var chunks = ChunkConfirm.plan.chunks;
  var isLongDocument = chunks.length > 1;

  for (var i = 0; i < chunks.length; i++) {
    var chunk = chunks[i];
    var item = document.createElement("div");
    item.className = "chunk-item";

    var info = document.createElement("div");
    info.className = "chunk-item-info";

    var num = document.createElement("div");
    num.className = "chunk-item-num";
    num.textContent = (chunk.chunk_index != null ? (chunk.chunk_index + 1) : (i + 1));
    info.appendChild(num);

    var name = document.createElement("div");
    name.className = "chunk-item-name";

    var sectionTitles = chunk.section_titles || [];
    var parentSection = chunk.parent_section || "";
    var nameText = "第 " + (i + 1) + " 块";
    if (sectionTitles.length > 0) {
      nameText += "（" + sectionTitles.join(" / ") + "）";
    } else if (parentSection) {
      nameText += "（" + parentSection + "）";
    }
    if (chunk.is_paragraph_split) {
      nameText += " [段落拆分]";
    }
    name.textContent = nameText;
    info.appendChild(name);

    item.appendChild(info);

    var size = document.createElement("div");
    size.className = "chunk-item-size";
    var sizeText = ChunkConfirm._formatChars(chunk.char_count || 0);
    if (chunk.paragraph_count || chunk.evidence_count) {
      sizeText += " · " + (chunk.paragraph_count || 0) + " 段 · " + (chunk.evidence_count || 0) + " 证据";
    }
    size.textContent = sizeText;
    item.appendChild(size);

    container.appendChild(item);
  }

  // 长文档需要额外的综合请求
  if (isLongDocument) {
    var summaryItem = document.createElement("div");
    summaryItem.className = "chunk-item";
    summaryItem.style.background = "var(--accent-indigo-dim)";
    summaryItem.style.borderBottom = "none";

    var sumInfo = document.createElement("div");
    sumInfo.className = "chunk-item-info";

    var sumNum = document.createElement("div");
    sumNum.className = "chunk-item-num";
    sumNum.textContent = "★";
    sumNum.style.background = "var(--accent-indigo)";
    sumNum.style.color = "#fff";
    sumInfo.appendChild(sumNum);

    var sumName = document.createElement("div");
    sumName.className = "chunk-item-name";
    sumName.textContent = "综合汇总（最终调用，由后端自动发起）";
    sumInfo.appendChild(sumName);

    summaryItem.appendChild(sumInfo);

    var sumSize = document.createElement("div");
    sumSize.className = "chunk-item-size";
    sumSize.textContent = "汇总所有分块结果";
    summaryItem.appendChild(sumSize);

    container.appendChild(summaryItem);
  }
};

ChunkConfirm._updateConfirmText = function () {
  var textEl = ChunkConfirm._els.chunkConfirmText;
  if (!textEl) return;

  if (!ChunkConfirm.plan) {
    textEl.textContent = "等待后端返回分块计划";
    return;
  }

  var totalChunks = ChunkConfirm.plan.total_chunks || 0;
  var totalRequests = ChunkConfirm.plan.total_requests || 0;
  var isShortDoc = ChunkConfirm.plan.is_short_document === true;

  if (isShortDoc) {
    textEl.textContent = "我确认进行单次 API 调用（短文档，无需分块）";
  } else if (totalChunks > 1) {
    textEl.textContent = "我确认以上 " + totalChunks + " 个分块和 " + totalRequests + " 次 API 调用（以后端 chunk-plan 为准）";
  } else {
    textEl.textContent = "我确认进行单次 API 调用";
  }
};

ChunkConfirm._updateStartButton = function () {
  if (!ChunkConfirm._els.startAnalyzeBtn) return;
  var confirmed = ChunkConfirm._els.chunkConfirm && ChunkConfirm._els.chunkConfirm.checked;
  ChunkConfirm._els.startAnalyzeBtn.disabled = !confirmed;
};

ChunkConfirm._resetConfirm = function () {
  if (ChunkConfirm._els.chunkConfirm) {
    ChunkConfirm._els.chunkConfirm.checked = false;
  }
  ChunkConfirm._updateStartButton();
};

ChunkConfirm._formatChars = function (count) {
  if (count >= 10000) {
    return (count / 10000).toFixed(1) + " 万字符";
  } else if (count >= 1000) {
    return (count / 1000).toFixed(1) + " K字符";
  }
  return count + " 字符";
};

ChunkConfirm.isConfirmed = function () {
  return !!(ChunkConfirm._els.chunkConfirm && ChunkConfirm._els.chunkConfirm.checked);
};

/**
 * 兼容旧 API：返回空数组（后端为分块唯一事实来源，前端不再持有 chunk 正文）。
 */
ChunkConfirm.getChunks = function () {
  if (!ChunkConfirm.plan || !ChunkConfirm.plan.chunks) return [];
  // 返回不含正文的元数据列表
  return ChunkConfirm.plan.chunks.slice();
};

/**
 * 返回后端 chunk-plan 提供的总请求数。
 */
ChunkConfirm.getTotalRequests = function () {
  return ChunkConfirm.plan ? (ChunkConfirm.plan.total_requests || 0) : 0;
};

/**
 * 返回后端 chunk-plan 提供的总分块数。
 */
ChunkConfirm.getTotalChunks = function () {
  return ChunkConfirm.plan ? (ChunkConfirm.plan.total_chunks || 0) : 0;
};

/**
 * 是否为长文档（依据 is_long_document 标记或 total_chunks > 1）。
 */
ChunkConfirm.isLong = function () {
  if (!ChunkConfirm.plan) return false;
  if (ChunkConfirm.plan.is_long_document === true) return true;
  if (ChunkConfirm.plan.is_short_document === true) return false;
  return ChunkConfirm.plan.total_chunks > 1;
};

ChunkConfirm.clear = function () {
  ChunkConfirm.plan = null;

  if (ChunkConfirm._els.chunkSummary) {
    ChunkConfirm._els.chunkSummary.textContent = "";
  }
  if (ChunkConfirm._els.chunkList) {
    ChunkConfirm._els.chunkList.textContent = "";
  }
  if (ChunkConfirm._els.chunkConfirm) {
    ChunkConfirm._els.chunkConfirm.checked = false;
  }
  ChunkConfirm._updateStartButton();
};
