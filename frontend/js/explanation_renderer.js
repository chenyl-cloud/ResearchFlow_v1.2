/**
 * ResearchFlow 讲解结果渲染器（v1.2 生产版）
 *
 * 完全匹配后端 schemas_v12.V12_TOP_LEVEL_KEYS 的 13 个顶层字段：
 *   summaries, research_context, input_output, method_explanation,
 *   term_classroom, experimental_setup, experiments, contributions,
 *   limitations, reproduction, learning_guide, evidence_map, metadata
 *
 * 不再生成 Mock 数据。所有渲染输入必须来自真实后端响应。
 *
 * 全局对象：ExplanationRenderer
 */

var ExplanationRenderer = ExplanationRenderer || {};

ExplanationRenderer._MISSING_TEXT = "论文未提供该信息，需结合原文核验。";

// 13 个顶层模块定义（key 必须与后端 V12_TOP_LEVEL_KEYS 一致）
// 使用 rendererName 字符串而非函数引用，避免文件声明顺序导致 undefined
ExplanationRenderer._BLOCK_DEFS = [
  { key: "summaries", title: "总结（一句话 / 简要 / 详细）", num: "01",
    rendererName: "_renderSummaries" },
  { key: "research_context", title: "研究背景、问题与目的", num: "02",
    rendererName: "_renderResearchContext" },
  { key: "input_output", title: "输入、输出、训练与推理", num: "03",
    rendererName: "_renderInputOutput" },
  { key: "method_explanation", title: "方法模块与完整流程", num: "04",
    rendererName: "_renderMethodExplanation" },
  { key: "term_classroom", title: "术语课堂", num: "05",
    rendererName: "_renderTermClassroom" },
  { key: "experimental_setup", title: "实验设置", num: "06",
    rendererName: "_renderExperimentalSetup" },
  { key: "experiments", title: "实验结果与对比", num: "07",
    rendererName: "_renderExperiments" },
  { key: "contributions", title: "贡献", num: "08",
    rendererName: "_renderContributions" },
  { key: "limitations", title: "局限", num: "09",
    rendererName: "_renderLimitations" },
  { key: "reproduction", title: "复现指南", num: "10",
    rendererName: "_renderReproduction" },
  { key: "learning_guide", title: "学习指南", num: "11",
    rendererName: "_renderLearningGuide" },
  { key: "evidence_map", title: "证据地图", num: "12",
    rendererName: "_renderEvidenceMap" },
  { key: "metadata", title: "元数据与 Token 用量", num: "13",
    rendererName: "_renderMetadata" }
];

ExplanationRenderer.currentResult = null;
ExplanationRenderer._activeTab = "summaries";
ExplanationRenderer._els = {};

ExplanationRenderer.init = function () {
  ExplanationRenderer._els.resultTabs = document.getElementById("resultTabs");
  ExplanationRenderer._els.resultContent = document.getElementById("resultContent");
  ExplanationRenderer.validateRendererRegistry();
};

/**
 * 初始化完整性检查：验证全部 _BLOCK_DEFS 的 rendererName 都能解析为 function。
 *
 * 检查项：
 * - key 非空
 * - rendererName 非空
 * - ExplanationRenderer[rendererName] 为 function
 * - key 全局唯一
 * - 13 个模块全部存在
 *
 * 发现错误时：console.error 输出模块 key 和 rendererName，
 * 结果页面显示开发错误，不显示"论文未提供"。
 * 不输出 API Key、正文或模型响应。
 */
ExplanationRenderer.validateRendererRegistry = function () {
  var defs = ExplanationRenderer._BLOCK_DEFS;
  var errors = [];
  var seenKeys = {};

  if (!defs || defs.length === 0) {
    errors.push("_BLOCK_DEFS 为空");
  }

  for (var i = 0; i < defs.length; i++) {
    var def = defs[i];
    if (!def) {
      errors.push("_BLOCK_DEFS[" + i + "] 为空");
      continue;
    }
    if (!def.key) {
      errors.push("_BLOCK_DEFS[" + i + "] 缺少 key");
    }
    if (def.key && seenKeys[def.key]) {
      errors.push("_BLOCK_DEFS 中 key 重复：" + def.key);
    }
    if (def.key) {
      seenKeys[def.key] = true;
    }
    if (!def.rendererName) {
      errors.push("模块 " + (def.key || "(空)") + " 缺少 rendererName");
    } else {
      var fn = ExplanationRenderer[def.rendererName];
      if (typeof fn !== "function") {
        errors.push("模块 " + def.key + " 的渲染器未注册：" + def.rendererName +
                    "（typeof=" + typeof fn + "）");
      }
    }
  }

  // 检查 13 个模块是否全部存在
  var expectedKeys = ExplanationRenderer._TOP_LEVEL_KEYS;
  for (var j = 0; j < expectedKeys.length; j++) {
    if (!seenKeys[expectedKeys[j]]) {
      errors.push("缺少模块：" + expectedKeys[j]);
    }
  }

  if (errors.length > 0) {
    console.error("[ExplanationRenderer] validateRendererRegistry 失败：");
    for (var e = 0; e < errors.length; e++) {
      console.error("  - " + errors[e]);
    }
    // 在结果内容区显示开发错误
    var content = ExplanationRenderer._els.resultContent;
    if (content) {
      content.textContent = "";
      var errBox = document.createElement("div");
      errBox.style.color = "var(--accent-red, #d33)";
      errBox.style.padding = "16px";
      errBox.style.border = "1px solid var(--accent-red, #d33)";
      errBox.style.borderRadius = "4px";
      errBox.textContent = "结果渲染器注册失败（" + errors.length + " 项）：" + errors.join("；");
      content.appendChild(errBox);
    }
    return false;
  }

  return true;
};

/**
 * 将后端响应标准化为渲染器使用的统一结构。
 *
 * 后端 /api/v12/analyze 与 /api/v12/analyze-chunked 返回：
 *   {
 *     status: "ok",
 *     ai_analysis: <13 模块结构>,
 *     usage: {prompt_tokens, completion_tokens, total_tokens},
 *     model, provider, analysis_depth, duration_ms,
 *     partial, warnings, invalid_evidence_count,
 *     // 仅 analyze-chunked:
 *     chunk_results, chunk_summaries, skipped_chunks, total_chunks, total_requests
 *   }
 *
 * 渲染器统一使用：
 *   - result.<13 模块>（直接来自 ai_analysis）
 *   - result._meta.provider / model / analysis_depth / usage / partial / warnings
 *   - result._meta.skipped_chunks / total_chunks / total_requests / duration_ms
 */
ExplanationRenderer._TOP_LEVEL_KEYS = [
  "summaries", "research_context", "input_output", "method_explanation",
  "term_classroom", "experimental_setup", "experiments", "contributions",
  "limitations", "reproduction", "learning_guide", "evidence_map", "metadata"
];

ExplanationRenderer.normalizeBackendResponse = function (response) {
  if (!response) return null;

  // 统一提取 13 块 analysis payload（兼容多种字段名）
  var ai = ExplanationRenderer.extractAnalysisPayload(response);
  var result = {};

  // 复制 13 个顶层模块
  for (var i = 0; i < ExplanationRenderer._TOP_LEVEL_KEYS.length; i++) {
    var k = ExplanationRenderer._TOP_LEVEL_KEYS[i];
    if (ai[k] && typeof ai[k] === "object") {
      result[k] = ai[k];
    } else {
      result[k] = {};
    }
  }

  // 合并 metadata：同时保留 analysis.metadata 内嵌字段和 HTTP 外层字段
  // analysis.metadata 包含：provider, model, generated_at, chunked, total_chunks, token_usage
  // HTTP 外层包含：provider, model, usage, duration_ms, partial, warnings, diagnostics 等
  var metaFromAnalysis = ai.metadata || {};
  var tokenUsageFromMeta = metaFromAnalysis.token_usage || {};
  var usageFromResponse = response.usage || {};
  result._meta = {
    // HTTP 外层字段优先（更接近真实响应），analysis.metadata 作为回退
    provider: response.provider || metaFromAnalysis.provider || "",
    model: response.model || metaFromAnalysis.model || "",
    analysis_depth: response.analysis_depth || "",
    duration_ms: response.duration_ms || 0,
    // usage 合并：response.usage 优先，analysis.metadata.token_usage 作为回退
    usage: {
      prompt_tokens: usageFromResponse.prompt_tokens || tokenUsageFromMeta.prompt_tokens || 0,
      completion_tokens: usageFromResponse.completion_tokens || tokenUsageFromMeta.completion_tokens || 0,
      total_tokens: usageFromResponse.total_tokens || tokenUsageFromMeta.total_tokens || 0
    },
    partial: !!response.partial,
    warnings: response.warnings || [],
    invalid_evidence_count: response.invalid_evidence_count || 0,
    skipped_chunks: response.skipped_chunks || [],
    chunk_results: response.chunk_results || [],
    chunk_summaries: response.chunk_summaries || [],
    total_chunks: response.total_chunks || metaFromAnalysis.total_chunks || 0,
    total_requests: response.total_requests || 0,
    generated_at: metaFromAnalysis.generated_at || "",
    chunked: !!metaFromAnalysis.chunked,
    diagnostics: response.diagnostics || null,
    // 标记是否找到有效 analysis payload
    payload_found: ai._payload_found !== false,
    payload_source: ai._payload_source || ""
  };

  // 强制断言：有效内容不得被空结构覆盖
  // 如果原始 response.ai_analysis.summaries.one_sentence 非空，
  // 则 result.summaries.one_sentence 必须完全相同
  ExplanationRenderer._assertNoOverride(response, ai, result);

  return result;
};

/**
 * 强制断言：有效论文讲解结果在前端标准化过程中不得被丢失。
 * 如果检测到有效输入被覆盖为空，抛出开发错误。
 */
ExplanationRenderer._assertNoOverride = function (response, ai, result) {
  // 检查 summaries.one_sentence
  var rawAi = response.ai_analysis || response.final_analysis || response.analysis || response.result || {};
  if (rawAi.summaries && rawAi.summaries.one_sentence &&
      String(rawAi.summaries.one_sentence).trim() &&
      String(rawAi.summaries.one_sentence).trim() !== ExplanationRenderer._MISSING_TEXT) {
    if (!result.summaries || !result.summaries.one_sentence ||
        String(result.summaries.one_sentence).trim() !== String(rawAi.summaries.one_sentence).trim()) {
      throw new Error("有效论文讲解结果在前端标准化过程中被丢失：summaries.one_sentence");
    }
  }
  // 检查 input_output.inputs
  if (rawAi.input_output && rawAi.input_output.inputs &&
      Array.isArray(rawAi.input_output.inputs) && rawAi.input_output.inputs.length > 0) {
    if (!result.input_output || !result.input_output.inputs ||
        !Array.isArray(result.input_output.inputs) ||
        result.input_output.inputs.length === 0) {
      throw new Error("有效论文讲解结果在前端标准化过程中被丢失：input_output.inputs");
    }
  }
};

/**
 * 统一入口：从原始 HTTP 响应直接渲染。
 * 内部只标准化一次，禁止重复 normalize。
 * @param {object} rawResponse - 后端 /api/v12/analyze 或 /api/v12/analyze-chunked 的原始响应
 * @returns {object|null} 标准化结果（null 表示 payload 未找到）
 */
ExplanationRenderer.renderResponse = function (rawResponse) {
  if (!rawResponse) return null;

  // 只标准化一次
  var normalized = ExplanationRenderer.normalizeBackendResponse(rawResponse);
  if (!normalized) return null;

  // 校验 payload_found
  if (normalized._meta && normalized._meta.payload_found === false) {
    return null;
  }

  // 保存标准化结果
  ExplanationRenderer.currentResult = normalized;
  ExplanationRenderer._renderTabs();
  ExplanationRenderer._renderBlock(ExplanationRenderer._activeTab);
  return normalized;
};

/**
 * 渲染已标准化的结果（禁止再次 normalize）。
 * @param {object} normalized - normalizeBackendResponse 的返回值
 */
ExplanationRenderer.renderNormalized = function (normalized) {
  if (!normalized) return;
  ExplanationRenderer.currentResult = normalized;
  ExplanationRenderer._renderTabs();
  ExplanationRenderer._renderBlock(ExplanationRenderer._activeTab);
};

/**
 * 从后端响应中统一提取 13 块 analysis payload。
 *
 * 检查顺序（优先级从高到低）：
 * 1. 对象自身是否已经是 13 块结果（direct_normalized_object）
 * 2. response.ai_analysis
 * 3. response.final_analysis
 * 4. response.analysis
 * 5. response.result
 *
 * 返回的 dict 包含一个 _payload_found 标记，用于判断是否找到有效 payload。
 * 不会把整个 HTTP 响应对象当作 13 块结果。
 */
ExplanationRenderer.extractAnalysisPayload = function (response) {
  if (!response || typeof response !== "object") {
    return { _payload_found: false, _payload_source: "" };
  }

  // 1. 先检查对象自身是否已经是 13 块结果（防御重复标准化）
  //    如果对象直接包含任一标准顶层字段，则视为已标准化对象
  var directMatchCount = 0;
  for (var di = 0; di < ExplanationRenderer._TOP_LEVEL_KEYS.length; di++) {
    if (Object.prototype.hasOwnProperty.call(response, ExplanationRenderer._TOP_LEVEL_KEYS[di])) {
      directMatchCount++;
    }
  }
  if (directMatchCount >= 3) {
    // 至少 3 个标准顶层字段 → 判定为已标准化对象
    var directPayload = {};
    for (var dk in response) {
      if (Object.prototype.hasOwnProperty.call(response, dk)) {
        directPayload[dk] = response[dk];
      }
    }
    directPayload._payload_found = true;
    directPayload._payload_source = "direct_normalized_object";
    return directPayload;
  }

  // 2-5. 按优先级尝试多种外层字段名
  var candidateKeys = ["ai_analysis", "final_analysis", "analysis", "result"];
  for (var i = 0; i < candidateKeys.length; i++) {
    var key = candidateKeys[i];
    var candidate = response[key];
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      // 必须包含至少一个 13 块字段才能判定为有效 payload
      for (var j = 0; j < ExplanationRenderer._TOP_LEVEL_KEYS.length; j++) {
        if (Object.prototype.hasOwnProperty.call(candidate, ExplanationRenderer._TOP_LEVEL_KEYS[j])) {
          // 复制 payload 并附加元信息（不污染原对象）
          var payload = {};
          for (var k in candidate) {
            if (Object.prototype.hasOwnProperty.call(candidate, k)) {
              payload[k] = candidate[k];
            }
          }
          payload._payload_found = true;
          payload._payload_source = key;
          return payload;
        }
      }
    }
  }

  // 未找到有效 payload
  return { _payload_found: false, _payload_source: "" };
};

ExplanationRenderer.render = function (result) {
  ExplanationRenderer.currentResult = result;
  ExplanationRenderer._renderTabs();
  ExplanationRenderer._renderBlock(ExplanationRenderer._activeTab);
};

ExplanationRenderer._renderTabs = function () {
  var container = ExplanationRenderer._els.resultTabs;
  if (!container) return;

  container.textContent = "";

  for (var i = 0; i < ExplanationRenderer._BLOCK_DEFS.length; i++) {
    var def = ExplanationRenderer._BLOCK_DEFS[i];
    var tab = document.createElement("button");
    tab.className = "result-tab";
    tab.setAttribute("data-block", def.key);
    tab.textContent = def.num + " " + def.title;

    if (def.key === ExplanationRenderer._activeTab) {
      tab.classList.add("active");
    }

    tab.addEventListener("click", function (evt) {
      var blockKey = evt.target.getAttribute("data-block");
      ExplanationRenderer._switchTab(blockKey);
    });

    container.appendChild(tab);
  }
};

ExplanationRenderer._switchTab = function (blockKey) {
  ExplanationRenderer._activeTab = blockKey;

  var tabs = ExplanationRenderer._els.resultTabs.querySelectorAll(".result-tab");
  for (var i = 0; i < tabs.length; i++) {
    var tab = tabs[i];
    if (tab.getAttribute("data-block") === blockKey) {
      tab.classList.add("active");
    } else {
      tab.classList.remove("active");
    }
  }

  ExplanationRenderer._renderBlock(blockKey);
};

ExplanationRenderer._renderBlock = function (blockKey) {
  var container = ExplanationRenderer._els.resultContent;
  if (!container) return;

  container.textContent = "";

  var blockDef = null;
  for (var i = 0; i < ExplanationRenderer._BLOCK_DEFS.length; i++) {
    if (ExplanationRenderer._BLOCK_DEFS[i].key === blockKey) {
      blockDef = ExplanationRenderer._BLOCK_DEFS[i];
      break;
    }
  }

  if (!blockDef) return;

  var block = document.createElement("div");
  block.className = "result-block";

  var h3 = document.createElement("h3");
  h3.textContent = blockDef.num + "  " + blockDef.title;
  block.appendChild(h3);

  var content = document.createElement("div");
  content.className = "result-block-content";

  var blockData = ExplanationRenderer.currentResult && ExplanationRenderer.currentResult[blockKey];

  // 调用专用渲染函数（运行时动态解析，避免文件声明顺序导致 undefined）
  var rendererFn = ExplanationRenderer[blockDef.rendererName];
  if (typeof rendererFn === "function") {
    rendererFn.call(ExplanationRenderer, content, blockData);
  } else {
    // 渲染器未注册 → 显示开发错误，不得伪装成"论文未提供"
    var errDiv = document.createElement("div");
    errDiv.style.color = "var(--accent-red, #d33)";
    errDiv.style.padding = "12px";
    errDiv.style.border = "1px solid var(--accent-red, #d33)";
    errDiv.style.borderRadius = "4px";
    errDiv.textContent = "结果渲染器未注册：" + (blockDef.rendererName || "(空)");
    content.appendChild(errDiv);
    console.error("[ExplanationRenderer] 结果渲染器未注册：", blockDef.rendererName,
                  "模块：", blockDef.key);
  }

  block.appendChild(content);
  container.appendChild(block);
};

// ============================================================
// 各模块专用渲染函数
// ============================================================

ExplanationRenderer._renderSummaries = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  var sections = [
    { label: "一句话总结", value: data.one_sentence },
    { label: "简要总结", value: data.brief },
    { label: "详细总结", value: data.detailed }
  ];

  for (var i = 0; i < sections.length; i++) {
    var s = sections[i];
    var sec = document.createElement("div");
    sec.className = "summary-section";
    sec.style.marginBottom = "16px";

    var labelEl = document.createElement("div");
    labelEl.className = "summary-label";
    labelEl.style.fontWeight = "600";
    labelEl.style.marginBottom = "6px";
    labelEl.textContent = s.label;
    sec.appendChild(labelEl);

    var valEl = document.createElement("div");
    valEl.className = "summary-value";
    valEl.style.whiteSpace = "pre-wrap";
    valEl.style.lineHeight = "1.7";
    valEl.textContent = (s.value && String(s.value).trim()) ? s.value : ExplanationRenderer._MISSING_TEXT;
    sec.appendChild(valEl);

    container.appendChild(sec);
  }
};

ExplanationRenderer._renderResearchContext = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  var fields = [
    { label: "研究背景", value: data.background },
    { label: "研究问题", value: data.problem },
    { label: "研究目的", value: data.objective }
  ];

  for (var i = 0; i < fields.length; i++) {
    ExplanationRenderer._renderTextField(container, fields[i].label, fields[i].value);
  }

  ExplanationRenderer._renderEvidenceIdList(container, "支持证据", data.supporting_evidence_ids);
};

ExplanationRenderer._renderInputOutput = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderDictList(container, "输入", data.inputs, ["name", "type", "description"]);
  ExplanationRenderer._renderDictList(container, "输出", data.outputs, ["name", "type", "description"]);
  ExplanationRenderer._renderTextField(container, "训练阶段", data.training_phase);
  ExplanationRenderer._renderTextField(container, "推理阶段", data.inference_phase);
};

ExplanationRenderer._renderMethodExplanation = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderDictList(container, "方法模块", data.modules,
    ["name", "purpose", "input", "output", "detail"]);

  ExplanationRenderer._renderStringList(container, "因果关系链", data.causal_chain);

  // flow_steps 每项含 step_id/name/detail/evidence_id/evidence_type/requires_review
  if (data.flow_steps && data.flow_steps.length > 0) {
    var listContainer = ExplanationRenderer._createSection(container, "方法流程");
    for (var i = 0; i < data.flow_steps.length; i++) {
      var step = data.flow_steps[i];
      var item = ExplanationRenderer._createFactItem({
        text: (step.name || "") + "：" + (step.detail || ""),
        fact_type: step.evidence_type || "model_explanation",
        requires_review: !!step.requires_review,
        evidence_ids: step.evidence_id ? [step.evidence_id] : []
      });
      listContainer.appendChild(item);
    }
  }
};

ExplanationRenderer._renderTermClassroom = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  var terms = data.terms || [];
  if (terms.length === 0) {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  for (var i = 0; i < terms.length; i++) {
    var t = terms[i];
    var card = document.createElement("div");
    card.className = "term-card";
    card.style.border = "1px solid var(--border-default)";
    card.style.borderRadius = "var(--radius-sm)";
    card.style.padding = "12px 16px";
    card.style.marginBottom = "12px";

    var title = document.createElement("div");
    title.style.fontWeight = "600";
    title.style.color = "var(--accent-cyan)";
    title.style.marginBottom = "6px";
    title.textContent = (t.english_term || "") + (t.chinese_name ? "（" + t.chinese_name + "）" : "");
    card.appendChild(title);

    var fields = [
      { label: "通俗解释", value: t.plain_explanation },
      { label: "正式定义", value: t.formal_definition },
      { label: "在论文中的作用", value: t.role_in_paper }
    ];
    for (var fi = 0; fi < fields.length; fi++) {
      if (fields[fi].value) {
        var line = document.createElement("div");
        line.style.fontSize = "0.88rem";
        line.style.marginBottom = "4px";
        line.style.lineHeight = "1.6";
        var labelSpan = document.createElement("span");
        labelSpan.style.color = "var(--text-secondary)";
        labelSpan.textContent = fields[fi].label + "：";
        line.appendChild(labelSpan);
        line.appendChild(document.createTextNode(fields[fi].value));
        card.appendChild(line);
      }
    }

    if (t.prerequisites && t.prerequisites.length > 0) {
      var prereq = document.createElement("div");
      prereq.style.fontSize = "0.82rem";
      prereq.style.color = "var(--text-secondary)";
      prereq.textContent = "前置知识：" + t.prerequisites.join("、");
      card.appendChild(prereq);
    }

    if (t.similar_concepts && t.similar_concepts.length > 0) {
      var sim = document.createElement("div");
      sim.style.fontSize = "0.82rem";
      sim.style.color = "var(--text-secondary)";
      sim.textContent = "相似概念：" + t.similar_concepts.join("、");
      card.appendChild(sim);
    }

    if (t.evidence_id) {
      var ev = ExplanationRenderer._createFactItem({
        text: "证据引用：" + t.evidence_id,
        fact_type: t.evidence_type || "model_explanation",
        requires_review: !!t.requires_review,
        evidence_ids: [t.evidence_id]
      });
      card.appendChild(ev);
    }

    container.appendChild(card);
  }
};

ExplanationRenderer._renderExperimentalSetup = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderDictList(container, "参数", data.parameters,
    ["name", "value", "note"]);
  ExplanationRenderer._renderDictList(container, "数据集", data.datasets,
    ["name", "description", "scale"]);
  ExplanationRenderer._renderDictList(container, "评估指标", data.metrics,
    ["name", "description"]);
};

ExplanationRenderer._renderExperiments = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderDictList(container, "基线方法", data.baselines,
    ["name", "description"]);
  ExplanationRenderer._renderDictList(container, "消融实验", data.ablation_studies,
    ["name", "finding"]);
  ExplanationRenderer._renderDictList(container, "主要结果", data.main_results,
    ["metric", "value", "comparison"]);

  // supports_conclusion + support_reasoning
  var sec = ExplanationRenderer._createSection(container, "结论支持");
  var supports = data.supports_conclusion;
  var supportsEl = document.createElement("div");
  supportsEl.style.marginBottom = "8px";
  supportsEl.textContent = "是否支持论文结论：" + (supports ? "是" : "否");
  sec.appendChild(supportsEl);

  var reasoningEl = document.createElement("div");
  reasoningEl.style.fontSize = "0.9rem";
  reasoningEl.style.lineHeight = "1.7";
  reasoningEl.style.whiteSpace = "pre-wrap";
  reasoningEl.textContent = data.support_reasoning || ExplanationRenderer._MISSING_TEXT;
  sec.appendChild(reasoningEl);
};

ExplanationRenderer._renderContributions = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderDictList(container, "作者声明的贡献", data.author_declared,
    ["claim"]);
  ExplanationRenderer._renderDictList(container, "模型推断的贡献", data.model_inferred,
    ["claim", "reasoning"]);
};

ExplanationRenderer._renderLimitations = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderDictList(container, "作者承认的局限", data.author_acknowledged,
    ["claim"]);
  ExplanationRenderer._renderDictList(container, "模型推断的局限", data.model_inferred,
    ["claim", "reasoning"]);
};

ExplanationRenderer._renderReproduction = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderStringList(container, "复现条件", data.conditions);
  ExplanationRenderer._renderStringList(container, "复现困难", data.difficulties);

  // minimal_roadmap 每项含 phase/duration/tasks[]
  if (data.minimal_roadmap && data.minimal_roadmap.length > 0) {
    var sec = ExplanationRenderer._createSection(container, "最小复现路线图");
    for (var i = 0; i < data.minimal_roadmap.length; i++) {
      var r = data.minimal_roadmap[i];
      var item = document.createElement("div");
      item.className = "roadmap-item";
      item.style.marginBottom = "8px";
      item.style.padding = "8px 12px";
      item.style.background = "var(--bg-secondary, rgba(255,255,255,0.02))";
      item.style.borderRadius = "var(--radius-sm)";

      var head = document.createElement("div");
      head.style.fontWeight = "600";
      head.style.marginBottom = "4px";
      head.textContent = (r.phase || ("阶段 " + (i + 1))) + (r.duration ? "（" + r.duration + "）" : "");
      item.appendChild(head);

      if (r.tasks && r.tasks.length > 0) {
        var ul = document.createElement("ul");
        ul.style.margin = "0";
        ul.style.paddingLeft = "20px";
        for (var j = 0; j < r.tasks.length; j++) {
          var li = document.createElement("li");
          li.textContent = r.tasks[j];
          ul.appendChild(li);
        }
        item.appendChild(ul);
      }

      sec.appendChild(item);
    }
  }
};

ExplanationRenderer._renderLearningGuide = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  ExplanationRenderer._renderStringList(container, "前置知识", data.prerequisites);
  ExplanationRenderer._renderStringList(container, "后续步骤", data.next_steps);
};

ExplanationRenderer._renderEvidenceMap = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  var intro = document.createElement("p");
  intro.style.marginBottom = "16px";
  intro.style.color = "var(--text-secondary)";
  intro.textContent = "证据地图展示关键结论及其证据引用与原文位置。";
  container.appendChild(intro);

  var kcs = data.key_conclusions || [];
  if (kcs.length === 0) {
    var empty = document.createElement("div");
    empty.textContent = ExplanationRenderer._MISSING_TEXT;
    container.appendChild(empty);
    return;
  }

  for (var i = 0; i < kcs.length; i++) {
    var kc = kcs[i];
    var item = document.createElement("div");
    item.className = "evidence-map-item";
    item.style.padding = "12px 16px";
    item.style.marginBottom = "8px";
    item.style.border = "1px solid var(--border-default)";
    item.style.borderRadius = "var(--radius-sm)";

    var conclusion = document.createElement("div");
    conclusion.style.fontWeight = "600";
    conclusion.style.marginBottom = "6px";
    conclusion.textContent = kc.conclusion || ExplanationRenderer._MISSING_TEXT;
    item.appendChild(conclusion);

    if (kc.evidence_ids && kc.evidence_ids.length > 0) {
      var evList = document.createElement("div");
      evList.style.fontSize = "0.85rem";
      evList.style.marginBottom = "4px";
      var evLabel = document.createElement("span");
      evLabel.style.color = "var(--text-secondary)";
      evLabel.textContent = "证据引用：";
      evList.appendChild(evLabel);

      for (var j = 0; j < kc.evidence_ids.length; j++) {
        if (j > 0) evList.appendChild(document.createTextNode("、"));
        var evSpan = document.createElement("span");
        evSpan.className = "evidence-ref";
        evSpan.textContent = kc.evidence_ids[j];
        evSpan.setAttribute("data-evidence-id", kc.evidence_ids[j]);
        evSpan.style.color = "var(--accent-cyan)";
        evSpan.style.cursor = "pointer";
        evSpan.style.margin = "0 2px";

        (function (eid) {
          evSpan.addEventListener("click", function () {
            ExplanationRenderer._showEvidencePopup(eid);
          });
        })(kc.evidence_ids[j]);

        evList.appendChild(evSpan);
      }
      item.appendChild(evList);
    }

    if (kc.page_nums && kc.page_nums.length > 0) {
      var pageList = document.createElement("div");
      pageList.style.fontSize = "0.82rem";
      pageList.style.color = "var(--text-secondary)";
      pageList.textContent = "原文页码：" + kc.page_nums.join(", ");
      item.appendChild(pageList);
    }

    container.appendChild(item);
  }
};

ExplanationRenderer._renderMetadata = function (container, data) {
  if (!data || typeof data !== "object") {
    container.textContent = ExplanationRenderer._MISSING_TEXT;
    return;
  }

  // 优先使用 _meta（由 normalizeBackendResponse 合并）
  var meta = ExplanationRenderer.currentResult._meta || {};
  var usage = meta.usage || data.token_usage || {};

  var table = document.createElement("table");
  table.className = "metadata-table";
  table.style.width = "100%";
  table.style.borderCollapse = "collapse";
  table.style.fontSize = "0.9rem";

  var rows = [
    { label: "Provider", value: meta.provider || data.provider || "—" },
    { label: "模型", value: meta.model || data.model || "—" },
    { label: "讲解深度", value: meta.analysis_depth || "—" },
    { label: "生成时间", value: meta.generated_at || data.generated_at || "—" },
    { label: "是否分块", value: (meta.chunked || data.chunked) ? "是" : "否" },
    { label: "总分块数", value: meta.total_chunks || data.total_chunks || 0 },
    { label: "总请求数", value: meta.total_requests || 0 },
    { label: "耗时（ms）", value: meta.duration_ms || 0 },
    { label: "Prompt Tokens", value: usage.prompt_tokens || 0 },
    { label: "Completion Tokens", value: usage.completion_tokens || 0 },
    { label: "Total Tokens", value: usage.total_tokens || 0 },
    { label: "无效证据引用数", value: meta.invalid_evidence_count || 0 },
    { label: "是否部分结果", value: meta.partial ? "是" : "否" }
  ];

  for (var i = 0; i < rows.length; i++) {
    var tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid var(--border-default)";

    var td1 = document.createElement("td");
    td1.style.padding = "6px 12px";
    td1.style.color = "var(--text-secondary)";
    td1.style.width = "40%";
    td1.textContent = rows[i].label;
    tr.appendChild(td1);

    var td2 = document.createElement("td");
    td2.style.padding = "6px 12px";
    td2.textContent = String(rows[i].value);
    tr.appendChild(td2);

    table.appendChild(tr);
  }
  container.appendChild(table);

  // 警告
  if (meta.warnings && meta.warnings.length > 0) {
    var warnSec = ExplanationRenderer._createSection(container, "警告");
    var ul = document.createElement("ul");
    for (var w = 0; w < meta.warnings.length; w++) {
      var li = document.createElement("li");
      li.textContent = meta.warnings[w];
      ul.appendChild(li);
    }
    warnSec.appendChild(ul);
  }

  // 跳过的分块
  if (meta.skipped_chunks && meta.skipped_chunks.length > 0) {
    var skipSec = ExplanationRenderer._createSection(container, "跳过的分块");
    var skipP = document.createElement("p");
    skipP.style.color = "var(--accent-red, #d33)";
    skipP.textContent = meta.skipped_chunks.join(", ");
    skipSec.appendChild(skipP);
  }

  // 诊断元信息（仅用于排查"结果全部缺失"类问题，不含 Key/全文/路径）
  var diag = meta.diagnostics;
  if (diag && typeof diag === "object") {
    var diagSec = ExplanationRenderer._createSection(container, "诊断元信息（脱敏）");
    var diagRows = [
      { label: "输入总字符数", value: diag.input_total_chars },
      { label: "输入段落数", value: diag.input_paragraph_count },
      { label: "输入证据数", value: diag.input_evidence_count },
      { label: "输入章节数", value: diag.input_section_count },
      { label: "输入首段预览（前80字）", value: diag.input_first_paragraph_preview || "—" },
      { label: "AI 原始响应字符数", value: diag.raw_response_chars },
      { label: "AI 原始响应顶层字段", value: (diag.raw_top_level_keys || []).join(", ") || "—" },
      { label: "标准化后缺失的顶层字段", value: (diag.missing_top_level_keys || []).join(", ") || "无" },
      { label: "标准化后是否 partial", value: diag.normalized_partial ? "是" : "否" },
      { label: "标准化警告数", value: diag.normalization_warnings_count },
      { label: "标准化警告预览", value: (diag.normalization_warnings_preview || []).join(" | ") || "—" }
    ];
    var diagTable = document.createElement("table");
    diagTable.style.width = "100%";
    diagTable.style.borderCollapse = "collapse";
    diagTable.style.fontSize = "0.85rem";
    diagTable.style.marginTop = "6px";
    for (var di = 0; di < diagRows.length; di++) {
      var dtr = document.createElement("tr");
      dtr.style.borderBottom = "1px solid var(--border-default)";
      var dtd1 = document.createElement("td");
      dtd1.style.padding = "4px 10px";
      dtd1.style.color = "var(--text-secondary)";
      dtd1.style.width = "45%";
      dtd1.textContent = diagRows[di].label;
      dtr.appendChild(dtd1);
      var dtd2 = document.createElement("td");
      dtd2.style.padding = "4px 10px";
      dtd2.style.wordBreak = "break-all";
      dtd2.textContent = String(diagRows[di].value);
      dtr.appendChild(dtd2);
      diagTable.appendChild(dtr);
    }
    diagSec.appendChild(diagTable);
  }

  // 费用说明
  var feeNote = document.createElement("p");
  feeNote.style.marginTop = "12px";
  feeNote.style.fontSize = "0.82rem";
  feeNote.style.color = "var(--text-secondary)";
  feeNote.textContent = "费用说明：请以服务商账单为准。";
  container.appendChild(feeNote);
};

// ============================================================
// 通用辅助渲染函数
// ============================================================

ExplanationRenderer._createSection = function (container, title) {
  var sec = document.createElement("div");
  sec.className = "result-subsection";
  sec.style.marginBottom = "16px";

  var h4 = document.createElement("h4");
  h4.style.marginBottom = "8px";
  h4.style.fontSize = "0.95rem";
  h4.textContent = title;
  sec.appendChild(h4);

  container.appendChild(sec);
  return sec;
};

ExplanationRenderer._renderTextField = function (container, label, value) {
  var sec = document.createElement("div");
  sec.style.marginBottom = "12px";

  var labelEl = document.createElement("div");
  labelEl.style.fontWeight = "600";
  labelEl.style.marginBottom = "4px";
  labelEl.textContent = label;
  sec.appendChild(labelEl);

  var valEl = document.createElement("div");
  valEl.style.whiteSpace = "pre-wrap";
  valEl.style.lineHeight = "1.7";
  valEl.textContent = (value && String(value).trim()) ? value : ExplanationRenderer._MISSING_TEXT;
  sec.appendChild(valEl);

  container.appendChild(sec);
};

ExplanationRenderer._renderStringList = function (container, label, items) {
  var sec = ExplanationRenderer._createSection(container, label);

  if (!items || items.length === 0) {
    var empty = document.createElement("div");
    empty.style.color = "var(--text-muted)";
    empty.textContent = ExplanationRenderer._MISSING_TEXT;
    sec.appendChild(empty);
    return;
  }

  var ul = document.createElement("ul");
  ul.style.margin = "0";
  ul.style.paddingLeft = "20px";
  for (var i = 0; i < items.length; i++) {
    var li = document.createElement("li");
    li.style.marginBottom = "4px";
    li.style.lineHeight = "1.6";
    li.textContent = String(items[i]);
    ul.appendChild(li);
  }
  sec.appendChild(ul);
};

ExplanationRenderer._renderEvidenceIdList = function (container, label, ids) {
  var sec = ExplanationRenderer._createSection(container, label);

  if (!ids || ids.length === 0) {
    var empty = document.createElement("div");
    empty.style.color = "var(--text-muted)";
    empty.textContent = ExplanationRenderer._MISSING_TEXT;
    sec.appendChild(empty);
    return;
  }

  for (var i = 0; i < ids.length; i++) {
    var span = document.createElement("span");
    span.className = "evidence-ref";
    span.textContent = ids[i];
    span.setAttribute("data-evidence-id", ids[i]);
    span.style.color = "var(--accent-cyan)";
    span.style.cursor = "pointer";
    span.style.margin = "0 4px 4px 0";
    span.style.display = "inline-block";
    span.style.padding = "2px 8px";
    span.style.background = "var(--bg-hover, rgba(255,255,255,0.04))";
    span.style.borderRadius = "var(--radius-sm)";

    (function (eid) {
      span.addEventListener("click", function () {
        ExplanationRenderer._showEvidencePopup(eid);
      });
    })(ids[i]);

    sec.appendChild(span);
  }
};

ExplanationRenderer._renderDictList = function (container, label, items, fields) {
  var sec = ExplanationRenderer._createSection(container, label);

  if (!items || items.length === 0) {
    var empty = document.createElement("div");
    empty.style.color = "var(--text-muted)";
    empty.textContent = ExplanationRenderer._MISSING_TEXT;
    sec.appendChild(empty);
    return;
  }

  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (!item || typeof item !== "object") continue;

    var factType = item.evidence_type || "model_explanation";
    var requiresReview = !!item.requires_review;

    // 构造文本：将 fields 拼成一行
    var textParts = [];
    for (var j = 0; j < fields.length; j++) {
      var f = fields[j];
      var v = item[f];
      if (v && String(v).trim()) {
        textParts.push(f + ": " + v);
      }
    }
    var text = textParts.length > 0 ? textParts.join("；") : ExplanationRenderer._MISSING_TEXT;

    var evIds = item.evidence_id ? [item.evidence_id] : (item.evidence_ids || []);

    var factItem = ExplanationRenderer._createFactItem({
      text: text,
      fact_type: factType,
      requires_review: requiresReview,
      evidence_ids: evIds
    });
    sec.appendChild(factItem);
  }
};

ExplanationRenderer._createFactItem = function (fact) {
  var factItem = document.createElement("div");

  var factClass = "fact-item";
  var factType = fact.fact_type || "model_explanation";
  factClass += " " + factType;
  if (fact.requires_review) {
    factClass += " requires_review";
  }
  factItem.className = factClass;
  factItem.style.padding = "8px 12px";
  factItem.style.marginBottom = "8px";
  factItem.style.borderRadius = "var(--radius-sm)";
  factItem.style.borderLeft = "3px solid var(--accent-cyan)";

  var tagRow = document.createElement("div");
  tagRow.className = "tag-row";
  tagRow.style.marginBottom = "4px";

  var typeTag = document.createElement("span");
  var typeTagClass = "fact-type-tag " + factType;
  if (fact.requires_review) {
    typeTagClass = "fact-type-tag requires_review";
  }
  typeTag.className = typeTagClass;
  typeTag.style.fontSize = "0.78rem";
  typeTag.style.padding = "2px 8px";
  typeTag.style.borderRadius = "var(--radius-sm)";
  typeTag.style.marginRight = "6px";
  typeTag.textContent = ExplanationRenderer._getFactTypeLabel(factType, fact.requires_review);
  tagRow.appendChild(typeTag);

  factItem.appendChild(tagRow);

  var textDiv = document.createElement("div");
  textDiv.style.fontSize = "0.9rem";
  textDiv.style.lineHeight = "1.7";
  textDiv.style.whiteSpace = "pre-wrap";

  if (fact.evidence_ids && fact.evidence_ids.length > 0) {
    // 渲染文本 + 证据引用徽章
    textDiv.appendChild(document.createTextNode(fact.text || ""));

    var evContainer = document.createElement("span");
    for (var i = 0; i < fact.evidence_ids.length; i++) {
      var evSpan = document.createElement("span");
      evSpan.className = "evidence-ref";
      evSpan.textContent = "[" + fact.evidence_ids[i] + "]";
      evSpan.setAttribute("data-evidence-id", fact.evidence_ids[i]);
      evSpan.style.color = "var(--accent-cyan)";
      evSpan.style.cursor = "pointer";
      evSpan.style.marginLeft = "4px";

      (function (eid) {
        evSpan.addEventListener("click", function () {
          ExplanationRenderer._showEvidencePopup(eid);
        });
      })(fact.evidence_ids[i]);

      evContainer.appendChild(evSpan);
    }
    textDiv.appendChild(evContainer);
  } else {
    textDiv.textContent = fact.text || "";
  }

  factItem.appendChild(textDiv);
  return factItem;
};

ExplanationRenderer._getFactTypeLabel = function (factType, requiresReview) {
  if (requiresReview) return "需人工核验";
  switch (factType) {
    case "direct_extract": return "原文直接证据";
    case "model_explanation": return "模型解释";
    case "model_inference": return "模型推断";
    case "general_suggestion": return "通用建议";
    case "needs_verification": return "需核验";
    default: return "模型解释";
  }
};

ExplanationRenderer._showEvidencePopup = function (evidenceId) {
  if (!evidenceId) return;

  var evidence = null;
  if (typeof DocumentImporter !== "undefined" && DocumentImporter.getEvidenceById) {
    evidence = DocumentImporter.getEvidenceById(evidenceId);
  }

  ExplanationRenderer._showModal("证据详情", function (body) {
    if (!evidence || !evidence.valid) {
      var invalidDiv = document.createElement("div");
      invalidDiv.className = "evidence-popup-invalid";
      invalidDiv.style.color = "var(--accent-red, #d33)";
      invalidDiv.textContent = "该证据未在原文索引中找到（" + evidenceId + "）";
      body.appendChild(invalidDiv);
      return;
    }

    var popup = document.createElement("div");
    popup.className = "evidence-popup";

    var meta = document.createElement("div");
    meta.className = "evidence-popup-meta";
    meta.style.marginBottom = "8px";
    meta.style.fontSize = "0.85rem";
    meta.style.color = "var(--text-secondary)";

    var metaParts = [];
    if (evidence.evidence_id) metaParts.push("ID: " + evidence.evidence_id);
    if (evidence.page_num) metaParts.push("第 " + evidence.page_num + " 页");
    if (evidence.paragraph_id) metaParts.push(evidence.paragraph_id);
    if (evidence.section_id) metaParts.push(evidence.section_id);
    meta.textContent = metaParts.join(" · ");
    popup.appendChild(meta);

    var textDiv = document.createElement("div");
    textDiv.className = "evidence-popup-text";
    textDiv.style.whiteSpace = "pre-wrap";
    textDiv.style.lineHeight = "1.7";
    textDiv.style.padding = "8px 12px";
    textDiv.style.background = "var(--bg-hover, rgba(255,255,255,0.04))";
    textDiv.style.borderRadius = "var(--radius-sm)";
    textDiv.textContent = evidence.text || ExplanationRenderer._MISSING_TEXT;
    popup.appendChild(textDiv);

    body.appendChild(popup);
  });
};

ExplanationRenderer._showModal = function (title, renderBody) {
  var overlay = document.getElementById("modalOverlay");
  var container = document.getElementById("modalContainer");
  if (!overlay || !container) return;

  container.textContent = "";

  var header = document.createElement("div");
  header.className = "modal-header";

  var titleEl = document.createElement("div");
  titleEl.className = "modal-title";
  titleEl.textContent = title;
  header.appendChild(titleEl);

  var closeBtn = document.createElement("button");
  closeBtn.className = "modal-close";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", ExplanationRenderer._closeModal);
  header.appendChild(closeBtn);

  container.appendChild(header);

  var body = document.createElement("div");
  body.className = "modal-body";
  if (renderBody) renderBody(body);
  container.appendChild(body);

  overlay.style.display = "flex";

  var backdrop = overlay.querySelector(".modal-backdrop");
  if (backdrop) {
    backdrop.addEventListener("click", ExplanationRenderer._closeModal);
  }
};

ExplanationRenderer._closeModal = function () {
  var overlay = document.getElementById("modalOverlay");
  if (overlay) {
    overlay.style.display = "none";
  }
};
