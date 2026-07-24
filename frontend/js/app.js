/**
 * ResearchFlow 主流程控制器（v1.2 生产版）
 *
 * 真实接入 FastAPI 后端：
 *   /api/parse/pdf | /api/parse/docx | /api/parse/text  (阶段 A)
 *   /api/v12/preprocess                                (阶段 B)
 *   /api/v12/chunk-plan                                (阶段 C, 仅计算)
 *   /api/v12/analyze | /api/v12/analyze-chunked        (阶段 D/E)
 *
 * 不生成任何 Mock 数据，不使用 setTimeout 模拟分析进度。
 * 质量确认状态真正控制 AI 调用，未确认时不发送任何分析请求。
 *
 * 全局对象：App
 */

var App = App || {};

App.currentStep = 1;
App.TOTAL_STEPS = 10;

App.preprocessResult = null;       // /api/v12/preprocess 返回的 parsed_document
App.parseResult = null;            // /api/parse/* 返回的原始结果（用于步骤 3 预览）
App.explanationResult = null;      // /api/v12/analyze(-chunked) 返回的讲解结果
App.chunkPlan = null;              // /api/v12/chunk-plan 返回的分块计划
App.detailLevel = "brief";
App.isAnalyzing = false;
App.analysisCancelled = false;

App._els = {};

App._STEP_NAMES = [
  "Provider 与 Key",
  "文档导入",
  "提取预览",
  "质量确认",
  "预处理摘要",
  "AI 讲解设置",
  "分块确认",
  "分析进度",
  "讲解结果",
  "导出与清除"
];

function safeSetText(element, text) {
  if (element) {
    element.textContent = (text != null) ? text : "";
  }
}

function createElement(tag, text, className) {
  var el = document.createElement(tag);
  if (text != null) {
    el.textContent = text;
  }
  if (className) {
    el.className = className;
  }
  return el;
}

App.init = function () {
  App._initDOMElements();
  App._renderStepIndicator();
  App._bindStepNavEvents();
  App._initSubmodules();
  App._goToStep(1);
};

App._initDOMElements = function () {
  App._els.stepTracks = document.getElementById("stepTracks");
  App._els.qualityConfirm = document.getElementById("qualityConfirm");
  App._els.qualityWarning = document.getElementById("qualityWarning");
  App._els.toStep5Btn = document.getElementById("toStep5Btn");
  App._els.configProvider = document.getElementById("configProvider");
  App._els.configModel = document.getElementById("configModel");
  App._els.startAnalyzeBtn = document.getElementById("startAnalyzeBtn");
  App._els.cancelAnalyzeBtn = document.getElementById("cancelAnalyzeBtn");
  App._els.progressFill = document.getElementById("progressFill");
  App._els.progressText = document.getElementById("progressText");
  App._els.progressPercent = document.getElementById("progressPercent");
  App._els.progressLog = document.getElementById("progressLog");
  App._els.exportMdBtn = document.getElementById("exportMdBtn");
  App._els.exportJsonBtn = document.getElementById("exportJsonBtn");
  App._els.includeFullText = document.getElementById("includeFullText");
  App._els.clearDocBtn = document.getElementById("clearDocBtn");
  App._els.clearKeyStep10Btn = document.getElementById("clearKeyStep10Btn");
  App._els.restartBtn = document.getElementById("restartBtn");
  App._els.toStep2Btn = document.getElementById("toStep2Btn");
};

App._initSubmodules = function () {
  if (typeof DocumentImporter !== "undefined" && DocumentImporter.init) {
    DocumentImporter.init();
  }
  if (typeof ExplanationRenderer !== "undefined" && ExplanationRenderer.init) {
    ExplanationRenderer.init();
  }
  if (typeof ChunkConfirm !== "undefined" && ChunkConfirm.init) {
    ChunkConfirm.init();
  }
  if (typeof AIPanel !== "undefined" && AIPanel.init) {
    AIPanel.init();
  }
};

App._renderStepIndicator = function () {
  var container = App._els.stepTracks;
  if (!container) return;

  container.textContent = "";

  for (var i = 0; i < App.TOTAL_STEPS; i++) {
    var stepNum = i + 1;
    var track = document.createElement("div");
    track.className = "step-track";
    track.setAttribute("data-step", stepNum);

    var num = document.createElement("span");
    num.className = "track-num";
    num.textContent = stepNum;
    track.appendChild(num);

    var label = document.createElement("span");
    label.textContent = App._STEP_NAMES[i] || ("步骤 " + stepNum);
    track.appendChild(label);

    container.appendChild(track);
  }
};

App._updateStepIndicator = function () {
  var tracks = App._els.stepTracks.querySelectorAll(".step-track");
  for (var i = 0; i < tracks.length; i++) {
    var step = parseInt(tracks[i].getAttribute("data-step"), 10);
    tracks[i].classList.remove("active", "completed");
    if (step === App.currentStep) {
      tracks[i].classList.add("active");
    } else if (step < App.currentStep) {
      tracks[i].classList.add("completed");
    }
  }
};

App._bindStepNavEvents = function () {
  var navButtons = {
    toStep2Btn: 2,
    backToStep1Btn: 1,
    toStep3Btn: 3,
    backToStep2Btn: 2,
    toStep4Btn: 4,
    backToStep3Btn: 3,
    toStep5Btn: 5,
    backToStep4Btn: 4,
    toStep6Btn: 6,
    backToStep5Btn: 5,
    toStep7Btn: 7,
    backToStep6Btn: 6,
    backToStep7Btn: 7,
    toStep10Btn: 10
  };

  var btnIds = Object.keys(navButtons);
  for (var i = 0; i < btnIds.length; i++) {
    (function (btnId, targetStep) {
      var btn = document.getElementById(btnId);
      if (btn) {
        btn.addEventListener("click", function () {
          if (btnId.indexOf("toStep") === 0 || btnId === "toStep10Btn") {
            App._handleNextStep(targetStep);
          } else {
            App._goToStep(targetStep);
          }
        });
      }
    })(btnIds[i], navButtons[btnIds[i]]);
  }

  if (App._els.qualityConfirm) {
    App._els.qualityConfirm.addEventListener("change", function () {
      if (App._els.toStep5Btn) {
        App._els.toStep5Btn.disabled = !App._els.qualityConfirm.checked;
      }
    });
  }

  var detailRadios = document.querySelectorAll('input[name="detailLevel"]');
  for (var j = 0; j < detailRadios.length; j++) {
    detailRadios[j].addEventListener("change", function (evt) {
      App.detailLevel = evt.target.value;
    });
  }

  if (App._els.startAnalyzeBtn) {
    App._els.startAnalyzeBtn.addEventListener("click", function () {
      App._startAnalysis();
    });
  }

  if (App._els.cancelAnalyzeBtn) {
    App._els.cancelAnalyzeBtn.addEventListener("click", function () {
      App._cancelAnalysis();
    });
  }

  if (App._els.exportMdBtn) {
    App._els.exportMdBtn.addEventListener("click", function () {
      App._exportMarkdown();
    });
  }

  if (App._els.exportJsonBtn) {
    App._els.exportJsonBtn.addEventListener("click", function () {
      App._exportJson();
    });
  }

  if (App._els.clearDocBtn) {
    App._els.clearDocBtn.addEventListener("click", function () {
      App._clearDocument();
    });
  }

  if (App._els.clearKeyStep10Btn) {
    App._els.clearKeyStep10Btn.addEventListener("click", function () {
      if (typeof AIPanel !== "undefined" && AIPanel.clearKey) {
        AIPanel.clearKey();
      }
    });
  }

  if (App._els.restartBtn) {
    App._els.restartBtn.addEventListener("click", function () {
      App._restart();
    });
  }
};

App._handleNextStep = function (targetStep) {
  if (targetStep === 3) {
    App._parseAndGoToStep3();
  } else if (targetStep === 5) {
    App._runPreprocessAndGo();
  } else if (targetStep === 7) {
    App._prepareChunksAndGo();
  } else {
    App._goToStep(targetStep);
  }
};

App._goToStep = function (stepNum) {
  if (stepNum < 1 || stepNum > App.TOTAL_STEPS) return;

  for (var i = 1; i <= App.TOTAL_STEPS; i++) {
    var section = document.getElementById("step" + i);
    if (section) {
      section.style.display = (i === stepNum) ? "" : "none";
    }
  }

  App.currentStep = stepNum;
  App._updateStepIndicator();
  window.scrollTo({ top: 0, behavior: "smooth" });
};

// ============================================================
// 步骤 2→3：调用真实 /api/parse/* 端点，渲染预览
// ============================================================

App._parseAndGoToStep3 = function () {
  if (typeof DocumentImporter === "undefined") return;

  DocumentImporter.parseDocument(function (err, doc) {
    if (err) {
      return;
    }
    App.parseResult = doc;
    App._renderExtractionPreview(doc);
    App._checkQualityAndSetupConfirm(doc);
    App._goToStep(3);
  });
};

App._renderExtractionPreview = function (doc) {
  var summaryEl = document.getElementById("extractionSummary");
  var previewEl = document.getElementById("extractionPreview");
  if (!summaryEl || !previewEl || !doc) return;

  summaryEl.textContent = "";
  previewEl.textContent = "";

  var grid = document.createElement("div");
  grid.className = "summary-grid";

  // 后端 parse 端点返回字段：source_type 通过 importType 推断；
  // PDF: total_pages/total_chars/extraction_quality/is_scanned/pages[]
  // DOCX: total_blocks/total_chars/blocks[]
  // TXT/MD/paste: total_paragraphs/total_chars/paragraphs[]
  var summaryItems = [];
  var importType = (typeof DocumentImporter !== "undefined" && DocumentImporter.importType) || "";

  if (importType === "pdf") {
    summaryItems = [
      { value: doc.total_pages || 0, label: "总页数" },
      { value: App._formatNumber(doc.total_chars || 0), label: "总字符数" },
      { value: doc.extraction_quality || "unknown", label: "提取质量" },
      { value: doc.is_scanned ? "是" : "否", label: "扫描件" }
    ];
  } else if (importType === "docx") {
    summaryItems = [
      { value: doc.total_blocks || 0, label: "总块数" },
      { value: App._formatNumber(doc.total_chars || 0), label: "总字符数" }
    ];
  } else {
    summaryItems = [
      { value: doc.total_paragraphs || 0, label: "段落数" },
      { value: App._formatNumber(doc.total_chars || 0), label: "总字符数" }
    ];
  }

  for (var i = 0; i < summaryItems.length; i++) {
    var item = document.createElement("div");
    item.className = "summary-item";

    var val = document.createElement("div");
    val.className = "summary-value";
    val.textContent = summaryItems[i].value;
    item.appendChild(val);

    var label = document.createElement("div");
    label.className = "summary-label";
    label.textContent = summaryItems[i].label;
    item.appendChild(label);

    grid.appendChild(item);
  }

  summaryEl.appendChild(grid);

  if (doc.pages && doc.pages.length > 0) {
    App._renderPdfPreview(previewEl, doc.pages);
  } else if (doc.blocks && doc.blocks.length > 0) {
    App._renderDocxPreview(previewEl, doc.blocks);
  } else if (doc.paragraphs && doc.paragraphs.length > 0) {
    App._renderTextPreview(previewEl, doc.paragraphs);
  }
};

App._renderPdfPreview = function (container, pages) {
  for (var i = 0; i < pages.length; i++) {
    var page = pages[i];
    var pageDiv = document.createElement("div");
    pageDiv.className = "preview-page";
    if (i === 0) pageDiv.classList.add("expanded");

    var header = document.createElement("div");
    header.className = "preview-page-header";

    var title = document.createElement("span");
    title.className = "preview-page-title";
    title.textContent = "第 " + page.page_num + " 页";
    header.appendChild(title);

    var meta = document.createElement("div");
    meta.className = "preview-page-meta";

    var count = document.createElement("span");
    count.className = "preview-page-count";
    count.textContent = (page.char_count || 0) + " 字符";
    meta.appendChild(count);

    var toggle = document.createElement("span");
    toggle.className = "preview-page-toggle";
    toggle.textContent = "展开/收起";
    meta.appendChild(toggle);

    header.appendChild(meta);
    pageDiv.appendChild(header);

    var content = document.createElement("div");
    content.className = "preview-page-content";
    content.textContent = page.text || "";
    pageDiv.appendChild(content);

    (function (div) {
      header.addEventListener("click", function () {
        div.classList.toggle("expanded");
      });
    })(pageDiv);

    container.appendChild(pageDiv);
  }
};

App._renderDocxPreview = function (container, blocks) {
  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    var blockDiv = document.createElement("div");
    blockDiv.className = "preview-block " + (block.type || "paragraph");

    var styleHint = "";
    if (block.style) {
      styleHint = " [" + block.style;
      if (block.level) styleHint += " L" + block.level;
      styleHint += "]";
    }

    if (block.type === "table" && block.rows) {
      var tableHint = document.createElement("div");
      tableHint.className = "preview-block-meta";
      tableHint.textContent = "表格（" + block.rows + " 行 × " + (block.cols || 0) + " 列）";
      blockDiv.appendChild(tableHint);
    }

    var textEl = document.createElement("div");
    textEl.className = "preview-block-text";
    textEl.textContent = (block.text || "") + styleHint;
    blockDiv.appendChild(textEl);

    container.appendChild(blockDiv);
  }
};

App._renderTextPreview = function (container, paragraphs) {
  for (var i = 0; i < paragraphs.length; i++) {
    var p = paragraphs[i];
    var pDiv = document.createElement("div");
    pDiv.className = "preview-block paragraph";

    var metaEl = document.createElement("div");
    metaEl.className = "preview-block-meta";
    metaEl.textContent = "段落 " + (p.index || (i + 1)) + "（" + (p.char_count || 0) + " 字符）";
    pDiv.appendChild(metaEl);

    var textEl = document.createElement("div");
    textEl.className = "preview-block-text";
    textEl.textContent = p.text || "";
    pDiv.appendChild(textEl);

    container.appendChild(pDiv);
  }
};

App._checkQualityAndSetupConfirm = function (doc) {
  var warningEl = App._els.qualityWarning;
  var confirmEl = App._els.qualityConfirm;
  var nextBtn = App._els.toStep5Btn;
  if (!warningEl || !confirmEl || !nextBtn) return;

  // 后端字段：extraction_quality (good/poor/empty)，is_scanned
  var quality = doc.extraction_quality || "good";
  var isScanned = !!doc.is_scanned;

  warningEl.style.display = "none";
  warningEl.className = "quality-warning";
  warningEl.textContent = "";

  confirmEl.checked = false;
  confirmEl.disabled = false;
  nextBtn.disabled = true;

  if (isScanned || quality === "scanned" || quality === "poor" || quality === "empty") {
    warningEl.style.display = "";
    warningEl.classList.add("error");
    var blockReason = "";
    if (isScanned) {
      blockReason = "检测到扫描型 PDF，无法提取文本。";
    } else if (quality === "empty") {
      blockReason = "未提取到任何文本。";
    } else {
      blockReason = "提取质量较差（" + quality + "）。";
    }
    warningEl.textContent = "⚠️ " + blockReason + "建议使用粘贴文本方式导入，或更换为文本型 PDF/DOCX。";
    // 允许用户查看但仍可继续（仅用于浏览），但 toStep5 仍由 checkbox 控制
    confirmEl.disabled = false;
  } else if (quality === "good") {
    warningEl.style.display = "";
    warningEl.classList.add("success");
    warningEl.textContent = "✓ 提取质量良好，请确认后继续。";
  }
};

// ============================================================
// 步骤 4→5：调用真实 /api/v12/preprocess 端点
// ============================================================

App._runPreprocessAndGo = function () {
  // 质量确认门控：未确认则不发送
  if (!App._els.qualityConfirm || !App._els.qualityConfirm.checked) {
    return;
  }

  if (typeof DocumentImporter === "undefined") return;

  // 取阶段 A 返回的原始输入（含 source_type/filename/pages|blocks|text）
  var preprocessInput = DocumentImporter.getPreprocessInput();
  if (!preprocessInput) {
    App._showPreprocessError("未找到解析结果，请返回上一步重新导入");
    return;
  }

  // 进一步门控：扫描件/空文本禁止继续
  var parseResult = App.parseResult || {};
  if (parseResult.is_scanned || parseResult.extraction_quality === "empty") {
    App._showPreprocessError("提取质量不满足继续条件（扫描件或空文本），请使用粘贴文本方式重新导入");
    return;
  }

  App._runPreprocess(preprocessInput, function (err, parsedDocument) {
    if (err) {
      return;
    }
    App.preprocessResult = parsedDocument;
    // 同步给 DocumentImporter，便于证据跳转
    if (typeof DocumentImporter !== "undefined" && DocumentImporter.setParsedDocument) {
      DocumentImporter.setParsedDocument(parsedDocument);
    }
    App._renderPreprocessResult(parsedDocument);
    App._goToStep(5);
  });
};

App._showPreprocessError = function (message) {
  var warningsEl = document.getElementById("preprocessWarnings");
  if (warningsEl) {
    warningsEl.style.display = "";
    warningsEl.textContent = "";
    var h4 = document.createElement("h4");
    h4.textContent = "错误";
    warningsEl.appendChild(h4);
    var p = document.createElement("p");
    p.textContent = message;
    p.style.color = "var(--accent-red, #d33)";
    warningsEl.appendChild(p);
  }
};

App._runPreprocess = function (preprocessInput, callback) {
  fetch("/api/v12/preprocess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(preprocessInput)
  })
    .then(function (res) {
      return App._handleHttpResponse(res, "/api/v12/preprocess");
    })
    .then(function (data) {
      if (data && data.status === "ok" && data.parsed_document) {
        if (callback) callback(null, data.parsed_document);
      } else {
        var errMsg = (data && data.message) ? data.message : "预处理失败";
        App._showPreprocessError(errMsg);
        if (callback) callback({ error: errMsg }, null);
      }
    })
    .catch(function (err) {
      var msg = App._formatNetworkError(err);
      App._showPreprocessError("预处理请求失败：" + msg);
      if (callback) callback({ error: msg }, null);
    });
};

App._renderPreprocessResult = function (doc) {
  var summaryEl = document.getElementById("preprocessSummary");
  var warningsEl = document.getElementById("preprocessWarnings");
  if (!summaryEl || !warningsEl || !doc) return;

  summaryEl.textContent = "";
  warningsEl.style.display = "none";

  // 真实 ParsedDocument 字段：sections/paragraphs/evidence/preprocess_candidates/warnings/total_chars
  var sections = doc.sections || [];
  var paragraphs = doc.paragraphs || [];
  var evidence = doc.evidence || [];
  var candidates = doc.preprocess_candidates || {};
  var paramCount = (candidates.parameters || []).length;
  var metricCount = (candidates.metrics || []).length;
  var termCount = (candidates.terms || []).length;

  var items = [
    { value: sections.length, label: "章节数" },
    { value: paragraphs.length, label: "段落数" },
    { value: evidence.length, label: "证据数" },
    { value: paramCount + metricCount + termCount, label: "候选数" },
    { value: App._formatNumber(doc.total_chars || 0), label: "总字符数" }
  ];

  for (var i = 0; i < items.length; i++) {
    var item = document.createElement("div");
    item.className = "preprocess-item";

    var val = document.createElement("div");
    val.className = "preprocess-item-value";
    val.textContent = items[i].value;
    item.appendChild(val);

    var label = document.createElement("div");
    label.className = "preprocess-item-label";
    label.textContent = items[i].label;
    item.appendChild(label);

    summaryEl.appendChild(item);
  }

  if (doc.warnings && doc.warnings.length > 0) {
    warningsEl.style.display = "";
    warningsEl.textContent = "";

    var h4 = document.createElement("h4");
    h4.textContent = "警告";
    warningsEl.appendChild(h4);

    var ul = document.createElement("ul");
    for (var j = 0; j < doc.warnings.length; j++) {
      var li = document.createElement("li");
      li.textContent = doc.warnings[j];
      ul.appendChild(li);
    }
    warningsEl.appendChild(ul);
  }
};

// ============================================================
// 步骤 6→7：调用真实 /api/v12/chunk-plan 端点（后端为分块唯一事实来源）
// ============================================================

App._prepareChunksAndGo = function () {
  if (typeof AIPanel !== "undefined") {
    safeSetText(App._els.configProvider, AIPanel.currentProvider ? AIPanel.currentProvider.toUpperCase() : "—");
    safeSetText(App._els.configModel, AIPanel.currentModel || "—");
  }

  if (!App.preprocessResult) {
    App._showChunkPlanError("未找到预处理结果，请返回上一步");
    return;
  }

  // 短文档判定：以服务端限制为准（total_chars <= 20000）
  // 短文档不调用 /api/v12/chunk-plan，不调用 /api/v12/analyze-chunked
  // 只调用 /api/v12/analyze，总请求数 = 1，不显示分块列表
  var totalChars = App.preprocessResult.total_chars || 0;
  var SHORT_DOC_THRESHOLD = 20000;
  if (totalChars <= SHORT_DOC_THRESHOLD) {
    var shortPlan = {
      total_chars: totalChars,
      total_chunks: 0,            // 0 表示"不适用"（短文档不分块）
      total_requests: 1,          // 短文档只发起 1 次请求
      max_chars_per_chunk: SHORT_DOC_THRESHOLD,
      chunks: [],                 // 短文档不显示分块列表
      is_short_document: true,    // 显式标记短文档
      is_long_document: false
    };
    App.chunkPlan = shortPlan;
    if (typeof ChunkConfirm !== "undefined" && ChunkConfirm.renderPlan) {
      ChunkConfirm.renderPlan(shortPlan);
    }
    App._goToStep(7);
    return;
  }

  // 长文档：调用后端 chunk-plan，前端不再独立分块
  App._fetchChunkPlan(App.preprocessResult, function (err, plan) {
    if (err) {
      return;
    }
    // 标记为长文档（chunk-plan 返回的 total_chunks 应 > 1）
    plan.is_long_document = (plan.total_chunks || 0) > 1;
    plan.is_short_document = false;
    App.chunkPlan = plan;
    if (typeof ChunkConfirm !== "undefined" && ChunkConfirm.renderPlan) {
      ChunkConfirm.renderPlan(plan);
    }
    App._goToStep(7);
  });
};

App._showChunkPlanError = function (message) {
  var summaryEl = document.getElementById("chunkSummary");
  if (summaryEl) {
    summaryEl.textContent = "";
    var errDiv = document.createElement("div");
    errDiv.className = "chunk-error";
    errDiv.style.color = "var(--accent-red, #d33)";
    errDiv.textContent = message;
    summaryEl.appendChild(errDiv);
  }
};

App._fetchChunkPlan = function (parsedDocument, callback) {
  fetch("/api/v12/chunk-plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parsed_document: parsedDocument, max_chars: 20000 })
  })
    .then(function (res) {
      return App._handleHttpResponse(res, "/api/v12/chunk-plan");
    })
    .then(function (data) {
      if (data && data.status === "ok") {
        if (callback) callback(null, data);
      } else {
        var errMsg = (data && data.message) ? data.message : "分块计划失败";
        App._showChunkPlanError(errMsg);
        if (callback) callback({ error: errMsg }, null);
      }
    })
    .catch(function (err) {
      var msg = App._formatNetworkError(err);
      App._showChunkPlanError("分块计划请求失败：" + msg);
      if (callback) callback({ error: msg }, null);
    });
};

// ============================================================
// 步骤 7→8→9：调用真实 /api/v12/analyze 或 /api/v12/analyze-chunked
// ============================================================

App._startAnalysis = function () {
  if (App.isAnalyzing) return;

  // 质量确认门控（防止绕过）
  if (!App._els.qualityConfirm || !App._els.qualityConfirm.checked) {
    App._addProgressLog("错误：未确认提取质量，无法开始分析", "error");
    return;
  }

  if (typeof ChunkConfirm !== "undefined" && !ChunkConfirm.isConfirmed()) {
    return;
  }

  if (!App.preprocessResult) {
    App._addProgressLog("错误：未找到预处理结果", "error");
    return;
  }

  if (typeof AIPanel === "undefined" || !AIPanel.currentProvider || !AIPanel.currentModel) {
    App._addProgressLog("错误：Provider 或模型未配置", "error");
    return;
  }

  App.isAnalyzing = true;
  App.analysisCancelled = false;

  App._goToStep(8);
  App._resetProgress();

  // 根据文档长度决定调用单次或分块
  // 短文档（total_chars <= 20000）：is_short_document=true 或 total_chunks <= 1
  //   → 调用 /api/v12/analyze（单次分析）
  // 长文档（total_chars > 20000 且 total_chunks > 1）
  //   → 调用 /api/v12/analyze-chunked（分块分析）
  var plan = App.chunkPlan || {};
  var isShortDoc = plan.is_short_document === true ||
                   (plan.total_chunks || 0) <= 1 ||
                   (App.preprocessResult.total_chars || 0) <= 20000;
  var totalRequests = isShortDoc ? 1 : (plan.total_requests || 1);

  App._addProgressLog("开始 AI 讲解分析...", "info");
  App._addProgressLog("Provider: " + AIPanel.currentProvider + "，模型: " + AIPanel.currentModel, "info");
  App._addProgressLog("总请求数: " + totalRequests, "info");

  // 真实进度展示（非 setTimeout 模拟）
  if (isShortDoc) {
    App._setProgress(10, "请求已提交（单次分析）");
    App._addProgressLog("请求已提交到后端（/api/v12/analyze）", "info");
    App._runSingleAnalysis();
  } else {
    var totalChunks = plan.total_chunks || 1;
    App._setProgress(10, "请求已提交（分块分析，共 " + totalChunks + " 块）");
    App._addProgressLog("后端正在依次分析分块（/api/v12/analyze-chunked）", "info");
    App._runChunkedAnalysis();
  }
};

App._runSingleAnalysis = function () {
  var payload = {
    provider: AIPanel.currentProvider,
    model: AIPanel.currentModel,
    parsed_document: App.preprocessResult,
    analysis_depth: App.detailLevel || "brief"
  };

  fetch("/api/v12/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })
    .then(function (res) {
      return App._handleHttpResponse(res, "/api/v12/analyze");
    })
    .then(function (data) {
      if (App.analysisCancelled) {
        App._addProgressLog("分析已取消", "error");
        App.isAnalyzing = false;
        return;
      }

      if (data && data.status === "ok") {
        App._setProgress(100, "分析完成");
        App._addProgressLog("AI 讲解分析完成", "success");
        if (data.partial) {
          App._addProgressLog("注意：本次为部分结果，部分模块可能不完整", "warning");
        }
        if (data.warnings && data.warnings.length > 0) {
          for (var i = 0; i < data.warnings.length; i++) {
            App._addProgressLog("后端警告: " + data.warnings[i], "warning");
          }
        }
        if (data.invalid_evidence_count > 0) {
          App._addProgressLog("无效证据引用数: " + data.invalid_evidence_count, "warning");
        }
        App.isAnalyzing = false;
        App._showExplanationResult(data);
      } else {
        var errMsg = (data && data.message) ? data.message : "AI 分析失败";
        var errType = (data && data.error_type) ? data.error_type : "unknown";
        App._setProgress(0, "分析失败");
        App._addProgressLog("分析失败: " + errMsg + " (类型: " + errType + ")", "error");
        if (data && data.retryable) {
          App._addProgressLog("该错误可重试，请检查后再次点击开始", "info");
        }
        App.isAnalyzing = false;
      }
    })
    .catch(function (err) {
      var msg = App._formatNetworkError(err);
      App._setProgress(0, "请求失败");
      App._addProgressLog("请求失败: " + msg, "error");
      App.isAnalyzing = false;
    });
};

App._runChunkedAnalysis = function () {
  var plan = App.chunkPlan || {};
  var maxChars = plan.max_chars_per_chunk || 20000;

  var payload = {
    provider: AIPanel.currentProvider,
    model: AIPanel.currentModel,
    parsed_document: App.preprocessResult,
    analysis_depth: App.detailLevel || "brief",
    max_chars: maxChars
  };

  fetch("/api/v12/analyze-chunked", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })
    .then(function (res) {
      return App._handleHttpResponse(res, "/api/v12/analyze-chunked");
    })
    .then(function (data) {
      if (App.analysisCancelled) {
        App._addProgressLog("分析已取消", "error");
        App.isAnalyzing = false;
        return;
      }

      if (data && data.status === "ok") {
        App._setProgress(100, "分析完成");
        App._addProgressLog("分块分析完成", "success");
        App._addProgressLog("总分块数: " + (data.total_chunks || 0) + "，总请求数: " + (data.total_requests || 0), "info");
        if (data.partial) {
          App._addProgressLog("注意：本次为部分结果，部分分块可能未完成", "warning");
        }
        if (data.skipped_chunks && data.skipped_chunks.length > 0) {
          App._addProgressLog("跳过的分块: " + data.skipped_chunks.join(", "), "warning");
        }
        if (data.warnings && data.warnings.length > 0) {
          for (var i = 0; i < data.warnings.length; i++) {
            App._addProgressLog("后端警告: " + data.warnings[i], "warning");
          }
        }
        if (data.invalid_evidence_count > 0) {
          App._addProgressLog("无效证据引用数: " + data.invalid_evidence_count, "warning");
        }
        App.isAnalyzing = false;
        App._showExplanationResult(data);
      } else {
        var errMsg = (data && data.message) ? data.message : "分块分析失败";
        var errType = (data && data.error_type) ? data.error_type : "unknown";
        App._setProgress(0, "分析失败");
        App._addProgressLog("分块分析失败: " + errMsg + " (类型: " + errType + ")", "error");
        if (data && data.retryable) {
          App._addProgressLog("该错误可重试，请检查后再次点击开始", "info");
        }
        if (data && data.skipped_chunks && data.skipped_chunks.length > 0) {
          App._addProgressLog("跳过的分块: " + data.skipped_chunks.join(", "), "warning");
        }
        App.isAnalyzing = false;
      }
    })
    .catch(function (err) {
      var msg = App._formatNetworkError(err);
      App._setProgress(0, "请求失败");
      App._addProgressLog("请求失败: " + msg, "error");
      App.isAnalyzing = false;
    });
};

App._cancelAnalysis = function () {
  App.analysisCancelled = true;
  App._addProgressLog("收到取消请求（注意：当前后端为单次 HTTP 请求，无法真正中断已发出的调用）", "warning");
};

App._resetProgress = function () {
  App._setProgress(0, "准备中...");
  if (App._els.progressLog) {
    App._els.progressLog.textContent = "";
  }
};

App._setProgress = function (percent, text) {
  if (App._els.progressFill) {
    App._els.progressFill.style.width = percent + "%";
  }
  if (App._els.progressPercent) {
    App._els.progressPercent.textContent = percent + "%";
  }
  if (App._els.progressText) {
    App._els.progressText.textContent = text || "";
  }
};

App._addProgressLog = function (message, type) {
  if (!App._els.progressLog) return;

  var item = document.createElement("div");
  item.className = "progress-log-item" + (type ? " " + type : "");
  item.textContent = "[" + new Date().toLocaleTimeString() + "] " + message;
  App._els.progressLog.appendChild(item);
  App._els.progressLog.scrollTop = App._els.progressLog.scrollHeight;
};

App._showExplanationResult = function (response) {
  if (typeof ExplanationRenderer !== "undefined" && response) {
    // 统一入口：renderResponse 内部只标准化一次，禁止重复 normalize
    // 返回标准化结果（null 表示 payload 未找到）
    var normalized = ExplanationRenderer.renderResponse(response);

    // 检查是否找到有效 analysis payload
    // 后端返回 success=true 但找不到任何 13 块字段时，显示明确错误
    // 不允许伪装成"论文未提供"
    if (!normalized) {
      App._addProgressLog("错误：后端返回成功，但未找到论文讲解结果（ai_analysis/final_analysis 字段缺失）", "error");
      App.explanationResult = null;
      App._renderPayloadNotFoundError(response);
      App._goToStep(9);
      return;
    }

    App.explanationResult = normalized;
  }
  App._goToStep(9);
};

App._renderPayloadNotFoundError = function (response) {
  if (typeof ExplanationRenderer === "undefined") return;
  var container = ExplanationRenderer._els.resultContent;
  if (!container) return;
  container.textContent = "";

  var errDiv = document.createElement("div");
  errDiv.className = "result-error";
  errDiv.style.padding = "24px";
  errDiv.style.textAlign = "center";

  var h3 = document.createElement("h3");
  h3.style.color = "var(--accent-red, #d33)";
  h3.textContent = "后端返回成功，但未找到论文讲解结果";
  errDiv.appendChild(h3);

  var p = document.createElement("p");
  p.style.color = "var(--text-secondary)";
  p.style.marginTop = "12px";
  p.textContent = "后端 HTTP 响应状态为 ok，但响应体中未找到 13 块 analysis payload。" +
                  "可能原因：后端响应字段名变更、综合分析返回空结构、或后端逻辑错误。" +
                  "请检查后端日志或重新分析。";
  errDiv.appendChild(p);

  // 显示响应顶层字段（脱敏，帮助诊断）
  if (response && typeof response === "object") {
    var fieldList = document.createElement("p");
    fieldList.style.marginTop = "12px";
    fieldList.style.fontSize = "0.85rem";
    fieldList.style.color = "var(--text-muted)";
    var keys = [];
    for (var k in response) {
      if (Object.prototype.hasOwnProperty.call(response, k)) {
        keys.push(k);
      }
    }
    fieldList.textContent = "响应顶层字段：" + keys.join(", ");
    errDiv.appendChild(fieldList);
  }

  container.appendChild(errDiv);
};

App._exportMarkdown = function () {
  if (!App.explanationResult) return;
  if (typeof Exporter !== "undefined" && Exporter.downloadV12Markdown) {
    var includeFull = App._els.includeFullText && App._els.includeFullText.checked;
    Exporter.downloadV12Markdown(App.explanationResult, includeFull);
  }
};

App._exportJson = function () {
  if (!App.explanationResult) return;
  if (typeof Exporter !== "undefined" && Exporter.downloadV12Json) {
    var includeFull = App._els.includeFullText && App._els.includeFullText.checked;
    Exporter.downloadV12Json(App.explanationResult, includeFull);
  }
};

App._clearDocument = function () {
  if (typeof DocumentImporter !== "undefined" && DocumentImporter.clear) {
    DocumentImporter.clear();
  }
  if (typeof ChunkConfirm !== "undefined" && ChunkConfirm.clear) {
    ChunkConfirm.clear();
  }

  App.preprocessResult = null;
  App.parseResult = null;
  App.explanationResult = null;
  App.chunkPlan = null;
  App.detailLevel = "brief";

  // 重置质量确认状态（防止状态残留绕过）
  var qualityConfirm = document.getElementById("qualityConfirm");
  if (qualityConfirm) {
    qualityConfirm.checked = false;
    qualityConfirm.disabled = false;
  }
  if (App._els.toStep5Btn) {
    App._els.toStep5Btn.disabled = true;
  }
  if (App._els.qualityWarning) {
    App._els.qualityWarning.style.display = "none";
    App._els.qualityWarning.textContent = "";
    App._els.qualityWarning.className = "quality-warning";
  }

  var detailRadios = document.querySelectorAll('input[name="detailLevel"]');
  for (var i = 0; i < detailRadios.length; i++) {
    detailRadios[i].checked = (detailRadios[i].value === "brief");
  }

  // 重置解析/预处理面板
  var extractionSummary = document.getElementById("extractionSummary");
  var extractionPreview = document.getElementById("extractionPreview");
  var preprocessSummary = document.getElementById("preprocessSummary");
  var preprocessWarnings = document.getElementById("preprocessWarnings");
  if (extractionSummary) extractionSummary.textContent = "";
  if (extractionPreview) extractionPreview.textContent = "";
  if (preprocessSummary) preprocessSummary.textContent = "";
  if (preprocessWarnings) {
    preprocessWarnings.style.display = "none";
    preprocessWarnings.textContent = "";
  }
};

App._restart = function () {
  App._clearDocument();
  App._goToStep(1);
};

App._formatNumber = function (num) {
  if (num >= 10000) {
    return (num / 10000).toFixed(1) + " 万";
  } else if (num >= 1000) {
    return (num / 1000).toFixed(1) + " K";
  }
  return String(num);
};

// ============================================================
// HTTP 响应处理与错误格式化
// ============================================================

App._handleHttpResponse = function (res, endpointName) {
  // 4xx/5xx 转为统一的 {status: error, message}
  if (res.status === 400) {
    return res.json().catch(function () {
      return { status: "error", message: "请求参数错误（400）" };
    }).then(function (data) {
      return {
        status: "error",
        message: (data && data.message) ? data.message : "请求参数错误（400）",
        error_type: "bad_request",
        retryable: false
      };
    });
  }
  if (res.status === 401) {
    return Promise.resolve({
      status: "error",
      message: "API Key 无效或未设置（401）",
      error_type: "auth_error",
      retryable: false
    });
  }
  if (res.status === 402) {
    return Promise.resolve({
      status: "error",
      message: "API 余额不足（402）",
      error_type: "insufficient_balance",
      retryable: false
    });
  }
  if (res.status === 413) {
    return Promise.resolve({
      status: "error",
      message: "文件或文本超过大小限制（413）",
      error_type: "payload_too_large",
      retryable: false
    });
  }
  if (res.status === 415) {
    return Promise.resolve({
      status: "error",
      message: "Content-Type 不正确（415）",
      error_type: "unsupported_media_type",
      retryable: false
    });
  }
  if (res.status === 429) {
    return Promise.resolve({
      status: "error",
      message: "请求过于频繁，请稍后重试（429）",
      error_type: "rate_limited",
      retryable: true
    });
  }
  if (res.status >= 500) {
    return res.json().catch(function () {
      return { status: "error", message: "服务器内部错误（" + res.status + "）" };
    }).then(function (data) {
      return {
        status: "error",
        message: (data && data.message) ? data.message : ("服务器内部错误（" + res.status + "）"),
        error_type: "server_error",
        retryable: true
      };
    });
  }
  return res.json();
};

App._formatNetworkError = function (err) {
  if (err && err.message) {
    var msg = err.message;
    if (msg.indexOf("Failed to fetch") >= 0 || msg.indexOf("NetworkError") >= 0) {
      return "无法连接到后端服务（请确认本地后端已启动并监听 127.0.0.1:8000）";
    }
    // 不输出可能包含 Key/路径/正文的内容
    return msg;
  }
  return String(err || "未知错误");
};

document.addEventListener("DOMContentLoaded", function () {
  App.init();
});
