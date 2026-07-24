/**
 * ResearchFlow Markdown/JSON 报告导出器（v1.2 扩展版）
 *
 * 支持 v1.1 本地规则解析结果导出和 v1.2 AI 讲解结果导出。
 * 所有导出内容均不包含 API Key、本地绝对路径、系统 Prompt 等敏感信息。
 *
 * 全局对象：Exporter
 * 依赖：无外部依赖
 * 编码：UTF-8
 */

var Exporter = Exporter || {};

// =========================================================================
// 辅助：转义 Markdown 特殊字符（用于用户内容，不影响报告结构）
// =========================================================================

/**
 * 转义字符串中的 Markdown 特殊字符，使其在 Markdown 中显示为字面量。
 * @param {string} text
 * @returns {string}
 */
function _escapeMd(text) {
  if (!text) return "";
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/#/g, "\\#")
    .replace(/\+/g, "\\+")
    .replace(/-/g, "\\-")
    .replace(/\./g, "\\.")
    .replace(/!/g, "\\!")
    .replace(/\|/g, "\\|")
    .replace(/>/g, "\\>")
    .replace(/`/g, "\\`");
}

// =========================================================================
// v1.2 辅助函数
// =========================================================================

function _v12FactTypeLabel(factType, requiresReview) {
  if (requiresReview) return "需人工核验";
  switch (factType) {
    case "direct_extract": return "原文直接证据";
    case "model_explanation": return "模型解释";
    case "model_inference": return "模型推断";
    default: return "模型解释";
  }
}

function _v12EscapeText(text) {
  if (!text) return "";
  return _escapeMd(text);
}

// =========================================================================
// 辅助：格式化置信度和证据类型标签
// =========================================================================

function _fmtConfidence(c) {
  return c || "信息不足";
}

function _fmtEvidenceType(t) {
  return t || "需人工核验";
}

// =========================================================================
// 辅助：生成证据块
// =========================================================================

function _mdEvidence(item) {
  if (!item) return "";
  var lines = [];
  lines.push("> " + _escapeMd(item.evidence || item.text || ""));
  if (item.section) {
    lines.push("> — 章节：" + _escapeMd(item.section));
  }
  if (item.sentenceIndex != null && item.sentenceIndex >= 0) {
    lines.push("> — 句子位置：第 " + (item.sentenceIndex + 1) + " 句");
  }
  return lines.join("\n");
}

// =========================================================================
// 辅助：生成带标签的条目
// =========================================================================

function _mdItemWithEvidence(item) {
  if (!item) return "";
  var lines = [];
  lines.push("- " + _escapeMd(item.text || ""));
  lines.push("  - 信息类型：" + _fmtEvidenceType(item.evidenceType));
  lines.push("  - 置信度：" + _fmtConfidence(item.confidence));
  if (item.evidence) {
    lines.push("  - 原文证据：");
    lines.push("    > " + _escapeMd(item.evidence));
  }
  if (item.section) {
    lines.push("  - 章节：" + _escapeMd(item.section));
  }
  if (item.sentenceIndex != null && item.sentenceIndex >= 0) {
    lines.push("  - 句子位置：第 " + (item.sentenceIndex + 1) + " 句");
  }
  return lines.join("\n");
}

// =========================================================================
// 1. Exporter.generateMarkdownReport
// =========================================================================

/**
 * 将分析结果生成 Markdown 格式报告。
 * @param {object} result - analyzeDocument() 返回的结构化结果
 * @returns {string} Markdown 文本
 */
Exporter.generateMarkdownReport = function (result) {
  if (!result || result.error) {
    return "# ResearchFlow 本地规则解析报告\n\n> 分析失败：" + _escapeMd((result && result.error) || "未知错误") + "\n";
  }

  var md = [];
  var title = (result.meta && result.meta.title) || "未命名文档";

  // ---- 报告标题 ----
  md.push("# ResearchFlow 本地规则解析报告：" + _escapeMd(title));
  md.push("");

  // ---- 报告头部说明 ----
  md.push("> **分析模式：** 浏览器本地规则解析");
  md.push("> **无模型 API**：本次分析完全在当前浏览器本地完成，未调用任何大模型 API");
  md.push("> **生成结果需要人工核验**：规则解析不等同于语义理解，可能存在遗漏或误判");
  md.push("");

  // ---- 01 文档概览 ----
  md.push("## 01 文档概览");
  md.push("");
  if (result.meta) {
    md.push("| 指标 | 值 |");
    md.push("|------|-----|");
    md.push("| 标题 | " + _escapeMd(result.meta.title || "—") + " |");
    md.push("| 检测语言 | " + _escapeMd((result.documentOverview && result.documentOverview.languageInfo) || result.meta.detectedLanguage || "—") + " |");
    md.push("| 字符数 | " + result.meta.characterCount + " |");
    md.push("| 段落数 | " + result.meta.paragraphCount + " |");
    md.push("| 句子数 | " + result.meta.sentenceCount + " |");
    md.push("| 章节数 | " + result.meta.sectionCount + " |");
    md.push("");
  }

  if (result.documentOverview && result.documentOverview.sections) {
    md.push("### 章节结构");
    md.push("");
    md.push("| 章节 | 段落范围 |");
    md.push("|------|----------|");
    var secs = result.documentOverview.sections;
    for (var i = 0; i < secs.length; i++) {
      md.push("| " + _escapeMd(secs[i].title) + " | 第 " + secs[i].startParagraphIndex + " ~ " + secs[i].endParagraphIndex + " 段 |");
    }
    md.push("");
  }

  if (result.documentOverview && result.documentOverview.completenessNotes && result.documentOverview.completenessNotes.length > 0) {
    md.push("### 完整性说明");
    md.push("");
    for (var n = 0; n < result.documentOverview.completenessNotes.length; n++) {
      md.push("- " + _escapeMd(result.documentOverview.completenessNotes[n]));
    }
    md.push("");
  }

  // ---- 02 抽取式摘要 ----
  md.push("## 02 抽取式摘要");
  md.push("");
  if (result.extractiveSummary && result.extractiveSummary.length > 0) {
    for (var s = 0; s < result.extractiveSummary.length; s++) {
      var item = result.extractiveSummary[s];
      md.push(_mdItemWithEvidence(item));
    }
  } else {
    md.push("*未提取到摘要句子*");
  }
  md.push("");

  // ---- 03 研究目标 ----
  md.push("## 03 研究目标");
  md.push("");
  if (result.researchGoals && result.researchGoals.length > 0) {
    for (var g = 0; g < result.researchGoals.length; g++) {
      md.push(_mdItemWithEvidence(result.researchGoals[g]));
    }
  } else {
    md.push("*未识别到明确的研究目标陈述*");
  }
  md.push("");

  // ---- 04 任务候选 ----
  md.push("## 04 任务候选");
  md.push("");
  if (result.taskCandidates) {
    md.push("### 输入");
    md.push("");
    if (result.taskCandidates.inputs && result.taskCandidates.inputs.length > 0) {
      for (var ti = 0; ti < result.taskCandidates.inputs.length; ti++) {
        md.push(_mdItemWithEvidence(result.taskCandidates.inputs[ti]));
      }
    } else {
      md.push("*未识别到输入相关描述*");
    }
    md.push("");

    md.push("### 输出");
    md.push("");
    if (result.taskCandidates.outputs && result.taskCandidates.outputs.length > 0) {
      for (var to = 0; to < result.taskCandidates.outputs.length; to++) {
        md.push(_mdItemWithEvidence(result.taskCandidates.outputs[to]));
      }
    } else {
      md.push("*未识别到输出相关描述*");
    }
    md.push("");

    md.push("### 任务定义");
    md.push("");
    if (result.taskCandidates.taskDefinitions && result.taskCandidates.taskDefinitions.length > 0) {
      for (var td = 0; td < result.taskCandidates.taskDefinitions.length; td++) {
        md.push(_mdItemWithEvidence(result.taskCandidates.taskDefinitions[td]));
      }
    } else {
      md.push("*未推断出任务定义*");
    }
    md.push("");
  }

  // ---- 05 方法分析 ----
  md.push("## 05 方法分析");
  md.push("");
  if (result.methodAnalysis) {
    md.push("### 方法模块");
    md.push("");
    if (result.methodAnalysis.modules && result.methodAnalysis.modules.length > 0) {
      for (var m = 0; m < result.methodAnalysis.modules.length; m++) {
        md.push(_mdItemWithEvidence(result.methodAnalysis.modules[m]));
      }
    } else {
      md.push("*未识别到方法模块*");
    }
    md.push("");

    md.push("### 顺序候选");
    md.push("");
    if (result.methodAnalysis.sequenceCandidates && result.methodAnalysis.sequenceCandidates.length > 0) {
      for (var sc = 0; sc < result.methodAnalysis.sequenceCandidates.length; sc++) {
        md.push(_mdItemWithEvidence(result.methodAnalysis.sequenceCandidates[sc]));
      }
    } else {
      md.push("*未识别到顺序连接词*");
    }
    md.push("");

    md.push("### 方法流程");
    md.push("");
    if (result.methodAnalysis.flowSteps && result.methodAnalysis.flowSteps.length > 0) {
      var flowParts = [];
      for (var fs = 0; fs < result.methodAnalysis.flowSteps.length; fs++) {
        var step = result.methodAnalysis.flowSteps[fs];
        flowParts.push("**" + _escapeMd(step.name) + "**");
      }
      md.push(flowParts.join(" → "));
      md.push("");
      for (var fsi = 0; fsi < result.methodAnalysis.flowSteps.length; fsi++) {
        var stp = result.methodAnalysis.flowSteps[fsi];
        md.push((fsi + 1) + ". **" + _escapeMd(stp.name) + "** — 置信度：" + _fmtConfidence(stp.confidence) + "，证据类型：" + _fmtEvidenceType(stp.evidenceType));
        if (stp.detail) {
          md.push("   > " + _escapeMd(stp.detail));
        }
      }
    } else {
      md.push("*未从输入材料中识别到可靠的方法顺序*");
    }
    md.push("");
  }

  // ---- 06 参数配置 ----
  md.push("## 06 参数配置");
  md.push("");
  if (result.parameters && result.parameters.length > 0) {
    md.push("| 参数名称 | 值 | 单位 | 置信度 | 证据类型 |");
    md.push("|----------|-----|------|--------|----------|");
    for (var p = 0; p < result.parameters.length; p++) {
      var param = result.parameters[p];
      md.push("| " + _escapeMd(param.name) + " | " + _escapeMd(param.value || "—") + " | " + _escapeMd(param.unit || "—") + " | " + _fmtConfidence(param.confidence) + " | " + _fmtEvidenceType(param.evidenceType) + " |");
    }
    md.push("");
    md.push("#### 证据详情");
    md.push("");
    for (var pe = 0; pe < result.parameters.length; pe++) {
      var prm = result.parameters[pe];
      md.push("**" + _escapeMd(prm.name) + "**");
      md.push(_mdEvidence(prm));
      md.push("");
    }
  } else {
    md.push("*未识别到明确的超参数配置*");
  }
  md.push("");

  // ---- 07 评价分析 ----
  md.push("## 07 评价分析");
  md.push("");
  if (result.evaluation) {
    md.push("### 评估指标");
    md.push("");
    if (result.evaluation.metrics && result.evaluation.metrics.length > 0) {
      md.push("| 指标名称 | 置信度 | 证据类型 |");
      md.push("|----------|--------|----------|");
      for (var mi = 0; mi < result.evaluation.metrics.length; mi++) {
        var met = result.evaluation.metrics[mi];
        md.push("| " + _escapeMd(met.name) + " | " + _fmtConfidence(met.confidence) + " | " + _fmtEvidenceType(met.evidenceType) + " |");
      }
      md.push("");
    } else {
      md.push("*未识别到评估指标*");
      md.push("");
    }

    md.push("### 数值结果");
    md.push("");
    if (result.evaluation.numericResults && result.evaluation.numericResults.length > 0) {
      md.push("| 指标 | 值 | 单位 | 置信度 | 证据类型 |");
      md.push("|------|-----|------|--------|----------|");
      for (var nr = 0; nr < result.evaluation.numericResults.length; nr++) {
        var numr = result.evaluation.numericResults[nr];
        md.push("| " + _escapeMd(numr.metric) + " | " + _escapeMd(numr.value) + " | " + _escapeMd(numr.unit || "—") + " | " + _fmtConfidence(numr.confidence) + " | " + _fmtEvidenceType(numr.evidenceType) + " |");
      }
      md.push("");
    } else {
      md.push("*未提取到数值结果*");
      md.push("");
    }

    md.push("### 结果比较语句");
    md.push("");
    if (result.evaluation.resultSentences && result.evaluation.resultSentences.length > 0) {
      for (var rs = 0; rs < result.evaluation.resultSentences.length; rs++) {
        md.push(_mdItemWithEvidence(result.evaluation.resultSentences[rs]));
      }
    } else {
      md.push("*未识别到结果比较语句*");
    }
    md.push("");
  }

  // ---- 08 术语与概念 ----
  md.push("## 08 术语与概念");
  md.push("");
  if (result.concepts) {
    md.push("### 关键词（前 20）");
    md.push("");
    if (result.concepts.keywords && result.concepts.keywords.length > 0) {
      var kwList = result.concepts.keywords.slice(0, 20);
      md.push("| 关键词 | 频次 |");
      md.push("|--------|------|");
      for (var kw = 0; kw < kwList.length; kw++) {
        md.push("| " + _escapeMd(kwList[kw].term) + " | " + kwList[kw].count + " |");
      }
      md.push("");
    } else {
      md.push("*未提取到关键词*");
      md.push("");
    }

    md.push("### 匹配的技术术语");
    md.push("");
    if (result.concepts.technicalTerms && result.concepts.technicalTerms.length > 0) {
      for (var tt = 0; tt < result.concepts.technicalTerms.length; tt++) {
        var term = result.concepts.technicalTerms[tt];
        md.push("#### " + _escapeMd(term.term));
        md.push("- **定义：** " + _escapeMd(term.definition));
        if (term.prerequisites && term.prerequisites.length > 0) {
          md.push("- **前置知识：** " + term.prerequisites.map(function (p) { return _escapeMd(p); }).join("、"));
        }
        md.push("- 证据类型：" + _fmtEvidenceType(term.evidenceType) + "　置信度：" + _fmtConfidence(term.confidence));
        md.push("");
      }
    } else {
      md.push("*未匹配到知识库中的技术术语*");
      md.push("");
    }
  }

  // ---- 09 局限性 ----
  md.push("## 09 局限性分析");
  md.push("");
  if (result.limitations) {
    md.push("### 局限性语句");
    md.push("");
    if (result.limitations.limitationSentences && result.limitations.limitationSentences.length > 0) {
      for (var ls = 0; ls < result.limitations.limitationSentences.length; ls++) {
        md.push(_mdItemWithEvidence(result.limitations.limitationSentences[ls]));
      }
    } else {
      md.push("*未识别到局限性语句*");
    }
    md.push("");

    md.push("### 未来工作语句");
    md.push("");
    if (result.limitations.futureWorkSentences && result.limitations.futureWorkSentences.length > 0) {
      for (var fw = 0; fw < result.limitations.futureWorkSentences.length; fw++) {
        md.push(_mdItemWithEvidence(result.limitations.futureWorkSentences[fw]));
      }
    } else {
      md.push("*未识别到未来工作语句*");
    }
    md.push("");

    md.push("### 讨论语句");
    md.push("");
    if (result.limitations.discussionSentences && result.limitations.discussionSentences.length > 0) {
      for (var ds = 0; ds < result.limitations.discussionSentences.length; ds++) {
        md.push(_mdItemWithEvidence(result.limitations.discussionSentences[ds]));
      }
    } else {
      md.push("*未识别到讨论语句*");
    }
    md.push("");
  }

  // ---- 10 核验清单 ----
  md.push("## 10 核验清单");
  md.push("");

  if (result.verification) {
    md.push("### 缺失信息");
    md.push("");
    if (result.verification.missingInformation && result.verification.missingInformation.length > 0) {
      for (var mi2 = 0; mi2 < result.verification.missingInformation.length; mi2++) {
        md.push("- " + _escapeMd(result.verification.missingInformation[mi2]));
      }
    } else {
      md.push("*未发现明显缺失信息*");
    }
    md.push("");

    md.push("### 警告");
    md.push("");
    if (result.verification.warnings && result.verification.warnings.length > 0) {
      for (var w = 0; w < result.verification.warnings.length; w++) {
        md.push("- " + _escapeMd(result.verification.warnings[w]));
      }
    } else {
      md.push("*无警告*");
    }
    md.push("");

    md.push("### 免责声明");
    md.push("");
    md.push("> " + _escapeMd(result.verification.disclaimer || "ResearchFlow 当前采用规则解析和抽取式算法，不等同于大模型语义理解。结果可能存在遗漏或误判，需结合论文原文和研究人员判断进行核验。"));
    md.push("");
  }

  // ---- 报告尾部 ----
  md.push("---");
  md.push("");
  md.push("*本报告由 ResearchFlow 浏览器本地规则解析自动生成，仅供参考，需结合论文原文和研究人员判断进行核验。*");

  return md.join("\n");
};

// =========================================================================
// 2. Exporter.downloadMarkdown
// =========================================================================

/**
 * 生成 Markdown 报告并触发浏览器下载。
 * @param {object} result - analyzeDocument() 返回的结构化结果
 */
Exporter.downloadMarkdown = function (result) {
  var markdown = Exporter.generateMarkdownReport(result);

  // 生成文件名
  var title = (result && result.meta && result.meta.title) || "";
  var filename = "researchflow_local_analysis.md";

  if (title) {
    // 去除文件名非法字符，限制长度
    var sanitized = title
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "_")
      .trim();
    if (sanitized.length > 80) {
      sanitized = sanitized.substring(0, 80);
    }
    if (sanitized.length > 0) {
      filename = sanitized + ".md";
    }
  }

  // 创建 Blob 并下载
  var blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  var url = URL.createObjectURL(blob);

  var a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();

  // 清理
  setTimeout(function () {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
};

// =========================================================================
// v1.2 AI 讲解结果导出
// =========================================================================
// 输入对象为 ExplanationRenderer.normalizeBackendResponse(response) 的返回值，
// 包含 13 个顶层模块（来自后端 ai_analysis）和 _meta（来自后端响应顶层）。
// 13 模块字段名与 backend/schemas_v12.py 中 V12_TOP_LEVEL_KEYS 完全一致：
//   summaries, research_context, input_output, method_explanation,
//   term_classroom, experimental_setup, experiments, contributions,
//   limitations, reproduction, learning_guide, evidence_map, metadata
// _meta 字段：provider, model, analysis_depth, duration_ms, usage,
//   partial, warnings, invalid_evidence_count, skipped_chunks,
//   chunk_results, chunk_summaries, total_chunks, total_requests,
//   generated_at, chunked
// =========================================================================

Exporter._V12_BLOCK_DEFS = [
  { key: "summaries", title: "总结", num: "01" },
  { key: "research_context", title: "研究背景、问题与目的", num: "02" },
  { key: "input_output", title: "输入、输出、训练与推理", num: "03" },
  { key: "method_explanation", title: "方法模块、因果链与流程", num: "04" },
  { key: "term_classroom", title: "术语课堂", num: "05" },
  { key: "experimental_setup", title: "实验设置", num: "06" },
  { key: "experiments", title: "实验结果", num: "07" },
  { key: "contributions", title: "贡献", num: "08" },
  { key: "limitations", title: "局限性", num: "09" },
  { key: "reproduction", title: "复现路径", num: "10" },
  { key: "learning_guide", title: "学习指南", num: "11" },
  { key: "evidence_map", title: "证据地图", num: "12" },
  { key: "metadata", title: "元数据", num: "13" }
];

// 敏感字段黑名单：导出时一律排除
Exporter._V12_SENSITIVE_KEYS = [
  "api_key", "apiKey", "system_prompt", "systemPrompt",
  "local_path", "localPath", "python_traceback", "traceback",
  "raw_paper_text", "full_paper_text"
];

/**
 * 判断字符串是否为占位文本。
 */
function _v12IsPlaceholder(text) {
  if (!text || typeof text !== "string") return true;
  return text === "论文未提供该信息，需结合原文核验。";
}

/**
 * 渲染单个字符串字段，占位时返回 "论文未提供" 提示。
 */
function _v12MdText(label, value) {
  var v = (value == null || value === "") ? "" : String(value);
  if (_v12IsPlaceholder(v)) {
    return "- **" + label + "：** *论文未提供*";
  }
  return "- **" + label + "：** " + _escapeMd(v);
}

/**
 * 渲染字符串列表。
 */
function _v12MdStringList(items) {
  if (!items || !items.length) return "*暂无*";
  var lines = [];
  for (var i = 0; i < items.length; i++) {
    var s = items[i];
    if (s == null || s === "") continue;
    lines.push("- " + _escapeMd(String(s)));
  }
  return lines.length > 0 ? lines.join("\n") : "*暂无*";
}

/**
 * 渲染证据 ID 列表。
 */
function _v12MdEvidenceIds(evidenceIds) {
  if (!evidenceIds || !evidenceIds.length) return "";
  var parts = [];
  for (var i = 0; i < evidenceIds.length; i++) {
    var eid = evidenceIds[i];
    if (eid == null || eid === "") continue;
    parts.push("`" + _escapeMd(String(eid)) + "`");
  }
  return parts.length > 0 ? parts.join("、") : "";
}

/**
 * 渲染 fact_type + requires_review 标签。
 */
function _v12MdFactMeta(item) {
  var factType = item.evidence_type || "model_explanation";
  var requiresReview = !!item.requires_review;
  var label = _v12FactTypeLabel(factType, requiresReview);
  var lines = [];
  lines.push("- **事实类型：** " + _escapeMd(label));
  if (requiresReview) {
    lines.push("- **⚠️ 需人工核验：** 是");
  }
  if (item.evidence_id) {
    lines.push("- **证据引用：** `" + _escapeMd(String(item.evidence_id)) + "`");
  }
  return lines.join("\n");
}

/**
 * 生成 v1.2 AI 讲解结果的 Markdown 报告。
 * @param {object} result - normalizeBackendResponse 返回的标准化结果
 * @param {boolean} includeFullText - 是否包含完整原文（若 result.full_text 存在）
 * @returns {string} Markdown 文本
 */
Exporter.generateV12MarkdownReport = function (result, includeFullText) {
  if (!result) {
    return "# ResearchFlow AI 讲解报告\n\n> 无讲解结果\n";
  }

  var md = [];
  var meta = result._meta || {};
  var mdModule = result.metadata || {};

  // 从 ParsedDocument 的 filename 中提取标题（result 中不直接保留标题）
  var title = mdModule.title || (result._title) || "未命名文档";

  md.push("# ResearchFlow AI 讲解报告：" + _escapeMd(title));
  md.push("");

  // ---- 报告头部 ----
  md.push("> **分析模式：** AI 讲解（v1.2）");
  md.push("> **Provider：** " + _escapeMd(meta.provider || "未知"));
  md.push("> **模型：** " + _escapeMd(meta.model || "未知"));
  md.push("> **详细程度：** " + (meta.analysis_depth === "detailed" ? "详细讲解" : "简要讲解"));
  if (meta.generated_at) {
    md.push("> **生成时间：** " + _escapeMd(meta.generated_at));
  }
  if (meta.duration_ms) {
    md.push("> **耗时：** " + meta.duration_ms + " ms");
  }
  md.push("");

  // ---- Token 与分块统计 ----
  var usage = meta.usage || mdModule.token_usage || {};
  var hasUsage = usage && (usage.total_tokens || usage.prompt_tokens || usage.completion_tokens);
  var hasChunkInfo = meta.total_chunks || meta.total_requests || mdModule.chunked;

  if (hasUsage || hasChunkInfo) {
    md.push("## 调用统计");
    md.push("");
    md.push("| 指标 | 值 |");
    md.push("|------|-----|");
    if (usage.total_tokens != null) {
      md.push("| 总 Token 数 | " + usage.total_tokens + " |");
    }
    if (usage.prompt_tokens != null) {
      md.push("| Prompt Token | " + usage.prompt_tokens + " |");
    }
    if (usage.completion_tokens != null) {
      md.push("| Completion Token | " + usage.completion_tokens + " |");
    }
    if (mdModule.chunked || meta.chunked) {
      md.push("| 是否分块 | 是 |");
    }
    if (meta.total_chunks || mdModule.total_chunks) {
      md.push("| 分块数 | " + (meta.total_chunks || mdModule.total_chunks) + " |");
    }
    if (meta.total_requests) {
      md.push("| 总请求数 | " + meta.total_requests + " |");
    }
    if (meta.invalid_evidence_count) {
      md.push("| 无效证据引用数 | " + meta.invalid_evidence_count + " |");
    }
    md.push("");
  }

  // ---- partial / warnings / skipped_chunks ----
  if (meta.partial) {
    md.push("> ⚠️ **注意：** 本次分析为部分结果，可能存在未完成的模块。");
    md.push("");
  }

  if (meta.warnings && meta.warnings.length > 0) {
    md.push("## 警告");
    md.push("");
    for (var w = 0; w < meta.warnings.length; w++) {
      md.push("- " + _escapeMd(meta.warnings[w]));
    }
    md.push("");
  }

  if (meta.skipped_chunks && meta.skipped_chunks.length > 0) {
    md.push("## 跳过的分块");
    md.push("");
    for (var s = 0; s < meta.skipped_chunks.length; s++) {
      md.push("- 块 " + meta.skipped_chunks[s]);
    }
    md.push("");
  }

  // ---- 13 个模块 ----
  for (var i = 0; i < Exporter._V12_BLOCK_DEFS.length; i++) {
    var def = Exporter._V12_BLOCK_DEFS[i];
    var blockData = result[def.key];

    md.push("## " + def.num + " " + def.title);
    md.push("");

    if (!blockData || typeof blockData !== "object") {
      md.push("*论文未提供该模块信息*");
      md.push("");
      continue;
    }

    Exporter._renderV12ModuleMarkdown(md, def.key, blockData);
    md.push("");
  }

  // ---- 可选附录：完整原文 ----
  if (includeFullText && result.full_text) {
    md.push("## 附录：完整原文");
    md.push("");
    md.push("```");
    md.push(result.full_text);
    md.push("```");
    md.push("");
  }

  md.push("---");
  md.push("");
  md.push("*本报告由 ResearchFlow AI 讲解自动生成，仅供参考，需结合论文原文和研究人员判断进行核验。*");
  md.push("*费用说明：请以服务商账单为准。*");

  return md.join("\n");
};

/**
 * 将单个 v1.2 模块渲染为 Markdown 行并追加到 md 数组。
 * 根据 backend/schemas_v12.py 的字段定义渲染。
 */
Exporter._renderV12ModuleMarkdown = function (md, key, block) {
  switch (key) {
    case "summaries":
      md.push(_v12MdText("一句话总结", block.one_sentence));
      md.push("");
      md.push(_v12MdText("简要总结", block.brief));
      md.push("");
      md.push(_v12MdText("详细总结", block.detailed));
      break;

    case "research_context":
      md.push(_v12MdText("研究背景", block.background));
      md.push("");
      md.push(_v12MdText("研究问题", block.problem));
      md.push("");
      md.push(_v12MdText("研究目标", block.objective));
      md.push("");
      if (block.supporting_evidence_ids && block.supporting_evidence_ids.length > 0) {
        md.push("**支持证据：** " + _v12MdEvidenceIds(block.supporting_evidence_ids));
      }
      break;

    case "input_output":
      md.push("### 输入");
      md.push("");
      if (block.inputs && block.inputs.length > 0) {
        for (var i1 = 0; i1 < block.inputs.length; i1++) {
          var inp = block.inputs[i1];
          md.push("- **名称：** " + _escapeMd(inp.name || "—") + "　**类型：** " + _escapeMd(inp.type || "—"));
          md.push("  - **描述：** " + _escapeMd(inp.description || "—"));
        }
      } else {
        md.push("*论文未提供输入信息*");
      }
      md.push("");
      md.push("### 输出");
      md.push("");
      if (block.outputs && block.outputs.length > 0) {
        for (var o1 = 0; o1 < block.outputs.length; o1++) {
          var out = block.outputs[o1];
          md.push("- **名称：** " + _escapeMd(out.name || "—") + "　**类型：** " + _escapeMd(out.type || "—"));
          md.push("  - **描述：** " + _escapeMd(out.description || "—"));
        }
      } else {
        md.push("*论文未提供输出信息*");
      }
      md.push("");
      md.push(_v12MdText("训练阶段", block.training_phase));
      md.push("");
      md.push(_v12MdText("推理阶段", block.inference_phase));
      break;

    case "method_explanation":
      md.push("### 方法模块");
      md.push("");
      if (block.modules && block.modules.length > 0) {
        for (var m1 = 0; m1 < block.modules.length; m1++) {
          var mod = block.modules[m1];
          md.push("#### " + _escapeMd(mod.name || ("模块 " + (m1 + 1))));
          md.push("- **用途：** " + _escapeMd(mod.purpose || "—"));
          md.push("- **输入：** " + _escapeMd(mod.input || "—"));
          md.push("- **输出：** " + _escapeMd(mod.output || "—"));
          if (mod.detail) {
            md.push("- **详情：** " + _escapeMd(mod.detail));
          }
          md.push("");
        }
      } else {
        md.push("*论文未提供方法模块信息*");
        md.push("");
      }
      md.push("### 因果关系链");
      md.push("");
      if (block.causal_chain && block.causal_chain.length > 0) {
        md.push(block.causal_chain.map(function (c) { return _escapeMd(String(c)); }).join(" → "));
      } else {
        md.push("*论文未提供因果关系链*");
      }
      md.push("");
      md.push("### 方法流程");
      md.push("");
      if (block.flow_steps && block.flow_steps.length > 0) {
        for (var f1 = 0; f1 < block.flow_steps.length; f1++) {
          var step = block.flow_steps[f1];
          md.push((f1 + 1) + ". **" + _escapeMd(step.name || ("步骤 " + (f1 + 1))) + "**");
          if (step.detail) {
            md.push("   - " + _escapeMd(step.detail));
          }
          md.push("   - " + _v12MdFactMeta(step));
        }
      } else {
        md.push("*论文未提供方法流程*");
      }
      break;

    case "term_classroom":
      if (block.terms && block.terms.length > 0) {
        for (var t1 = 0; t1 < block.terms.length; t1++) {
          var term = block.terms[t1];
          md.push("### " + _escapeMd(term.english_term || "—") + "（" + _escapeMd(term.chinese_name || "—") + "）");
          md.push("- **通俗解释：** " + _escapeMd(term.plain_explanation || "—"));
          md.push("- **正式定义：** " + _escapeMd(term.formal_definition || "—"));
          md.push("- **在论文中的作用：** " + _escapeMd(term.role_in_paper || "—"));
          if (term.prerequisites && term.prerequisites.length > 0) {
            md.push("- **前置知识：** " + term.prerequisites.map(function (p) { return _escapeMd(String(p)); }).join("、"));
          }
          if (term.similar_concepts && term.similar_concepts.length > 0) {
            md.push("- **相似概念：** " + term.similar_concepts.map(function (p) { return _escapeMd(String(p)); }).join("、"));
          }
          md.push("   - " + _v12MdFactMeta(term));
          md.push("");
        }
      } else {
        md.push("*论文未提供术语信息*");
      }
      break;

    case "experimental_setup":
      md.push("### 参数");
      md.push("");
      if (block.parameters && block.parameters.length > 0) {
        md.push("| 参数名 | 值 | 备注 | 事实类型 | 需核验 |");
        md.push("|--------|-----|------|----------|--------|");
        for (var p1 = 0; p1 < block.parameters.length; p1++) {
          var prm = block.parameters[p1];
          md.push("| " + _escapeMd(prm.name || "—") + " | " + _escapeMd(prm.value || "—") + " | " + _escapeMd(prm.note || "—") + " | " + _v12FactTypeLabel(prm.evidence_type, prm.requires_review) + " | " + (prm.requires_review ? "是" : "否") + " |");
        }
        md.push("");
      } else {
        md.push("*论文未提供参数信息*");
        md.push("");
      }
      md.push("### 数据集");
      md.push("");
      if (block.datasets && block.datasets.length > 0) {
        for (var d1 = 0; d1 < block.datasets.length; d1++) {
          var ds = block.datasets[d1];
          md.push("- **" + _escapeMd(ds.name || "—") + "**（规模：" + _escapeMd(ds.scale || "—") + "）");
          md.push("  - " + _escapeMd(ds.description || "—"));
          md.push("  - " + _v12MdFactMeta(ds));
        }
        md.push("");
      } else {
        md.push("*论文未提供数据集信息*");
        md.push("");
      }
      md.push("### 评估指标");
      md.push("");
      if (block.metrics && block.metrics.length > 0) {
        for (var me1 = 0; me1 < block.metrics.length; me1++) {
          var met = block.metrics[me1];
          md.push("- **" + _escapeMd(met.name || "—") + "**：" + _escapeMd(met.description || "—"));
          md.push("  - " + _v12MdFactMeta(met));
        }
      } else {
        md.push("*论文未提供评估指标信息*");
      }
      break;

    case "experiments":
      md.push("### 基线方法");
      md.push("");
      if (block.baselines && block.baselines.length > 0) {
        for (var b1 = 0; b1 < block.baselines.length; b1++) {
          var bl = block.baselines[b1];
          md.push("- **" + _escapeMd(bl.name || "—") + "**：" + _escapeMd(bl.description || "—"));
          md.push("  - " + _v12MdFactMeta(bl));
        }
        md.push("");
      } else {
        md.push("*论文未提供基线方法*");
        md.push("");
      }
      md.push("### 消融实验");
      md.push("");
      if (block.ablation_studies && block.ablation_studies.length > 0) {
        for (var a1 = 0; a1 < block.ablation_studies.length; a1++) {
          var ab = block.ablation_studies[a1];
          md.push("- **" + _escapeMd(ab.name || "—") + "**：" + _escapeMd(ab.finding || "—"));
          md.push("  - " + _v12MdFactMeta(ab));
        }
        md.push("");
      } else {
        md.push("*论文未提供消融实验*");
        md.push("");
      }
      md.push("### 主要结果");
      md.push("");
      if (block.main_results && block.main_results.length > 0) {
        md.push("| 指标 | 值 | 对比 | 事实类型 | 需核验 |");
        md.push("|------|-----|------|----------|--------|");
        for (var r1 = 0; r1 < block.main_results.length; r1++) {
          var rs = block.main_results[r1];
          md.push("| " + _escapeMd(rs.metric || "—") + " | " + _escapeMd(rs.value || "—") + " | " + _escapeMd(rs.comparison || "—") + " | " + _v12FactTypeLabel(rs.evidence_type, rs.requires_review) + " | " + (rs.requires_review ? "是" : "否") + " |");
        }
        md.push("");
      } else {
        md.push("*论文未提供主要结果*");
        md.push("");
      }
      md.push(_v12MdText("是否支持结论", block.supports_conclusion === true ? "是" : (block.supports_conclusion === false ? "否" : "—")));
      md.push("");
      md.push(_v12MdText("支持理由", block.support_reasoning));
      break;

    case "contributions":
      md.push("### 作者声明的贡献");
      md.push("");
      if (block.author_declared && block.author_declared.length > 0) {
        for (var c1 = 0; c1 < block.author_declared.length; c1++) {
          var ad = block.author_declared[c1];
          md.push("- " + _escapeMd(ad.claim || "—"));
          md.push("  - " + _v12MdFactMeta(ad));
        }
        md.push("");
      } else {
        md.push("*论文未提供作者声明的贡献*");
        md.push("");
      }
      md.push("### 模型推断的贡献");
      md.push("");
      if (block.model_inferred && block.model_inferred.length > 0) {
        for (var c2 = 0; c2 < block.model_inferred.length; c2++) {
          var mi = block.model_inferred[c2];
          md.push("- " + _escapeMd(mi.claim || "—"));
          if (mi.reasoning) {
            md.push("  - **推断理由：** " + _escapeMd(mi.reasoning));
          }
          md.push("  - " + _v12MdFactMeta(mi));
        }
      } else {
        md.push("*未生成模型推断的贡献*");
      }
      break;

    case "limitations":
      md.push("### 作者承认的局限");
      md.push("");
      if (block.author_acknowledged && block.author_acknowledged.length > 0) {
        for (var l1 = 0; l1 < block.author_acknowledged.length; l1++) {
          var aa = block.author_acknowledged[l1];
          md.push("- " + _escapeMd(aa.claim || "—"));
          md.push("  - " + _v12MdFactMeta(aa));
        }
        md.push("");
      } else {
        md.push("*论文未提供作者承认的局限*");
        md.push("");
      }
      md.push("### 模型推断的局限");
      md.push("");
      if (block.model_inferred && block.model_inferred.length > 0) {
        for (var l2 = 0; l2 < block.model_inferred.length; l2++) {
          var mi2 = block.model_inferred[l2];
          md.push("- " + _escapeMd(mi2.claim || "—"));
          if (mi2.reasoning) {
            md.push("  - **推断理由：** " + _escapeMd(mi2.reasoning));
          }
          md.push("  - " + _v12MdFactMeta(mi2));
        }
      } else {
        md.push("*未生成模型推断的局限*");
      }
      break;

    case "reproduction":
      md.push("### 复现条件");
      md.push("");
      md.push(_v12MdStringList(block.conditions));
      md.push("");
      md.push("### 复现困难");
      md.push("");
      md.push(_v12MdStringList(block.difficulties));
      md.push("");
      md.push("### 最小复现路线");
      md.push("");
      if (block.minimal_roadmap && block.minimal_roadmap.length > 0) {
        for (var rr = 0; rr < block.minimal_roadmap.length; rr++) {
          var rd = block.minimal_roadmap[rr];
          md.push((rr + 1) + ". **阶段：** " + _escapeMd(rd.phase || "—") + "　**预计时长：** " + _escapeMd(rd.duration || "—"));
          if (rd.tasks) {
            var tasks = rd.tasks;
            if (typeof tasks === "string") {
              md.push("   - " + _escapeMd(tasks));
            } else if (Array.isArray(tasks)) {
              for (var rt = 0; rt < tasks.length; rt++) {
                md.push("   - " + _escapeMd(String(tasks[rt])));
              }
            }
          }
        }
      } else {
        md.push("*论文未提供最小复现路线*");
      }
      break;

    case "learning_guide":
      md.push("### 前置知识");
      md.push("");
      md.push(_v12MdStringList(block.prerequisites));
      md.push("");
      md.push("### 后续学习步骤");
      md.push("");
      md.push(_v12MdStringList(block.next_steps));
      break;

    case "evidence_map":
      if (block.key_conclusions && block.key_conclusions.length > 0) {
        for (var kc = 0; kc < block.key_conclusions.length; kc++) {
          var con = block.key_conclusions[kc];
          md.push("### 结论 " + (kc + 1));
          md.push(_escapeMd(con.conclusion || "—"));
          md.push("");
          if (con.evidence_ids && con.evidence_ids.length > 0) {
            md.push("**证据引用：** " + _v12MdEvidenceIds(con.evidence_ids));
          }
          if (con.page_nums && con.page_nums.length > 0) {
            md.push("**页码：** " + con.page_nums.map(function (p) { return _escapeMd(String(p)); }).join("、"));
          }
          md.push("");
        }
      } else {
        md.push("*论文未提供证据地图*");
      }
      break;

    case "metadata":
      md.push("| 字段 | 值 |");
      md.push("|------|-----|");
      md.push("| Provider | " + _escapeMd(block.provider || "—") + " |");
      md.push("| 模型 | " + _escapeMd(block.model || "—") + " |");
      md.push("| 生成时间 | " + _escapeMd(block.generated_at || "—") + " |");
      md.push("| 是否分块 | " + (block.chunked ? "是" : "否") + " |");
      md.push("| 分块数 | " + (block.total_chunks || 0) + " |");
      var tu = block.token_usage || {};
      md.push("| Prompt Token | " + (tu.prompt_tokens || 0) + " |");
      md.push("| Completion Token | " + (tu.completion_tokens || 0) + " |");
      md.push("| Total Token | " + (tu.total_tokens || 0) + " |");
      break;

    default:
      md.push("*未知模块*");
  }
};

/**
 * 下载 v1.2 AI 讲解结果的 Markdown 报告。
 * @param {object} result - normalizeBackendResponse 返回的标准化结果
 * @param {boolean} includeFullText - 是否包含完整原文
 */
Exporter.downloadV12Markdown = function (result, includeFullText) {
  var markdown = Exporter.generateV12MarkdownReport(result, includeFullText);

  var meta = (result && result._meta) || {};
  var mdModule = (result && result.metadata) || {};
  var title = mdModule.title || result._title || "";

  var filename = "researchflow_ai_explanation.md";
  if (title) {
    var sanitized = title
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "_")
      .trim();
    if (sanitized.length > 80) {
      sanitized = sanitized.substring(0, 80);
    }
    if (sanitized.length > 0) {
      filename = sanitized + "_ai_explanation.md";
    }
  }

  var blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  var url = URL.createObjectURL(blob);

  var a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();

  setTimeout(function () {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
};

/**
 * 下载 v1.2 AI 讲解结果的 JSON 报告。
 * 过滤掉敏感字段（api_key、system_prompt、local_path、traceback、完整论文正文等）。
 * @param {object} result - normalizeBackendResponse 返回的标准化结果
 * @param {boolean} includeFullText - 是否包含完整原文
 */
Exporter.downloadV12Json = function (result, includeFullText) {
  if (!result) return;

  // 深拷贝并过滤敏感字段
  var exportData = Exporter._sanitizeForExport(result, includeFullText);

  exportData.export_time = new Date().toISOString();
  exportData.export_version = "v1.2";
  exportData.schema_keys = [
    "summaries", "research_context", "input_output", "method_explanation",
    "term_classroom", "experimental_setup", "experiments", "contributions",
    "limitations", "reproduction", "learning_guide", "evidence_map", "metadata"
  ];

  var jsonStr = JSON.stringify(exportData, null, 2);

  var meta = (result && result._meta) || {};
  var mdModule = (result && result.metadata) || {};
  var title = mdModule.title || result._title || "";
  var filename = "researchflow_ai_explanation.json";

  if (title) {
    var sanitized = title
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "_")
      .trim();
    if (sanitized.length > 80) {
      sanitized = sanitized.substring(0, 80);
    }
    if (sanitized.length > 0) {
      filename = sanitized + "_ai_explanation.json";
    }
  }

  var blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
  var url = URL.createObjectURL(blob);

  var a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();

  setTimeout(function () {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
};

/**
 * 递归过滤结果对象中的敏感字段。
 * - 删除 api_key、system_prompt、local_path、traceback 等敏感 key
 * - 若 includeFullText=false，删除 full_text/raw_paper_text/full_paper_text
 */
Exporter._sanitizeForExport = function (obj, includeFullText) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    var newArr = [];
    for (var i = 0; i < obj.length; i++) {
      newArr.push(Exporter._sanitizeForExport(obj[i], includeFullText));
    }
    return newArr;
  }
  var newObj = {};
  var keys = Object.keys(obj);
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k];
    // 排除敏感字段
    if (Exporter._V12_SENSITIVE_KEYS.indexOf(key) >= 0) continue;
    // 排除完整论文正文（除非用户明确选择包含）
    if (!includeFullText && (key === "full_text" || key === "raw_paper_text" || key === "full_paper_text")) {
      continue;
    }
    newObj[key] = Exporter._sanitizeForExport(obj[key], includeFullText);
  }
  return newObj;
};