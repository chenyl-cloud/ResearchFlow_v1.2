/**
 * ResearchFlow 文档分析器
 *
 * 主分析流水线：接收论文标题与全文，执行规范化、分句分章、
 * 关键词提取、研究目标/方法/参数/指标/局限性抽取等步骤，
 * 返回结构化分析结果。
 *
 * 全局函数：analyzeDocument(title, text)
 * 依赖：KB（knowledge_base.js）、Rules（rules.js）
 * 编码：UTF-8
 */

/* global KB, Rules */

/**
 * 输入校验函数：在执行任何分析前检查输入合法性。
 * 可被 analyzeDocument 和 app.js 复用，确保边界一致。
 * @param {string} text - 论文全文
 * @returns {{valid: boolean, error: string, warning: string, characterCount: number}}
 */
function validateDocumentInput(text) {
  var characterCount = text ? text.length : 0;
  if (!text || !text.trim()) {
    return { valid: false, error: "输入文本为空，无法进行分析。", warning: "", characterCount: 0 };
  }
  if (characterCount > 50000) {
    return {
      valid: false,
      error: "输入文本过长，请控制在 50,000 字符以内。",
      warning: "输入文本过长（实际字符数：" + characterCount + "），未执行分析。",
      characterCount: characterCount
    };
  }
  var warning = "";
  if (characterCount < 100) {
    warning = "输入文本长度不足（" + characterCount + " 字符），分析结果可能不完整。";
  }
  return { valid: true, error: "", warning: warning, characterCount: characterCount };
}

/**
 * 分析文档主入口
 * @param {string} title - 论文标题
 * @param {string} text  - 论文全文
 * @returns {object} 结构化分析结果
 */
function analyzeDocument(title, text) {

  // =========================================================================
  // 输入校验 — 在任何重处理前立即终止
  // =========================================================================
  var validation = validateDocumentInput(text);
  if (!validation.valid) {
    return {
      error: validation.error,
      verification: {
        warnings: validation.warning ? [validation.warning] : []
      }
    };
  }

  var warnings = [];
  if (validation.warning) {
    warnings.push(validation.warning);
  }

  // =========================================================================
  // 步骤 1: 规范化文本
  // =========================================================================
  var normalizedText = Rules.normalizeText(text);

  // =========================================================================
  // 步骤 2: 检测语言
  // =========================================================================
  var detectedLanguage = Rules.detectLanguage(normalizedText);

  // =========================================================================
  // 步骤 3: 分段
  // =========================================================================
  var paragraphs = Rules.splitParagraphs(normalizedText);

  // =========================================================================
  // 步骤 4: 检测章节
  // =========================================================================
  var sections = Rules.detectSections(paragraphs);

  // =========================================================================
  // 步骤 5: 分句（对全文分句，保留位置信息）
  // =========================================================================
  var allSentences = Rules.splitSentences(normalizedText);

  // =========================================================================
  // 步骤 6: 将每个句子映射到其所属章节
  // =========================================================================
  _mapSentencesToSections(allSentences, sections, paragraphs, normalizedText);

  // =========================================================================
  // 步骤 7: 统计关键词（分词 → 去停用词 → 计词频）
  // 防御性限制：分词前截断超长文本，避免 n-gram 爆炸
  // =========================================================================
  var tokenText = normalizedText.length > 20000
    ? normalizedText.substring(0, 20000)
    : normalizedText;
  var zhTokens = Rules.tokenizeChinese(tokenText);
  var enTokens = Rules.tokenizeEnglish(tokenText);
  // 限制 token 数组大小，防止极端输入
  var maxTokens = 10000;
  var allTokens = zhTokens.concat(enTokens);
  if (allTokens.length > maxTokens) {
    allTokens = allTokens.slice(0, maxTokens);
  }
  var filteredTokens = Rules.removeStopwords(allTokens, detectedLanguage);
  var termCounts = Rules.countTerms(filteredTokens);

  // 取前 30 个关键词
  var keywords = [];
  var kwCount = 0;
  termCounts.forEach(function (count, term) {
    if (kwCount < 30) {
      keywords.push({ term: term, count: count });
      kwCount++;
    }
  });

  // =========================================================================
  // 步骤 8: 评估句子重要性
  // =========================================================================
  var sentenceScores = _scoreSentences(allSentences, keywords, sections, detectedLanguage);

  // =========================================================================
  // 步骤 9: 生成抽取式摘要（3-5 句，不同章节，无重复，不过短/过长）
  // =========================================================================
  var extractiveSummary = _generateSummary(allSentences, sentenceScores, sections);

  // =========================================================================
  // 步骤 10: 提取研究目标候选
  // =========================================================================
  var goalMatches = Rules.findPatternMatches(allSentences, KB.researchGoalPatterns, detectedLanguage);
  var researchGoals = goalMatches.map(function (m) {
    return {
      text: m.sentence,
      evidence: m.sentence,
      section: m.section || "",
      sentenceIndex: m.sentenceIndex,
      confidence: "中",
      evidenceType: "原文直接提取"
    };
  });

  // =========================================================================
  // 步骤 11: 提取输入/输出候选
  // =========================================================================
  var inputMatches = Rules.findPatternMatches(allSentences, KB.inputPatterns, detectedLanguage);
  var outputMatches = Rules.findPatternMatches(allSentences, KB.outputPatterns, detectedLanguage);

  var inputs = inputMatches.map(function (m) {
    return {
      text: m.sentence,
      evidence: m.sentence,
      section: m.section || "",
      sentenceIndex: m.sentenceIndex,
      confidence: "中",
      evidenceType: "原文直接提取"
    };
  });

  var outputs = outputMatches.map(function (m) {
    return {
      text: m.sentence,
      evidence: m.sentence,
      section: m.section || "",
      sentenceIndex: m.sentenceIndex,
      confidence: "中",
      evidenceType: "原文直接提取"
    };
  });

  // 生成任务定义（结合输入和输出句子）
  var taskDefinitions = _extractTaskDefinitions(inputs, outputs);

  // =========================================================================
  // 步骤 12: 提取方法模块候选（优先从方法章节）
  // =========================================================================
  var methodModules = _extractMethodModules(allSentences, sections, detectedLanguage);

  // =========================================================================
  // 步骤 13: 提取方法顺序和流程候选
  // =========================================================================
  var sequenceCandidates = _extractSequenceCandidates(allSentences, sections, detectedLanguage);

  // 生成流程步骤（最多8步）
  var flowSteps = _buildFlowSteps(sequenceCandidates, methodModules, detectedLanguage);

  // =========================================================================
  // 步骤 14: 提取参数、数值和单位
  // =========================================================================
  var parameterCandidates = Rules.extractParameterCandidates(allSentences, detectedLanguage);

  // 对参数去重（同名称只保留最高置信度）
  var parameters = _deduplicateParameters(parameterCandidates);

  // =========================================================================
  // 步骤 15: 提取评估指标和结果
  // =========================================================================
  var metricCandidates = Rules.extractMetricCandidates(allSentences, detectedLanguage);
  var metrics = _buildMetrics(metricCandidates);

  // 提取数值结果
  var numericResults = _buildNumericResults(metricCandidates);

  // 提取结果比较句子
  var resultCompMatches = Rules.findPatternMatches(allSentences, KB.resultComparisonPatterns, detectedLanguage);
  var resultSentences = resultCompMatches.map(function (m) {
    return {
      text: m.sentence,
      evidence: m.sentence,
      section: m.section || "",
      sentenceIndex: m.sentenceIndex,
      confidence: "中",
      evidenceType: "原文直接提取"
    };
  });

  // =========================================================================
  // 步骤 16: 匹配技术术语
  // =========================================================================
  var conceptsResult = _matchTechnicalTerms(normalizedText, termCounts);

  // =========================================================================
  // 步骤 17: 提取局限性、讨论和未来工作（优先从对应章节）
  // =========================================================================
  var limitationSentences = _extractLimitationSentences(allSentences, sections, detectedLanguage);
  var futureWorkSentences = _extractFutureWorkSentences(allSentences, sections, detectedLanguage);
  var discussionSentences = _extractDiscussionSentences(allSentences, sections);

  // =========================================================================
  // 步骤 18: 识别缺失信息
  // =========================================================================
  var missingInfo = _identifyMissingInformation(sections, parameters, metrics, researchGoals, detectedLanguage);

  // =========================================================================
  // 步骤 19: 组装统一结果对象
  // =========================================================================
  var completenessNotes = _generateCompletenessNotes(sections, paragraphs, allSentences, detectedLanguage);

  var langInfo = (detectedLanguage === "zh") ? "中文" :
                 (detectedLanguage === "en") ? "英文" : "中英混合";

  return {
    meta: {
      title: title || "",
      detectedLanguage: detectedLanguage,
      characterCount: normalizedText.length,
      paragraphCount: paragraphs.length,
      sentenceCount: allSentences.length,
      sectionCount: sections.length,
      mode: "local_rule_analysis"
    },

    documentOverview: {
      sections: sections.map(function (s) {
        return { title: s.title, startParagraphIndex: s.startParagraphIndex, endParagraphIndex: s.endParagraphIndex };
      }),
      languageInfo: langInfo,
      completenessNotes: completenessNotes
    },

    extractiveSummary: extractiveSummary,

    researchGoals: researchGoals,

    taskCandidates: {
      inputs: inputs,
      outputs: outputs,
      taskDefinitions: taskDefinitions
    },

    methodAnalysis: {
      modules: methodModules,
      sequenceCandidates: sequenceCandidates,
      flowSteps: flowSteps
    },

    parameters: parameters.map(function (p) {
      return {
        name: p.name,
        value: p.value,
        unit: p.unit,
        evidence: p.evidence,
        section: p.section || "",
        sentenceIndex: p.sentenceIndex,
        confidence: p.confidence,
        evidenceType: p.evidenceType
      };
    }),

    evaluation: {
      metrics: metrics,
      numericResults: numericResults,
      resultSentences: resultSentences
    },

    concepts: conceptsResult,

    limitations: {
      limitationSentences: limitationSentences,
      futureWorkSentences: futureWorkSentences,
      discussionSentences: discussionSentences
    },

    verification: {
      missingInformation: missingInfo,
      warnings: warnings,
      disclaimer: "ResearchFlow 当前采用规则解析和抽取式算法，不等同于大模型语义理解。结果可能存在遗漏或误判，需结合论文原文和研究人员判断进行核验。"
    }
  };
}

// ===========================================================================
// 内部辅助函数
// ===========================================================================

/**
 * 将句子映射到所属章节
 */
function _mapSentencesToSections(sentences, sections, paragraphs, fullText) {
  for (var i = 0; i < sentences.length; i++) {
    var s = sentences[i];
    // 根据句子的 startIndex 在全文中的位置，估算其段落和章节
    var paraIdx = _estimateParagraphIndex(s.startIndex, paragraphs, fullText);
    s.paragraphIndex = paraIdx;
    s.section = "";
    for (var j = sections.length - 1; j >= 0; j--) {
      if (paraIdx >= sections[j].startParagraphIndex) {
        s.section = sections[j].title;
        break;
      }
    }
  }
}

/**
 * 根据字符偏移估算段落索引
 */
function _estimateParagraphIndex(charOffset, paragraphs, fullText) {
  var cumulative = 0;
  for (var i = 0; i < paragraphs.length; i++) {
    var idx = fullText.indexOf(paragraphs[i], cumulative);
    if (idx === -1) {
      idx = cumulative;
    }
    if (charOffset >= idx && charOffset < idx + paragraphs[i].length + 2) {
      return i;
    }
    cumulative = idx + paragraphs[i].length;
  }
  // 如果精确定位失败，使用比例估算
  var ratio = charOffset / Math.max(1, fullText.length);
  return Math.min(Math.floor(ratio * paragraphs.length), paragraphs.length - 1);
}

/**
 * 评估句子重要性
 */
function _scoreSentences(sentences, keywords, sections, lang) {
  var kwSet = {};
  for (var k = 0; k < keywords.length; k++) {
    kwSet[keywords[k].term] = keywords[k].count;
  }

  var scores = [];
  for (var i = 0; i < sentences.length; i++) {
    var s = sentences[i];
    var score = 0;

    // 关键词密度
    var sTokens = (lang === "zh" || lang === "mixed")
      ? Rules.tokenizeChinese(s.text).concat(Rules.tokenizeEnglish(s.text))
      : Rules.tokenizeEnglish(s.text);
    var kwHits = 0;
    for (var t = 0; t < sTokens.length; t++) {
      if (kwSet[sTokens[t]]) {
        kwHits += kwSet[sTokens[t]];
      }
    }
    score += kwHits * 2;

    // 位置加分：第一段、最后一段
    if (s.paragraphIndex === 0) score += 3;
    if (s.paragraphIndex !== undefined && sentences.length > 0 && s.paragraphIndex >= sentences.length - 1) score += 2;

    // 章节类型加分
    var sectionLower = (s.section || "").toLowerCase();
    if (/abstract|摘\s*要/.test(sectionLower)) score += 3;
    if (/introduction|引\s*言/.test(sectionLower)) score += 2;
    if (/conclusion|结\s*论/.test(sectionLower)) score += 2;
    if (/result|结\s*果/.test(sectionLower)) score += 1;

    // 长度适中加分（20-200字符）
    if (s.text.length >= 20 && s.text.length <= 200) score += 1;

    scores.push(score);
  }
  return scores;
}

/**
 * 生成抽取式摘要
 */
function _generateSummary(sentences, scores, sections) {
  // 按分数排序，获取索引
  var indexed = [];
  for (var i = 0; i < sentences.length; i++) {
    indexed.push({ idx: i, score: scores[i] });
  }
  indexed.sort(function (a, b) { return b.score - a.score; });

  var selected = [];
  var usedSections = {};
  var usedSentences = {};
  var targetCount = Math.min(5, Math.max(3, Math.floor(sentences.length / 10)));

  for (var j = 0; j < indexed.length && selected.length < targetCount; j++) {
    var entry = indexed[j];
    var sent = sentences[entry.idx];

    // 跳过过短或过长的句子
    if (sent.text.length < 15 || sent.text.length > 300) continue;
    // 跳过重复句子
    if (usedSentences[sent.text]) continue;

    // 优先选择不同章节的句子
    var sec = sent.section || "";
    if (selected.length >= 2 && usedSections[sec] && Object.keys(usedSections).length < selected.length) {
      continue;
    }

    usedSentences[sent.text] = true;
    usedSections[sec] = true;
    selected.push({
      text: sent.text,
      section: sec,
      paragraphIndex: sent.paragraphIndex != null ? sent.paragraphIndex : -1,
      sentenceIndex: entry.idx,
      confidence: "中",
      evidenceType: "原文直接提取"
    });
  }

  // 按原文顺序排列
  selected.sort(function (a, b) { return a.sentenceIndex - b.sentenceIndex; });
  return selected;
}

/**
 * 提取任务定义（基于输入和输出句子组合）
 */
function _extractTaskDefinitions(inputs, outputs) {
  var tasks = [];
  // 如果同时有输入和输出，生成任务定义
  if (inputs.length > 0 && outputs.length > 0) {
    var inputTexts = [];
    var outputTexts = [];
    for (var i = 0; i < Math.min(inputs.length, 3); i++) {
      inputTexts.push(inputs[i].text);
    }
    for (var j = 0; j < Math.min(outputs.length, 3); j++) {
      outputTexts.push(outputs[j].text);
    }
    tasks.push({
      text: "根据输入与输出描述推断任务定义",
      evidence: "输入: " + inputTexts.join("; ") + " | 输出: " + outputTexts.join("; "),
      section: "",
      sentenceIndex: -1,
      confidence: "低",
      evidenceType: "规则推断"
    });
  }
  return tasks;
}

/**
 * 构建流程步骤（最多8步）
 */
function _buildFlowSteps(sequenceMatches, methodMatches, lang) {
  var steps = [];
  var usedSentences = {};
  var stepId = 1;

  // 兼容字段名：sequenceMatches 使用 text，methodMatches 也使用 text
  // 旧代码使用 sentence/matchedPattern，这里统一兼容
  function getSentenceText(obj) {
    return obj.text || obj.sentence || "";
  }

  // 先添加有顺序标记的句子
  var seqOrder = ["首先", "然后", "随后", "接着", "最后",
    "first", "then", "next", "subsequently", "finally"];
  var orderedSeq = [];
  for (var s = 0; s < sequenceMatches.length; s++) {
    var sm = sequenceMatches[s];
    var smText = getSentenceText(sm);
    var order = seqOrder.length; // default low
    for (var o = 0; o < seqOrder.length; o++) {
      if (smText.toLowerCase().indexOf(seqOrder[o].toLowerCase()) >= 0) {
        order = o;
        break;
      }
    }
    orderedSeq.push({ match: sm, order: order });
  }
  orderedSeq.sort(function (a, b) { return a.order - b.order; });

  for (var i = 0; i < orderedSeq.length && steps.length < 8; i++) {
    var m = orderedSeq[i].match;
    var mText = getSentenceText(m);
    if (usedSentences[mText]) continue;
    usedSentences[mText] = true;

    // 提取步骤名称：尝试提取顺序词后面的内容
    var stepName = _extractStepName(mText, m.matchedPattern || "", lang);

    steps.push({
      id: stepId++,
      name: stepName,
      detail: mText,
      confidence: "中",
      evidenceType: "原文直接提取"
    });
  }

  // 补充方法模块作为步骤
  for (var j = 0; j < methodMatches.length && steps.length < 8; j++) {
    var mm = methodMatches[j];
    var mmText = getSentenceText(mm);
    if (usedSentences[mmText]) continue;
    usedSentences[mmText] = true;

    var mName = _extractStepName(mmText, mm.matchedPattern || "", lang);
    steps.push({
      id: stepId++,
      name: mName,
      detail: mmText,
      confidence: "低",
      evidenceType: "规则推断"
    });
  }

  // 如果不足2步且证据不足，添加提示
  if (steps.length < 2) {
    steps = [{
      id: 1,
      name: "未从输入材料中识别到可靠的方法顺序",
      detail: "",
      confidence: "信息不足",
      evidenceType: "信息不足"
    }];
  }

  return steps;
}

/**
 * 从句子中提取步骤名称
 */
function _extractStepName(sentence, matchedPattern, lang) {
  // 尝试提取顺序词之后到第一个逗号/句号之间的文本
  var patternIdx = sentence.toLowerCase().indexOf(matchedPattern.toLowerCase());
  if (patternIdx >= 0) {
    var afterPattern = sentence.substring(patternIdx + matchedPattern.length).trim();
    // 取到第一个断句标点
    var endMatch = afterPattern.match(/[，,。.；;！!？?]/);
    if (endMatch && endMatch.index > 0) {
      var name = afterPattern.substring(0, endMatch.index).trim();
      if (name.length > 2 && name.length < 50) return name;
    }
    if (afterPattern.length > 2 && afterPattern.length < 50) return afterPattern;
  }
  // 回退：截取句子前30个字符
  return sentence.length > 30 ? sentence.substring(0, 30) + "…" : sentence;
}

/**
 * 参数去重
 */
function _deduplicateParameters(params) {
  var seen = {};
  var result = [];
  for (var i = 0; i < params.length; i++) {
    var p = params[i];
    var key = p.name + "|" + p.value;
    if (!seen[key]) {
      seen[key] = true;
      result.push(p);
    }
  }
  return result;
}

/**
 * 构建评估指标列表
 */
function _buildMetrics(metricCandidates) {
  var seen = {};
  var result = [];
  for (var i = 0; i < metricCandidates.length; i++) {
    var mc = metricCandidates[i];
    if (!seen[mc.name]) {
      seen[mc.name] = true;
      result.push({
        name: mc.name,
        description: "",
        evidence: mc.evidence,
        section: mc.section || "",
        sentenceIndex: mc.sentenceIndex,
        confidence: mc.confidence,
        evidenceType: mc.evidenceType
      });
    }
  }
  return result;
}

/**
 * 构建数值结果列表
 */
function _buildNumericResults(metricCandidates) {
  var result = [];
  for (var i = 0; i < metricCandidates.length; i++) {
    var mc = metricCandidates[i];
    if (mc.value) {
      result.push({
        metric: mc.name,
        value: mc.value,
        unit: mc.unit || "",
        evidence: mc.evidence,
        section: mc.section || "",
        sentenceIndex: mc.sentenceIndex,
        confidence: mc.confidence,
        evidenceType: mc.evidenceType
      });
    }
  }
  return result;
}

/**
 * 提取讨论章节句子
 */
function _extractDiscussionSentences(sentences, sections) {
  var discussionSectionIndices = [];
  for (var i = 0; i < sections.length; i++) {
    var t = sections[i].title.toLowerCase();
    if (/讨论|discussion/.test(t)) {
      discussionSectionIndices.push(i);
    }
  }
  if (discussionSectionIndices.length === 0) return [];

  var results = [];
  for (var j = 0; j < sentences.length; j++) {
    var s = sentences[j];
    for (var d = 0; d < discussionSectionIndices.length; d++) {
      var sec = sections[discussionSectionIndices[d]];
      if (s.paragraphIndex >= sec.startParagraphIndex &&
          s.paragraphIndex <= sec.endParagraphIndex) {
        results.push({
          text: s.text,
          evidence: s.text,
          section: sec.title,
          sentenceIndex: j,
          confidence: "中",
          evidenceType: "原文直接提取"
        });
        break;
      }
    }
  }
  return results;
}

/**
 * 匹配技术术语
 * 改进：过滤单字关键词，优先展示完整术语
 */
function _matchTechnicalTerms(text, termCounts) {
  var technicalTerms = KB.technicalTerms || {};
  var matchedTerms = [];
  var prerequisiteMatches = [];

  // 首先匹配完整技术术语
  var terms = Object.keys(technicalTerms);
  var matchedTermSet = {};
  for (var i = 0; i < terms.length; i++) {
    var term = terms[i];
    var info = technicalTerms[term];
    var termRegex = new RegExp("\\b" + term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i");
    var matched = termRegex.test(text);

    if (matched) {
      matchedTermSet[term.toLowerCase()] = true;
      matchedTerms.push({
        term: term,
        definition: info.definition || "",
        prerequisites: info.prerequisites || [],
        matched: true,
        confidence: "中",
        evidenceType: "原文直接提取"
      });

      // 检查前置知识是否也在文本中出现
      var matchedPrereqs = [];
      for (var p = 0; p < (info.prerequisites || []).length; p++) {
        var prereq = info.prerequisites[p];
        var prereqRegex = new RegExp(prereq.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        if (prereqRegex.test(text)) {
          matchedPrereqs.push(prereq);
        }
      }

      if (matchedPrereqs.length > 0 || (info.prerequisites || []).length > 0) {
        prerequisiteMatches.push({
          term: term,
          prerequisites: info.prerequisites || [],
          matchedInText: matchedPrereqs
        });
      }
    }
  }

  // 过滤关键词：排除单字中文词和通用词
  var genericWords = {
    "本文": true, "方法": true, "模型": true, "结果": true, "实验": true, "研究": true,
    "提出": true, "使用": true, "进行": true, "分析": true, "基于": true, "通过": true,
    "能够": true, "可以": true, "为了": true, "以及": true, "对于": true, "这种": true,
    "从而": true, "同时": true, "因此": true, "然而": true, "首先": true, "然后": true,
    "最后": true, "其中": true, "由于": true, "即": true, "如": true, "在": true,
    "为": true, "是": true, "有": true, "中": true, "上": true, "下": true,
    "对": true, "与": true, "及": true, "或": true, "的": true, "了": true,
    "和": true, "等": true, "到": true, "从": true, "将": true, "被": true,
    "并": true, "也": true, "都": true, "还": true, "就": true, "但": true,
    "this": true, "the": true, "a": true, "an": true, "is": true, "are": true,
    "was": true, "were": true, "be": true, "been": true, "being": true,
    "have": true, "has": true, "had": true, "do": true, "does": true, "did": true,
    "will": true, "would": true, "could": true, "should": true, "may": true, "might": true,
    "must": true, "shall": true, "can": true, "need": true, "dare": true, "ought": true,
    "used": true, "using": true, "use": true, "we": true, "our": true, "us": true,
    "paper": true, "work": true, "study": true, "approach": true, "method": true,
    "model": true, "result": true, "experiment": true, "analysis": true, "based": true
  };

  // 收集关键词
  var keywords = [];
  var seenKeywords = {};
  var keywordCount = 0;

  // 首先添加匹配到的技术术语作为关键词
  for (var t = 0; t < matchedTerms.length && keywordCount < 20; t++) {
    var kw = matchedTerms[t].term;
    if (!seenKeywords[kw.toLowerCase()]) {
      seenKeywords[kw.toLowerCase()] = true;
      keywords.push({ term: kw, count: 10 }); // 技术术语给予较高权重
      keywordCount++;
    }
  }

  // 然后从词频统计中添加（过滤）
  termCounts.forEach(function (count, term) {
    if (keywordCount >= 20) return;
    
    // 跳过单字符中文词
    if (/^[\u4e00-\u9fa5]$/.test(term)) return;
    
    // 跳过纯停用词和通用词
    if (genericWords[term.toLowerCase()]) return;
    
    // 跳过已经是技术术语子串的词
    var isSubstring = false;
    for (var key in matchedTermSet) {
      if (key.indexOf(term.toLowerCase()) >= 0 && key !== term.toLowerCase()) {
        isSubstring = true;
        break;
      }
    }
    if (isSubstring) return;
    
    // 跳过已有的
    if (seenKeywords[term.toLowerCase()]) return;
    
    // 只保留2-8字符的中文词或2+字符的英文词
    var isChinese = /^[\u4e00-\u9fa5]+$/.test(term);
    if (isChinese && (term.length < 2 || term.length > 8)) return;
    if (!isChinese && term.length < 2) return;
    
    seenKeywords[term.toLowerCase()] = true;
    keywords.push({ term: term, count: count });
    keywordCount++;
  });

  return {
    keywords: keywords.slice(0, 20),
    technicalTerms: matchedTerms,
    prerequisiteMatches: prerequisiteMatches
  };
}

/**
 * 识别缺失信息
 */
function _identifyMissingInformation(sections, parameters, metrics, researchGoals, lang) {
  var missing = [];
  var sectionTitles = sections.map(function (s) { return s.title.toLowerCase(); });

  var hasAbstract = sectionTitles.some(function (t) { return /abstract|摘\s*要/.test(t); });
  var hasIntro = sectionTitles.some(function (t) { return /introduction|引\s*言/.test(t); });
  var hasMethod = sectionTitles.some(function (t) { return /method|方法/.test(t); });
  var hasExperiment = sectionTitles.some(function (t) { return /experiment|实验/.test(t); });
  var hasResult = sectionTitles.some(function (t) { return /result|结\s*果/.test(t); });
  var hasConclusion = sectionTitles.some(function (t) { return /conclusion|结\s*论/.test(t); });

  if (!hasAbstract) missing.push("未识别到摘要章节");
  if (!hasIntro) missing.push("未识别到引言章节");
  if (!hasMethod) missing.push("未识别到方法章节");
  if (!hasExperiment) missing.push("未识别到实验章节");
  if (!hasResult) missing.push("未识别到结果章节");
  if (!hasConclusion) missing.push("未识别到结论章节");

  if (researchGoals.length === 0) missing.push("未识别到明确的研究目标陈述");
  if (parameters.length === 0) missing.push("未识别到明确的超参数配置");
  if (metrics.length === 0) missing.push("未识别到明确的评估指标");

  return missing;
}

/**
 * 生成完整性说明
 */
function _generateCompletenessNotes(sections, paragraphs, sentences, lang) {
  var notes = [];
  if (sections.length < 3) {
    notes.push("识别到的章节数量较少（" + sections.length + "），论文结构可能不完整或章节标题未被标准模式匹配。");
  }
  if (sentences.length < 5) {
    notes.push("识别到的句子数量较少（" + sentences.length + "），分析结果可能不充分。");
  }

  // 检查是否有未识别章节
  var unidentifiedCount = 0;
  for (var i = 0; i < sections.length; i++) {
    if (sections[i].title === "未识别章节" || sections[i].title === "Unidentified Section") {
      unidentifiedCount++;
    }
  }
  if (unidentifiedCount > 0) {
    notes.push("有 " + unidentifiedCount + " 个章节未被标准模式匹配，归入未识别章节。");
  }

  return notes;
}

/**
 * 提取方法模块候选（优先从方法章节）
 * 收紧方法识别：普通"模型"句不自动归入方法
 */
function _extractMethodModules(sentences, sections, lang) {
  // 找到方法相关章节
  var methodSectionIndices = [];
  for (var i = 0; i < sections.length; i++) {
    var t = sections[i].title.toLowerCase();
    if (/方法|method|approach|framework|model\s+architecture|算法|模型结构|实现方法|methodology/.test(t)) {
      methodSectionIndices.push(i);
    }
  }

  // 强模式：明确的方法提出表达
  var strongPatterns = [
    /本文提出.*方法/, /we\s+propose/, /this\s+paper\s+proposes/,
    /我们提出/, /提出了一种/, /consists\s+of/, /composed\s+of/,
    /包含以下模块/, /架构如下/, /the\s+framework/,
    /首先.*然后/, /首先.*随后/, /包含.*模块/
  ];

  // 泛化词（单独出现不足以判定为方法句）
  var genericWords = /^模型$|^方法$|^使用$|^通过$|^based\s+on$|^model$|^method$/;

  var results = [];
  var seen = {};

  // 优先从方法章节提取
  for (var j = 0; j < sentences.length; j++) {
    var s = sentences[j];
    var inMethodSection = false;
    for (var m = 0; m < methodSectionIndices.length; m++) {
      var sec = sections[methodSectionIndices[m]];
      if (s.paragraphIndex >= sec.startParagraphIndex &&
          s.paragraphIndex <= sec.endParagraphIndex) {
        inMethodSection = true;
        break;
      }
    }

    // 检查是否匹配强模式
    var isStrong = false;
    for (var p = 0; p < strongPatterns.length; p++) {
      if (strongPatterns[p].test(s.text)) {
        isStrong = true;
        break;
      }
    }

    // 检查是否只有泛化词
    var onlyGeneric = genericWords.test(s.text.trim());

    // 方法章节内的句子，或强模式句子，可归入方法
    if ((inMethodSection || isStrong) && !onlyGeneric && !seen[s.text]) {
      seen[s.text] = true;
      results.push({
        text: s.text,
        evidence: s.text,
        section: s.section || "",
        sentenceIndex: j,
        confidence: inMethodSection ? "中" : "低",
        evidenceType: "规则推断"
      });
    }

    // 限制最多10条
    if (results.length >= 10) break;
  }

  return results;
}

/**
 * 提取方法顺序候选（优先从方法章节）
 */
function _extractSequenceCandidates(sentences, sections, lang) {
  // 找到方法相关章节
  var methodSectionIndices = [];
  for (var i = 0; i < sections.length; i++) {
    var t = sections[i].title.toLowerCase();
    if (/方法|method|approach|framework|算法|实现/.test(t)) {
      methodSectionIndices.push(i);
    }
  }

  var sequencePatterns = KB.sequencePatterns[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.sequencePatterns[altLang] || [];
  var allPatterns = sequencePatterns.concat(altPatterns);

  var results = [];
  var seen = {};

  for (var j = 0; j < sentences.length; j++) {
    var s = sentences[j];
    
    // 检查是否在方法章节
    var inMethodSection = false;
    for (var m = 0; m < methodSectionIndices.length; m++) {
      var sec = sections[methodSectionIndices[m]];
      if (s.paragraphIndex >= sec.startParagraphIndex &&
          s.paragraphIndex <= sec.endParagraphIndex) {
        inMethodSection = true;
        break;
      }
    }

    if (!inMethodSection) continue;

    // 匹配顺序词
    for (var k = 0; k < allPatterns.length; k++) {
      var pattern;
      try {
        pattern = new RegExp(allPatterns[k], "i");
      } catch (e) {
        continue;
      }
      if (pattern.test(s.text) && !seen[s.text]) {
        seen[s.text] = true;
        results.push({
          text: s.text,
          evidence: s.text,
          section: s.section || "",
          sentenceIndex: j,
          confidence: "中",
          evidenceType: "规则推断"
        });
        break;
      }
    }

    // 限制最多8条
    if (results.length >= 8) break;
  }

  return results;
}

/**
 * 提取局限性句子（优先从局限章节，过滤背景陈述）
 */
function _extractLimitationSentences(sentences, sections, lang) {
  // 找到局限相关章节
  var limitationSectionIndices = [];
  for (var i = 0; i < sections.length; i++) {
    var t = sections[i].title.toLowerCase();
    if (/局限|limitation|讨论|discussion|结论|conclusion|未来工作|future\s*work/.test(t)) {
      limitationSectionIndices.push(i);
    }
  }

  var limitationPatterns = KB.limitationPatterns[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.limitationPatterns[altLang] || [];
  var allPatterns = limitationPatterns.concat(altPatterns);

  // 排除模式：研究背景而非本文局限
  var backgroundPatterns = [
    /针对现有.*不足/, /针对.*问题/, /existing.*problem/,
    /现有方法.*不足/, /现有.*问题/, /current.*challenge/
  ];

  // 强局限模式：明确指本文局限
  var strongLimitationPatterns = [
    /本文方法.*局限/, /我们的方法.*受限于/, /当前模型.*无法/,
    /本文.*仍然/, /our\s+method.*limitation/, /our\s+model.*limited/,
    /remains\s+challenging/, /尚未.*验证/, /one\s+limitation/
  ];

  var results = [];
  var seen = {};

  for (var j = 0; j < sentences.length; j++) {
    var s = sentences[j];

    // 检查是否在局限章节
    var inLimitationSection = false;
    for (var m = 0; m < limitationSectionIndices.length; m++) {
      var sec = sections[limitationSectionIndices[m]];
      if (s.paragraphIndex >= sec.startParagraphIndex &&
          s.paragraphIndex <= sec.endParagraphIndex) {
        inLimitationSection = true;
        break;
      }
    }

    // 检查是否是背景陈述
    var isBackground = false;
    for (var b = 0; b < backgroundPatterns.length; b++) {
      if (backgroundPatterns[b].test(s.text)) {
        isBackground = true;
        break;
      }
    }

    // 局限章节内的句子（排除背景），或强局限模式
    if (isBackground) continue;

    var isStrongLimitation = false;
    for (var sl = 0; sl < strongLimitationPatterns.length; sl++) {
      if (strongLimitationPatterns[sl].test(s.text)) {
        isStrongLimitation = true;
        break;
      }
    }

    // 非局限章节的句子需要强模式才能进入
    if (!inLimitationSection && !isStrongLimitation) continue;

    // 匹配局限词
    var matched = false;
    for (var k = 0; k < allPatterns.length; k++) {
      var pattern;
      try {
        pattern = new RegExp(allPatterns[k], "i");
      } catch (e) {
        continue;
      }
      if (pattern.test(s.text)) {
        matched = true;
        break;
      }
    }

    if ((inLimitationSection || isStrongLimitation) && matched && !seen[s.text]) {
      seen[s.text] = true;
      results.push({
        text: s.text,
        evidence: s.text,
        section: s.section || "",
        sentenceIndex: j,
        confidence: inLimitationSection ? "中" : "低",
        evidenceType: "规则推断"
      });
    }
  }

  return results;
}

/**
 * 提取未来工作句子
 */
function _extractFutureWorkSentences(sentences, sections, lang) {
  // 找到未来工作相关章节
  var futureSectionIndices = [];
  for (var i = 0; i < sections.length; i++) {
    var t = sections[i].title.toLowerCase();
    if (/未来工作|future\s*work|结论|conclusion|讨论|discussion/.test(t)) {
      futureSectionIndices.push(i);
    }
  }

  var futurePatterns = KB.futureWorkPatterns[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.futureWorkPatterns[altLang] || [];
  var allPatterns = futurePatterns.concat(altPatterns);

  var results = [];
  var seen = {};

  for (var j = 0; j < sentences.length; j++) {
    var s = sentences[j];

    // 检查是否在未来工作章节
    var inFutureSection = false;
    for (var m = 0; m < futureSectionIndices.length; m++) {
      var sec = sections[futureSectionIndices[m]];
      if (s.paragraphIndex >= sec.startParagraphIndex &&
          s.paragraphIndex <= sec.endParagraphIndex) {
        inFutureSection = true;
        break;
      }
    }

    if (!inFutureSection) continue;

    // 匹配未来工作词
    for (var k = 0; k < allPatterns.length; k++) {
      var pattern;
      try {
        pattern = new RegExp(allPatterns[k], "i");
      } catch (e) {
        continue;
      }
      if (pattern.test(s.text) && !seen[s.text]) {
        seen[s.text] = true;
        results.push({
          text: s.text,
          evidence: s.text,
          section: s.section || "",
          sentenceIndex: j,
          confidence: "中",
          evidenceType: "规则推断"
        });
        break;
      }
    }
  }

  return results;
}
