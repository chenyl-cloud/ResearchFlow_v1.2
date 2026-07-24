/**
 * ResearchFlow 规则引擎
 *
 * 提供文本规范化、分句分章、分词、停用词过滤、
 * 模式匹配、参数/指标/局限性抽取等基础规则函数。
 *
 * 全局对象：Rules，无外部依赖（除 KB），无网络调用。
 * 编码：UTF-8
 */

var Rules = Rules || {};

// =========================================================================
// 1. normalizeText
// =========================================================================

/**
 * 规范化文本：修剪首尾空白、合并多余空白、移除控制字符，
 * 保留中文、英文、数字及常用标点。
 * @param {string} text
 * @returns {string}
 */
Rules.normalizeText = function (text) {
  if (!text) return "";
  // 移除控制字符（保留换行符 \n 和制表符 \t）
  var cleaned = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  // 合并连续空白（不含换行）为单个空格
  cleaned = cleaned.replace(/[^\S\n]+/g, " ");
  // 去除每行首尾空白
  cleaned = cleaned.replace(/^ +| +$/gm, "");
  // 合并连续换行为最多两个换行（保留段落分隔）
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n");
  // 修剪首尾空白
  cleaned = cleaned.trim();
  return cleaned;
};

// =========================================================================
// 2. detectLanguage
// =========================================================================

/**
 * 检测文本语言：统计 CJK 字符与 ASCII 字母数量，
 * 返回 "zh"、"en" 或 "mixed"。
 * @param {string} text
 * @returns {string}
 */
Rules.detectLanguage = function (text) {
  if (!text) return "en";
  var cjkCount = 0;
  var alphaCount = 0;
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    // CJK Unified Ideographs + CJK Extension A + common CJK ranges
    if ((code >= 0x4E00 && code <= 0x9FFF) ||
        (code >= 0x3400 && code <= 0x4DBF) ||
        (code >= 0x3000 && code <= 0x303F)) {
      cjkCount++;
    } else if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) {
      alphaCount++;
    }
  }
  if (cjkCount === 0 && alphaCount === 0) return "en";
  if (cjkCount === 0) return "en";
  if (alphaCount === 0) return "zh";
  var ratio = cjkCount / (cjkCount + alphaCount);
  if (ratio > 0.7) return "zh";
  if (ratio < 0.3) return "en";
  return "mixed";
};

// =========================================================================
// 3. splitParagraphs
// =========================================================================

/**
 * 按一个或多个空行将文本拆分为段落数组。
 * @param {string} text
 * @returns {string[]}
 */
Rules.splitParagraphs = function (text) {
  if (!text) return [];
  var paras = text.split(/\n\s*\n/);
  var result = [];
  for (var i = 0; i < paras.length; i++) {
    var p = paras[i].trim();
    if (p.length > 0) {
      result.push(p);
    }
  }
  return result;
};

// =========================================================================
// 4. splitSentences
// =========================================================================

/** 英文缩写列表，用于防止缩写后的点号被误判为句末 */
var _ABBREVIATIONS = [
  "dr", "prof", "mr", "mrs", "ms", "jr", "sr", "st",
  "etc", "eg", "ie", "vs", "fig", "eq", "al", "no",
  "vol", "pp", "cf", "approx", "dept", "est", "min", "max",
  "ref", "sec", "resp", "approx", "def", "var", "const"
];

/**
 * 将文本拆分为句子，处理中英文句末标点、缩写、小数、科学计数法等。
 * @param {string} text
 * @returns {Array<{text: string, startIndex: number, endIndex: number}>}
 */
Rules.splitSentences = function (text) {
  if (!text) return [];
  var sentences = [];
  var len = text.length;
  var start = 0;
  var i = 0;

  // 构建缩写正则
  var abbrRegex = new RegExp("\\b(" + _ABBREVIATIONS.join("|") + ")\\.$", "i");

  while (i < len) {
    var ch = text.charAt(i);

    // 检查是否是句末标点
    var isEndPunct = (ch === "。" || ch === "？" || ch === "！" || ch === "；");
    var isEnEndPunct = (ch === "." || ch === "?" || ch === "!" || ch === ";");

    if (isEndPunct || isEnEndPunct) {
      // 中文标点直接断句
      if (isEndPunct) {
        var endIdx = i + 1;
        var sent = text.substring(start, endIdx).trim();
        if (sent.length > 0) {
          sentences.push({ text: sent, startIndex: start, endIndex: endIdx });
        }
        start = endIdx;
        i = endIdx;
        continue;
      }

      // 英文标点需要额外判断
      if (ch === ".") {
        // 检查小数: 前面是数字，后面也是数字
        if (i > 0 && i + 1 < len) {
          var prevCh = text.charAt(i - 1);
          var nextCh = text.charAt(i + 1);
          if (/\d/.test(prevCh) && /\d/.test(nextCh)) {
            i++;
            continue;
          }
        }

        // 检查科学计数法: 如 1e-4, 3e-4 中的点号（小数部分）
        if (i > 0 && /\d/.test(text.charAt(i - 1))) {
          // 检查是否属于 a.b 形式的数字
          var lookAhead = i + 1;
          while (lookAhead < len && /[\deE\-+]/.test(text.charAt(lookAhead))) {
            lookAhead++;
          }
          var possibleNumber = text.substring(Math.max(0, i - 10), lookAhead);
          if (/\d\.\d([eE][\-+]?\d+)?/.test(possibleNumber)) {
            // 如果后面紧跟非空白字符（如单词），则是小数，不断句
            if (i + 1 < len && /\d/.test(text.charAt(i + 1))) {
              i++;
              continue;
            }
            // 检查后面是否是百分比
            if (i + 1 < len && text.charAt(i + 1) === "%") {
              i++;
              continue;
            }
          }
        }

        // 检查缩写: Dr. Prof. etc.
        var beforeDot = text.substring(Math.max(0, i - 10), i + 1);
        if (abbrRegex.test(beforeDot)) {
          i++;
          continue;
        }

        // 检查省略号
        if (i + 2 < len && text.charAt(i + 1) === "." && text.charAt(i + 2) === ".") {
          i += 3;
          continue;
        }

        // 正常英文句号断句
        var endIdx2 = i + 1;
        var sent2 = text.substring(start, endIdx2).trim();
        if (sent2.length > 0) {
          sentences.push({ text: sent2, startIndex: start, endIndex: endIdx2 });
        }
        start = endIdx2;
        i = endIdx2;
        continue;
      }

      // ? ! ; 英文断句
      if (ch === "?" || ch === "!") {
        var endIdx3 = i + 1;
        var sent3 = text.substring(start, endIdx3).trim();
        if (sent3.length > 0) {
          sentences.push({ text: sent3, startIndex: start, endIndex: endIdx3 });
        }
        start = endIdx3;
        i = endIdx3;
        continue;
      }

      if (ch === ";") {
        // 英文分号可以选择断句或不断句；这里选择断句
        var endIdx4 = i + 1;
        var sent4 = text.substring(start, endIdx4).trim();
        if (sent4.length > 0) {
          sentences.push({ text: sent4, startIndex: start, endIndex: endIdx4 });
        }
        start = endIdx4;
        i = endIdx4;
        continue;
      }
    }

    i++;
  }

  // 处理末尾无句末标点的文本
  if (start < len) {
    var lastSent = text.substring(start).trim();
    if (lastSent.length > 0) {
      sentences.push({ text: lastSent, startIndex: start, endIndex: len });
    }
  }

  return sentences;
};

// =========================================================================
// 5. detectSections
// =========================================================================

/**
 * 根据段落标题匹配 KB.sectionPatterns，将段落分到不同章节。
 * 未匹配的段落归入"文前内容"（第一章节之前）或"未识别章节"。
 * @param {string[]} paragraphs
 * @returns {Array<{title: string, startParagraphIndex: number, endParagraphIndex: number, content: string}>}
 */
Rules.detectSections = function (paragraphs) {
  if (!paragraphs || paragraphs.length === 0) return [];

  var lang = Rules.detectLanguage(paragraphs.join(" "));
  var patterns = KB.sectionPatterns[lang] || KB.sectionPatterns.en;
  // 也同时尝试另一种语言
  var altPatterns = lang === "zh" ? KB.sectionPatterns.en : KB.sectionPatterns.zh;

  var compiledPatterns = [];
  for (var pi = 0; pi < patterns.length; pi++) {
    compiledPatterns.push(new RegExp(patterns[pi], "i"));
  }
  for (var ai = 0; ai < altPatterns.length; ai++) {
    compiledPatterns.push(new RegExp(altPatterns[ai], "i"));
  }

  var unidentifiedTitle = (lang === "zh" || lang === "mixed") ? "未识别章节" : "Unidentified Section";
  var preambleTitle = (lang === "zh" || lang === "mixed") ? "文前内容" : "Preamble";
  var sections = [];
  var currentTitle = null;
  var currentStart = 0;
  var currentContent = [];
  var firstSectionFound = false;

  for (var i = 0; i < paragraphs.length; i++) {
    var para = paragraphs[i].trim();
    var matchedTitle = null;

    // 尝试匹配章节标题（通常短段落，且第一行匹配模式）
    var firstLine = para.split(/\n/)[0].trim();
    // 如果段落较短，可能是标题行本身
    var candidate = firstLine;
    if (para.length <= 30) {
      candidate = para;
    }

    for (var j = 0; j < compiledPatterns.length; j++) {
      if (compiledPatterns[j].test(candidate)) {
        matchedTitle = candidate;
        break;
      }
    }

    if (matchedTitle !== null) {
      // 第一个正式章节之前的"未识别章节"改名为"文前内容"
      if (!firstSectionFound && currentContent.length > 0) {
        sections.push({
          title: preambleTitle,
          startParagraphIndex: currentStart,
          endParagraphIndex: i - 1,
          content: currentContent.join("\n\n")
        });
      } else if (currentTitle !== null && (currentContent.length > 0 || i > 0)) {
        // 保存上一个章节
        sections.push({
          title: currentTitle,
          startParagraphIndex: currentStart,
          endParagraphIndex: i - 1,
          content: currentContent.join("\n\n")
        });
      }
      currentTitle = matchedTitle;
      currentStart = i;
      currentContent = [para];
      firstSectionFound = true;
    } else {
      currentContent.push(para);
    }
  }

  // 最后一个章节
  if (currentContent.length > 0) {
    // 如果从未找到正式章节，用"未识别章节"
    var finalTitle = currentTitle || unidentifiedTitle;
    // 但如果全部内容都没有正式章节，改名为"文前内容"
    if (!firstSectionFound) {
      finalTitle = preambleTitle;
    }
    sections.push({
      title: finalTitle,
      startParagraphIndex: currentStart,
      endParagraphIndex: paragraphs.length - 1,
      content: currentContent.join("\n\n")
    });
  }

  return sections;
};

// =========================================================================
// 6. tokenizeChinese
// =========================================================================

/**
 * 简易中文分词：bigram + unigram。
 * @param {string} text
 * @returns {string[]}
 */
Rules.tokenizeChinese = function (text) {
  if (!text) return [];
  var tokens = [];
  // 提取连续中文字符段
  var cjkSegments = text.match(/[\u4E00-\u9FFF\u3400-\u4DBF]+/g) || [];
  for (var i = 0; i < cjkSegments.length; i++) {
    var seg = cjkSegments[i];
    // bigram
    for (var j = 0; j < seg.length - 1; j++) {
      tokens.push(seg.charAt(j) + seg.charAt(j + 1));
    }
    // unigram
    for (var k = 0; k < seg.length; k++) {
      tokens.push(seg.charAt(k));
    }
  }
  return tokens;
};

// =========================================================================
// 7. tokenizeEnglish
// =========================================================================

/**
 * 英文分词：按空白和标点切分，转小写。
 * @param {string} text
 * @returns {string[]}
 */
Rules.tokenizeEnglish = function (text) {
  if (!text) return [];
  var tokens = text.toLowerCase().split(/[^a-z0-9\-]+/);
  var result = [];
  for (var i = 0; i < tokens.length; i++) {
    if (tokens[i].length > 0) {
      result.push(tokens[i]);
    }
  }
  return result;
};

// =========================================================================
// 8. removeStopwords
// =========================================================================

/**
 * 过滤停用词。
 * @param {string[]} tokens
 * @param {string} lang - "zh" 或 "en"
 * @returns {string[]}
 */
Rules.removeStopwords = function (tokens, lang) {
  if (!tokens) return [];
  var stopList = (lang === "zh") ? (KB.stopwords.zh || []) : (KB.stopwords.en || []);
  var stopSet = {};
  for (var i = 0; i < stopList.length; i++) {
    stopSet[stopList[i]] = true;
  }
  // 同时加载两种停用词
  var altList = (lang === "zh") ? (KB.stopwords.en || []) : (KB.stopwords.zh || []);
  for (var j = 0; j < altList.length; j++) {
    stopSet[altList[j]] = true;
  }
  var result = [];
  for (var k = 0; k < tokens.length; k++) {
    if (!stopSet[tokens[k]]) {
      result.push(tokens[k]);
    }
  }
  return result;
};

// =========================================================================
// 9. countTerms
// =========================================================================

/**
 * 统计词频，返回按频率降序排列的 Map。
 * @param {string[]} tokens
 * @returns {Map}
 */
Rules.countTerms = function (tokens) {
  var map = new Map();
  if (!tokens) return map;
  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i];
    if (map.has(t)) {
      map.set(t, map.get(t) + 1);
    } else {
      map.set(t, 1);
    }
  }
  // 按频率降序排序
  var sorted = new Map();
  var entries = [];
  map.forEach(function (count, term) {
    entries.push([term, count]);
  });
  entries.sort(function (a, b) { return b[1] - a[1]; });
  for (var j = 0; j < entries.length; j++) {
    sorted.set(entries[j][0], entries[j][1]);
  }
  return sorted;
};

// =========================================================================
// 10. findPatternMatches
// =========================================================================

/**
 * 在句子列表中查找模式匹配。
 * @param {Array<{text: string}>} sentences
 * @param {{zh: string[], en: string[]}} patterns
 * @param {string} lang
 * @returns {Array<{sentence: string, sentenceIndex: number, matchedPattern: string, section: string}>}
 */
Rules.findPatternMatches = function (sentences, patterns, lang) {
  if (!sentences || !patterns) return [];
  var patternList = patterns[lang] || [];
  // 同时搜索另一种语言
  var altLang = (lang === "zh") ? "en" : "zh";
  var altList = patterns[altLang] || [];
  var allPatterns = patternList.concat(altList);

  var compiled = [];
  for (var p = 0; p < allPatterns.length; p++) {
    try {
      compiled.push({ regex: new RegExp(allPatterns[p], "i"), pattern: allPatterns[p] });
    } catch (e) {
      // 跳过无效正则
    }
  }

  var results = [];
  for (var i = 0; i < sentences.length; i++) {
    var sent = sentences[i].text || sentences[i];
    var section = sentences[i].section || "";
    for (var j = 0; j < compiled.length; j++) {
      if (compiled[j].regex.test(sent)) {
        results.push({
          sentence: sent,
          sentenceIndex: i,
          matchedPattern: compiled[j].pattern,
          section: section
        });
        break; // 每个句子只匹配第一个模式
      }
    }
  }
  return results;
};

// =========================================================================
// 11. extractNumbersAndUnits
// =========================================================================

/**
 * 提取文本中的数值与单位。
 * 支持：0.001, 1e-4, 95.3%, 256×256, 7B, 10M, 64 GB, 100 epochs, 3e-4
 * @param {string} text
 * @returns {Array<{value: string, unit: string, rawText: string, context: string}>}
 */
Rules.extractNumbersAndUnits = function (text) {
  if (!text) return [];
  var results = [];

  // 数值+可选单位匹配模式
  // 匹配：数字（含小数、科学计数法） + 可选的 ×数字 + 可选的% + 可选的单位
  var numUnitRegex = /(\d+\.?\d*(?:[eE][\-+]?\d+)?)\s*(?:×\s*(\d+))?\s*(%|[KMGT]?B(?:yte)?s?|[KMGT]?b(?:it)?s?|[KMGT](?!\w)|GB|MB|KB|TB|fps|Hz|kHz|MHz|GHz|ms|epochs?|steps?|layers?|dims?|param\w*|channels?)?/gi;

  var match;
  while ((match = numUnitRegex.exec(text)) !== null) {
    var value = match[1] || "";
    var multiplier = match[2] || "";
    var unit = match[3] || "";
    var rawText = match[0].trim();

    if (multiplier) {
      rawText = value + "×" + multiplier;
      unit = unit || "";
    }

    // 获取上下文：前后各30个字符
    var idx = match.index;
    var ctxStart = Math.max(0, idx - 30);
    var ctxEnd = Math.min(text.length, idx + rawText.length + 30);
    var context = text.substring(ctxStart, ctxEnd);

    if (value.length > 0) {
      results.push({
        value: multiplier ? value + "×" + multiplier : value,
        unit: unit,
        rawText: rawText,
        context: context
      });
    }
  }

  return results;
};

// =========================================================================
// 12. extractParameterCandidates
// =========================================================================

/**
 * 从句子中提取参数候选。
 * 改进：参数名称与邻近数值配对，而非整句第一个数字。
 * @param {Array<{text: string}>} sentences
 * @param {string} lang
 * @returns {Array<{name: string, value: string, unit: string, evidence: string, sentenceIndex: number, confidence: string, evidenceType: string}>}
 */
Rules.extractParameterCandidates = function (sentences, lang) {
  if (!sentences) return [];
  var paramPatterns = KB.parameterNames[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.parameterNames[altLang] || [];
  var allPatterns = paramPatterns.concat(altPatterns);

  // 数值正则（无 g 标志，仅用于 match/one-shot exec）
  var NUM_RE = /(\d+\.?\d*(?:[eE][\-+]?\d+)?)\s*(%|[KMGT]?B|GB|MB|KB|TB|epochs?|steps?|layers?|dims?|channels?|fps|Hz|kHz|MHz|GHz|ms)?/i;
  // 连接符：检查参数名和数值之间是否包含连接符
  var CONNECTOR_RE = /(?:=|:|：|为|是|设置为|设为|is|was|of|set to|set at)/i;

  // 防御性上限
  var MAX_PARAMS_PER_SENTENCE = 32;
  var MAX_DOC_PARAMS = 200;
  var AFTER_WINDOW = 120;
  var BEFORE_WINDOW = 40;

  var results = [];

  for (var si = 0; si < sentences.length; si++) {
    if (results.length >= MAX_DOC_PARAMS) break;
    var sent = sentences[si].text || sentences[si];
    var sLen = sent.length;

    // -----------------------------------------------------------------
    // 步骤 1：一次性找出所有参数名称匹配，记录 {name, start, end}
    // -----------------------------------------------------------------
    var paramHits = [];
    var paramCount = 0;
    var seenPositions = {};  // 按 start+end 去重

    for (var pi = 0; pi < allPatterns.length; pi++) {
      var p = allPatterns[pi];
      var re;
      try {
        re = new RegExp(p.pattern, "gi");  // 加 g 标志
      } catch (e) {
        continue;
      }
      var m;
      var guard = 0;
      while ((m = re.exec(sent)) !== null) {
        guard++;
        if (guard > MAX_PARAMS_PER_SENTENCE) break;
        // 零长度匹配防护
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        var posKey = m.index + "_" + (m.index + m[0].length);
        if (seenPositions[posKey]) continue;
        seenPositions[posKey] = true;
        paramHits.push({
          name: p.label,
          canonicalName: p.canonicalName || p.label,
          start: m.index,
          end: m.index + m[0].length
        });
        // exec 会在 g 模式下自动推进 lastIndex
      }
    }

    if (paramHits.length === 0) continue;

    // 按 start 升序排序
    paramHits.sort(function (a, b) { return a.start - b.start; });

    // -----------------------------------------------------------------
    // 步骤 2：一次性找出所有数值匹配，记录 {value, unit, start, end}
    // -----------------------------------------------------------------
    var numHits = [];
    var numRe = new RegExp(NUM_RE.source, "gi");
    var nm;
    var numGuard = 0;
    while ((nm = numRe.exec(sent)) !== null) {
      numGuard++;
      if (numGuard > 200) break;
      if (nm[0].length === 0) {
        numRe.lastIndex++;
        continue;
      }
      numHits.push({
        value: nm[1] || "",
        unit: nm[2] || "",
        start: nm.index,
        end: nm.index + nm[0].length
      });
    }

    // -----------------------------------------------------------------
    // 步骤 3：对每个参数，在其后/前窗口内找最近数值
    // -----------------------------------------------------------------
    var usedNumIndices = {};  // 已绑定的数值索引

    for (var hi = 0; hi < paramHits.length; hi++) {
      if (results.length >= MAX_DOC_PARAMS) break;
      var ph = paramHits[hi];
      var value = "";
      var unit = "";
      var lowConfidence = false;

      // 确定后搜索边界：到下一个参数名 start，或 AFTER_WINDOW
      var nextParamStart = (hi + 1 < paramHits.length)
        ? paramHits[hi + 1].start
        : sLen;
      var afterLimit = Math.min(ph.end + AFTER_WINDOW, nextParamStart);

      // 在参数名后窗口内找第一个未被占用的数值
      for (var ni = 0; ni < numHits.length; ni++) {
        if (usedNumIndices[ni]) continue;
        var nh = numHits[ni];
        // 数值必须在参数名后、且在后窗口内
        if (nh.start >= ph.end && nh.end <= afterLimit) {
          // 检查参数名和数值之间是否有连接符
          var between = sent.substring(ph.end, nh.start);
          if (CONNECTOR_RE.test(between) || between.trim().length <= 3) {
            value = nh.value;
            unit = nh.unit;
            usedNumIndices[ni] = true;
            break;
          }
        }
      }

      // 回退：参数名前窗口（低置信度）
      if (!value) {
        var beforeStart = Math.max(0, ph.start - BEFORE_WINDOW);
        for (var ni2 = numHits.length - 1; ni2 >= 0; ni2--) {
          if (usedNumIndices[ni2]) continue;
          var nh2 = numHits[ni2];
          // 用 start 判断：数值开始位置在参数名之前即可
          // （end 可能包含单位文本如 "epochs"，会超过参数名 start）
          if (nh2.start < ph.start && nh2.start >= beforeStart) {
            value = nh2.value;
            unit = nh2.unit;
            usedNumIndices[ni2] = true;
            lowConfidence = true;
            break;
          }
        }
      }

      var evidenceType = value ? "原文直接提取" : "规则推断";
      var confidence = value
        ? (lowConfidence ? "低" : "高")
        : "信息不足";

      results.push({
        name: ph.name,
        canonicalName: ph.canonicalName,
        value: value,
        unit: unit,
        evidence: sent,
        sentenceIndex: si,
        confidence: confidence,
        evidenceType: evidenceType
      });
    }
  }

  // -----------------------------------------------------------------
  // 步骤 4：按 canonicalName + evidence 去重，保留最优候选
  // 优先级：有值 > 无值；置信度高 > 低
  // -----------------------------------------------------------------
  var bestByKey = {};
  for (var k = 0; k < results.length; k++) {
    var r = results[k];
    var key = r.canonicalName + "|" + r.evidence;
    var existing = bestByKey[key];
    if (!existing) {
      bestByKey[key] = r;
      continue;
    }
    // 有值优先于无值
    if (r.value && !existing.value) {
      bestByKey[key] = r;
      continue;
    }
    // 都有值时，置信度高的优先
    if (r.value && existing.value) {
      if (r.confidence === "高" && existing.confidence !== "高") {
        bestByKey[key] = r;
      }
      // 同置信度保留先出现的（距离更近的先匹配）
      continue;
    }
    // 都无值时保留先出现的
  }

  var deduped = [];
  for (var dk in bestByKey) {
    if (bestByKey.hasOwnProperty(dk)) {
      deduped.push(bestByKey[dk]);
    }
  }

  return deduped;
};

// =========================================================================
// 13. extractMetricCandidates
// =========================================================================

/**
 * 从句子中提取评估指标候选。
 * 改进：指标名称与邻近数值配对，而非整句第一个数字。
 * @param {Array<{text: string}>} sentences
 * @param {string} lang
 * @returns {Array<{name: string, value: string, unit: string, evidence: string, sentenceIndex: number, confidence: string, evidenceType: string}>}
 */
Rules.extractMetricCandidates = function (sentences, lang) {
  if (!sentences) return [];
  var metricPatterns = KB.metricNames[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.metricNames[altLang] || [];
  var allPatterns = metricPatterns.concat(altPatterns);

  // 数值正则
  var NUM_RE = /(\d+\.?\d*(?:[eE][\-+]?\d+)?)\s*(%|dB|倍)?/i;
  // 连接符：检查指标名和数值之间是否包含连接符
  var CONNECTOR_RE = /(?:=|:|：|为|是|达到|提升至|降至|of|is|was|at|reached|improved to|reduced to)/i;

  // 防御性上限
  var MAX_METRICS_PER_SENTENCE = 32;
  var MAX_DOC_METRICS = 200;
  var AFTER_WINDOW = 120;
  var BEFORE_WINDOW = 40;

  var results = [];

  for (var si = 0; si < sentences.length; si++) {
    if (results.length >= MAX_DOC_METRICS) break;
    var sent = sentences[si].text || sentences[si];
    var sLen = sent.length;

    // -----------------------------------------------------------------
    // 步骤 1：一次性找出所有指标名称匹配
    // -----------------------------------------------------------------
    var metricHits = [];
    var seenPositions = {};  // 按 start+end 去重

    for (var mi = 0; mi < allPatterns.length; mi++) {
      var p = allPatterns[mi];
      var re;
      try {
        re = new RegExp(p.pattern, "gi");  // 加 g 标志
      } catch (e) {
        continue;
      }
      var m;
      var guard = 0;
      while ((m = re.exec(sent)) !== null) {
        guard++;
        if (guard > MAX_METRICS_PER_SENTENCE) break;
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        var posKey = m.index + "_" + (m.index + m[0].length);
        if (seenPositions[posKey]) continue;
        seenPositions[posKey] = true;
        metricHits.push({
          name: p.label,
          start: m.index,
          end: m.index + m[0].length
        });
      }
    }

    if (metricHits.length === 0) continue;

    // 按 start 升序排序
    metricHits.sort(function (a, b) { return a.start - b.start; });

    // -----------------------------------------------------------------
    // 步骤 2：一次性找出所有数值匹配
    // -----------------------------------------------------------------
    var numHits = [];
    var numRe = new RegExp(NUM_RE.source, "gi");
    var nm;
    var numGuard = 0;
    while ((nm = numRe.exec(sent)) !== null) {
      numGuard++;
      if (numGuard > 200) break;
      if (nm[0].length === 0) {
        numRe.lastIndex++;
        continue;
      }
      numHits.push({
        value: nm[1] || "",
        unit: nm[2] || "",
        start: nm.index,
        end: nm.index + nm[0].length
      });
    }

    // -----------------------------------------------------------------
    // 步骤 3：对每个指标，在其后/前窗口内找最近数值
    // -----------------------------------------------------------------
    var usedNumIndices = {};

    for (var hi = 0; hi < metricHits.length; hi++) {
      if (results.length >= MAX_DOC_METRICS) break;
      var mh = metricHits[hi];
      var value = "";
      var unit = "";

      var nextMetricStart = (hi + 1 < metricHits.length)
        ? metricHits[hi + 1].start
        : sLen;
      var afterLimit = Math.min(mh.end + AFTER_WINDOW, nextMetricStart);

      // 在指标名后窗口内找第一个未被占用的数值
      for (var ni = 0; ni < numHits.length; ni++) {
        if (usedNumIndices[ni]) continue;
        var nh = numHits[ni];
        if (nh.start >= mh.end && nh.end <= afterLimit) {
          var between = sent.substring(mh.end, nh.start);
          if (CONNECTOR_RE.test(between) || between.trim().length <= 3) {
            value = nh.value;
            unit = nh.unit;
            usedNumIndices[ni] = true;
            break;
          }
        }
      }

      // 回退：指标名前窗口（低置信度）
      var lowConfidence = false;
      if (!value) {
        var beforeStart = Math.max(0, mh.start - BEFORE_WINDOW);
        for (var ni2 = numHits.length - 1; ni2 >= 0; ni2--) {
          if (usedNumIndices[ni2]) continue;
          var nh2 = numHits[ni2];
          if (nh2.start < mh.start && nh2.start >= beforeStart) {
            value = nh2.value;
            unit = nh2.unit;
            usedNumIndices[ni2] = true;
            lowConfidence = true;
            break;
          }
        }
      }

      var evidenceType = value ? "原文直接提取" : "规则推断";
      var confidence = value
        ? (lowConfidence ? "低" : "高")
        : "信息不足";

      results.push({
        name: mh.name,
        value: value,
        unit: unit,
        evidence: sent,
        sentenceIndex: si,
        confidence: confidence,
        evidenceType: evidenceType
      });
    }
  }

  // -----------------------------------------------------------------
  // 步骤 4：去重
  // -----------------------------------------------------------------
  var seen = {};
  var deduped = [];
  for (var k = 0; k < results.length; k++) {
    var key = results[k].name + "|" + results[k].value + "|" + results[k].evidence;
    if (!seen[key]) {
      seen[key] = true;
      deduped.push(results[k]);
    }
  }

  return deduped;
};

// =========================================================================
// 14. extractLimitationCandidates
// =========================================================================

/**
 * 从句子中提取局限性候选。
 * @param {Array<{text: string}>} sentences
 * @param {string} lang
 * @returns {Array<{text: string, evidence: string, sentenceIndex: number, confidence: string, evidenceType: string}>}
 */
Rules.extractLimitationCandidates = function (sentences, lang) {
  if (!sentences) return [];
  var patterns = KB.limitationPatterns[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.limitationPatterns[altLang] || [];
  var allPatterns = patterns.concat(altPatterns);

  var compiled = [];
  for (var p = 0; p < allPatterns.length; p++) {
    try {
      compiled.push({ regex: new RegExp(allPatterns[p], "i"), pattern: allPatterns[p] });
    } catch (e) {
      // skip
    }
  }

  var results = [];
  for (var i = 0; i < sentences.length; i++) {
    var sent = sentences[i].text || sentences[i];
    for (var j = 0; j < compiled.length; j++) {
      if (compiled[j].regex.test(sent)) {
        results.push({
          text: sent,
          evidence: sent,
          sentenceIndex: i,
          confidence: "中",
          evidenceType: "原文直接提取"
        });
        break;
      }
    }
  }
  return results;
};

// =========================================================================
// 15. extractFutureWorkCandidates
// =========================================================================

/**
 * 从句子中提取未来工作候选。
 * @param {Array<{text: string}>} sentences
 * @param {string} lang
 * @returns {Array<{text: string, evidence: string, sentenceIndex: number, confidence: string, evidenceType: string}>}
 */
Rules.extractFutureWorkCandidates = function (sentences, lang) {
  if (!sentences) return [];
  var patterns = KB.futureWorkPatterns[lang] || [];
  var altLang = (lang === "zh") ? "en" : "zh";
  var altPatterns = KB.futureWorkPatterns[altLang] || [];
  var allPatterns = patterns.concat(altPatterns);

  var compiled = [];
  for (var p = 0; p < allPatterns.length; p++) {
    try {
      compiled.push({ regex: new RegExp(allPatterns[p], "i"), pattern: allPatterns[p] });
    } catch (e) {
      // skip
    }
  }

  var results = [];
  for (var i = 0; i < sentences.length; i++) {
    var sent = sentences[i].text || sentences[i];
    for (var j = 0; j < compiled.length; j++) {
      if (compiled[j].regex.test(sent)) {
        results.push({
          text: sent,
          evidence: sent,
          sentenceIndex: i,
          confidence: "中",
          evidenceType: "原文直接提取"
        });
        break;
      }
    }
  }
  return results;
};

// =========================================================================
// 16. calculateConfidence
// =========================================================================

/**
 * 计算置信度。
 * @param {string} evidenceType - "原文直接提取" | "规则推断" | "通用建议" | "信息不足" | "需人工核验"
 * @param {boolean} hasDirectEvidence
 * @param {string} patternStrength - "strong" | "weak" | 其他
 * @returns {string} - "高" | "中" | "低" | "信息不足"
 */
Rules.calculateConfidence = function (evidenceType, hasDirectEvidence, patternStrength) {
  if (evidenceType === "原文直接提取" && hasDirectEvidence) return "高";
  if (evidenceType === "原文直接提取") return "中";
  if (evidenceType === "规则推断" && patternStrength === "strong") return "中";
  if (evidenceType === "规则推断") return "低";
  return "信息不足";
};

// =========================================================================
// 17. createEvidenceRecord
// =========================================================================

/**
 * 创建标准化证据记录。
 * @param {string} text
 * @param {string} sourceSentence
 * @param {string} section
 * @param {number} paragraphIndex
 * @param {number} sentenceIndex
 * @param {string} confidence
 * @param {string} confidenceReason
 * @param {string} evidenceType
 * @returns {object}
 */
Rules.createEvidenceRecord = function (text, sourceSentence, section, paragraphIndex, sentenceIndex, confidence, confidenceReason, evidenceType) {
  var validTypes = {
    "原文直接提取": true,
    "规则推断": true,
    "通用建议": true,
    "信息不足": true,
    "需人工核验": true
  };
  if (!validTypes[evidenceType]) {
    evidenceType = "需人工核验";
  }
  return {
    text: text || "",
    sourceSentence: sourceSentence || "",
    section: section || "",
    paragraphIndex: paragraphIndex != null ? paragraphIndex : -1,
    sentenceIndex: sentenceIndex != null ? sentenceIndex : -1,
    confidence: confidence || "信息不足",
    confidenceReason: confidenceReason || "",
    evidenceType: evidenceType
  };
};
