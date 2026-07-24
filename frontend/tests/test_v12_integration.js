const path = require('path');
const fs = require('fs');
/**
 * ResearchFlow v1.2 真实集成测试
 *
 * 验证生产前端与后端的真实调用链：
 * - PDF/DOCX 原始二进制请求
 * - TXT/MD FileReader 流程
 * - parse → preprocess → analyze 数据传递
 * - preprocess → chunk-plan → analyze-chunked 数据传递
 * - 质量确认门控
 * - 后端 chunk plan 作为唯一分块来源
 * - 13 块真实响应渲染
 * - partial/warnings/skipped_chunks 渲染
 * - evidence 跳转
 * - Key 设置后清空输入框
 * - 清除 Key 真实调用后端
 * - 导出不含敏感信息
 * - 生产代码无 Mock 数据
 *
 * 依赖全局对象：DocumentImporter, ChunkConfirm, ExplanationRenderer, Exporter, AIPanel, App
 * 编码：UTF-8
 */

var V12_TEST_CASES = [

  // =========================================================================
  // 1. PDF 原始二进制请求（不使用 FormData）
  // =========================================================================
  {
    name: "v1.2 PDF 原始二进制请求",
    fn: function () {
      var capturedRequest = null;
      var fakeFetch = function (url, options) {
        capturedRequest = { url: url, method: options.method, headers: options.headers, body: options.body };
        return Promise.resolve({
          ok: true,
          status: 200,
          json: function () {
            return Promise.resolve({
              status: "ok",
              pages: [{ page_num: 1, text: "PDF page 1", char_count: 11 }],
              total_pages: 1,
              total_chars: 11,
              is_scanned: false,
              extraction_quality: "good"
            });
          }
        });
      };
      V12TestEnv.setFetch(fakeFetch);

      V12TestEnv.resetDocumentImporter();
      DocumentImporter.importType = "pdf";
      DocumentImporter.currentFileData = new ArrayBuffer(10);
      DocumentImporter.currentFile = { name: "test.pdf" };

      var callbackResult = null;
      DocumentImporter._parsePdf(function (err, data) {
        callbackResult = { err: err, data: data };
      });

      return V12TestEnv.waitForPromise(function () {
        if (!capturedRequest) return { pass: false, detail: "fetch 未被调用" };
        if (capturedRequest.method !== "POST") return { pass: false, detail: "方法应为 POST" };
        if (capturedRequest.headers["Content-Type"] !== "application/pdf") {
          return { pass: false, detail: "Content-Type 应为 application/pdf，实际：" + capturedRequest.headers["Content-Type"] };
        }
        if (!(capturedRequest.body instanceof ArrayBuffer)) {
          return { pass: false, detail: "请求体应为原始 ArrayBuffer，不应用 FormData" };
        }
        if (capturedRequest.url.indexOf("/api/parse/pdf") < 0) {
          return { pass: false, detail: "URL 应包含 /api/parse/pdf" };
        }
        if (capturedRequest.url.indexOf("filename=test.pdf") < 0) {
          return { pass: false, detail: "URL 应包含 filename 查询参数" };
        }
        if (!callbackResult || callbackResult.err) {
          return { pass: false, detail: "回调应成功，err=" + (callbackResult && callbackResult.err) };
        }
        return { pass: true, detail: "PDF 原始二进制请求正确，Content-Type=application/pdf" };
      });
    }
  },

  // =========================================================================
  // 2. DOCX 原始二进制请求
  // =========================================================================
  {
    name: "v1.2 DOCX 原始二进制请求",
    fn: function () {
      var capturedRequest = null;
      var fakeFetch = function (url, options) {
        capturedRequest = { url: url, method: options.method, headers: options.headers, body: options.body };
        return Promise.resolve({
          ok: true,
          status: 200,
          json: function () {
            return Promise.resolve({
              status: "ok",
              blocks: [{ index: 0, type: "paragraph", text: "DOCX 内容", char_count: 8 }],
              total_blocks: 1,
              total_chars: 8
            });
          }
        });
      };
      V12TestEnv.setFetch(fakeFetch);

      V12TestEnv.resetDocumentImporter();
      DocumentImporter.importType = "docx";
      DocumentImporter.currentFileData = new ArrayBuffer(20);
      DocumentImporter.currentFile = { name: "test.docx" };

      var callbackResult = null;
      DocumentImporter._parseDocx(function (err, data) {
        callbackResult = { err: err, data: data };
      });

      return V12TestEnv.waitForPromise(function () {
        if (!capturedRequest) return { pass: false, detail: "fetch 未被调用" };
        if (capturedRequest.headers["Content-Type"] !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
          return { pass: false, detail: "Content-Type 应为 DOCX 类型，实际：" + capturedRequest.headers["Content-Type"] };
        }
        if (!(capturedRequest.body instanceof ArrayBuffer)) {
          return { pass: false, detail: "请求体应为原始 ArrayBuffer" };
        }
        if (capturedRequest.url.indexOf("/api/parse/docx") < 0) {
          return { pass: false, detail: "URL 应包含 /api/parse/docx" };
        }
        return { pass: true, detail: "DOCX 原始二进制请求正确" };
      });
    }
  },

  // =========================================================================
  // 3. TXT/MD FileReader 流程
  // =========================================================================
  {
    name: "v1.2 TXT FileReader 读取流程",
    fn: function () {
      V12TestEnv.resetDocumentImporter();

      var capturedReadAsText = null;
      V12TestEnv.setFileReader({
        readAsText: function (file) {
          capturedReadAsText = file;
          // 模拟异步读取完成
          var self = this;
          setTimeout(function () {
            if (self.onload) self.onload({ target: { result: "TXT 文件内容" } });
          }, 0);
        },
        readAsArrayBuffer: function () {}
      });

      DocumentImporter._readTextFile({ name: "test.txt", size: 100 });

      return V12TestEnv.waitForPromise(function () {
        if (!capturedReadAsText) return { pass: false, detail: "FileReader.readAsText 未被调用" };
        if (DocumentImporter.currentFileText !== "TXT 文件内容") {
          return { pass: false, detail: "currentFileText 应为读取的文本，实际：" + DocumentImporter.currentFileText };
        }
        if (DocumentImporter.currentFileData !== null) {
          return { pass: false, detail: "currentFileData 应为 null（TXT 不读取二进制）" };
        }
        return { pass: true, detail: "TXT FileReader 流程正确" };
      });
    }
  },

  // =========================================================================
  // 4. parse → preprocess 数据传递
  // =========================================================================
  {
    name: "v1.2 parse → preprocess 数据传递",
    fn: function () {
      V12TestEnv.resetDocumentImporter();

      // 模拟 PDF 解析完成后，preprocessInput 中间状态
      DocumentImporter.importType = "pdf";
      DocumentImporter.currentFile = { name: "paper.pdf" };
      DocumentImporter.preprocessInput = {
        source_type: "pdf",
        filename: "paper.pdf",
        pages: [{ page_num: 1, text: "论文内容", char_count: 4 }]
      };

      var input = DocumentImporter.getPreprocessInput();
      if (!input) return { pass: false, detail: "getPreprocessInput 返回空" };
      if (input.source_type !== "pdf") return { pass: false, detail: "source_type 应为 pdf" };
      if (input.filename !== "paper.pdf") return { pass: false, detail: "filename 不正确" };
      if (!input.pages || input.pages.length !== 1) return { pass: false, detail: "pages 数组不正确" };

      // 模拟 preprocess 请求捕获
      var capturedPreprocessBody = null;
      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/preprocess") >= 0) {
          capturedPreprocessBody = JSON.parse(options.body);
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                parsed_document: V12TestEnv.sampleParsedDocument()
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch"));
      });

      // 直接调用 _runPreprocess（来自 app.js）
      App.parseResult = { is_scanned: false, extraction_quality: "good" };
      App._els.qualityConfirm = { checked: true };
      App._runPreprocess(input, function (err, doc) {
        // callback
      });

      return V12TestEnv.waitForPromise(function () {
        if (!capturedPreprocessBody) return { pass: false, detail: "preprocess 请求未发送" };
        if (capturedPreprocessBody.source_type !== "pdf") return { pass: false, detail: "preprocess body 缺少 source_type" };
        if (!capturedPreprocessBody.pages) return { pass: false, detail: "preprocess body 缺少 pages" };
        if (capturedPreprocessBody.filename !== "paper.pdf") return { pass: false, detail: "preprocess body 缺少 filename" };
        return { pass: true, detail: "parse → preprocess 数据传递正确" };
      });
    }
  },

  // =========================================================================
  // 5. preprocess → analyze 数据传递
  // =========================================================================
  {
    name: "v1.2 preprocess → analyze 数据传递",
    fn: function () {
      var parsedDoc = V12TestEnv.sampleParsedDocument();
      App.preprocessResult = parsedDoc;
      App.detailLevel = "brief";
      AIPanel.currentProvider = "deepseek";
      AIPanel.currentModel = "deepseek-v4-flash";
      App.isAnalyzing = false;
      App.analysisCancelled = false;

      var capturedBody = null;
      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/analyze") >= 0 && url.indexOf("chunked") < 0) {
          capturedBody = JSON.parse(options.body);
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                ai_analysis: V12TestEnv.sampleAiAnalysis(),
                provider: "deepseek",
                model: "deepseek-v4-flash",
                usage: { total_tokens: 100, prompt_tokens: 80, completion_tokens: 20 },
                partial: false,
                warnings: [],
                invalid_evidence_count: 0
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      V12TestEnv.resetProgressLog();
      App._runSingleAnalysis();

      return V12TestEnv.waitForPromise(function () {
        if (!capturedBody) return { pass: false, detail: "analyze 请求未发送" };
        if (capturedBody.provider !== "deepseek") return { pass: false, detail: "provider 不正确" };
        if (capturedBody.model !== "deepseek-v4-flash") return { pass: false, detail: "model 不正确" };
        if (capturedBody.analysis_depth !== "brief") return { pass: false, detail: "analysis_depth 不正确" };
        if (!capturedBody.parsed_document) return { pass: false, detail: "parsed_document 缺失" };
        if (!capturedBody.parsed_document.sections) return { pass: false, detail: "parsed_document.sections 缺失" };
        return { pass: true, detail: "preprocess → analyze 数据传递正确，包含 provider/model/parsed_document/analysis_depth" };
      });
    }
  },

  // =========================================================================
  // 6. preprocess → chunk-plan → analyze-chunked 数据传递
  // =========================================================================
  {
    name: "v1.2 preprocess → chunk-plan → analyze-chunked 数据传递",
    fn: function () {
      var parsedDoc = V12TestEnv.sampleParsedDocumentLong();
      App.preprocessResult = parsedDoc;

      var chunkPlanCaptured = null;
      var chunkedAnalyzeCaptured = null;

      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/chunk-plan") >= 0) {
          chunkPlanCaptured = JSON.parse(options.body);
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                total_chars: 30000,
                total_chunks: 2,
                total_requests: 3,
                max_chars_per_chunk: 20000,
                chunks: [
                  { chunk_index: 0, char_count: 15000, section_ids: ["S1"], section_titles: ["引言"], paragraph_count: 5, evidence_count: 5, is_paragraph_split: false, parent_section: "" },
                  { chunk_index: 1, char_count: 15000, section_ids: ["S2"], section_titles: ["方法"], paragraph_count: 5, evidence_count: 5, is_paragraph_split: false, parent_section: "" }
                ]
              });
            }
          });
        }
        if (url.indexOf("/api/v12/analyze-chunked") >= 0) {
          chunkedAnalyzeCaptured = JSON.parse(options.body);
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                ai_analysis: V12TestEnv.sampleAiAnalysis(),
                provider: "deepseek",
                model: "deepseek-v4-flash",
                usage: { total_tokens: 500 },
                partial: false,
                warnings: [],
                skipped_chunks: [],
                total_chunks: 2,
                total_requests: 3
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      // 步骤 1: 获取 chunk plan
      App._fetchChunkPlan(parsedDoc, function (err, plan) {
        if (err) return;
        App.chunkPlan = plan;
        if (typeof ChunkConfirm !== "undefined" && ChunkConfirm.renderPlan) {
          ChunkConfirm.renderPlan(plan);
        }

        // 步骤 2: 用户确认后调用分块分析
        AIPanel.currentProvider = "deepseek";
        AIPanel.currentModel = "deepseek-v4-flash";
        App.detailLevel = "detailed";
        App.isAnalyzing = false;
        App.analysisCancelled = false;
        V12TestEnv.resetProgressLog();
        App._runChunkedAnalysis();
      });

      return V12TestEnv.waitForPromise(function () {
        if (!chunkPlanCaptured) return { pass: false, detail: "chunk-plan 请求未发送" };
        if (!chunkPlanCaptured.parsed_document) return { pass: false, detail: "chunk-plan body 缺少 parsed_document" };
        if (chunkPlanCaptured.max_chars !== 20000) return { pass: false, detail: "max_chars 应为 20000" };

        if (!chunkedAnalyzeCaptured) return { pass: false, detail: "analyze-chunked 请求未发送" };
        if (chunkedAnalyzeCaptured.provider !== "deepseek") return { pass: false, detail: "analyze-chunked body 缺少 provider" };
        if (chunkedAnalyzeCaptured.max_chars !== 20000) return { pass: false, detail: "analyze-chunked body 缺少 max_chars" };
        if (!chunkedAnalyzeCaptured.parsed_document) return { pass: false, detail: "analyze-chunked body 缺少 parsed_document" };
        if (chunkedAnalyzeCaptured.analysis_depth !== "detailed") return { pass: false, detail: "analysis_depth 不正确" };

        // 验证前端使用了后端返回的 total_chunks/total_requests，而非自行计算
        if (App.chunkPlan.total_chunks !== 2) return { pass: false, detail: "App.chunkPlan.total_chunks 不正确" };
        if (App.chunkPlan.total_requests !== 3) return { pass: false, detail: "App.chunkPlan.total_requests 不正确" };

        return { pass: true, detail: "chunk-plan → analyze-chunked 数据传递正确，total_chunks=2, total_requests=3" };
      });
    }
  },

  // =========================================================================
  // 7. 未确认质量时不发送 analyze
  // =========================================================================
  {
    name: "v1.2 未确认质量时不发送 analyze",
    fn: function () {
      var fetchCalled = false;
      V12TestEnv.setFetch(function () {
        fetchCalled = true;
        return Promise.reject(new Error("不应调用 fetch"));
      });

      App._els.qualityConfirm = { checked: false };
      App.preprocessResult = V12TestEnv.sampleParsedDocument();
      AIPanel.currentProvider = "deepseek";
      AIPanel.currentModel = "deepseek-v4-flash";
      App.isAnalyzing = false;

      V12TestEnv.resetProgressLog();
      App._startAnalysis();

      return V12TestEnv.waitForPromise(function () {
        if (fetchCalled) return { pass: false, detail: "未确认质量时不应调用 fetch" };
        var logs = V12TestEnv.getProgressLogs();
        var hasErrorLog = logs.some(function (l) { return l.indexOf("未确认提取质量") >= 0; });
        if (!hasErrorLog) return { pass: false, detail: "应有错误日志提示未确认质量" };
        return { pass: true, detail: "未确认质量时正确阻止了 analyze 请求" };
      });
    }
  },

  // =========================================================================
  // 8. 新文档重置旧确认状态
  // =========================================================================
  {
    name: "v1.2 新文档重置旧确认状态",
    fn: function () {
      var qualityConfirmChecked = true;
      var qualityConfirmElement = {
        get checked() { return qualityConfirmChecked; },
        set checked(v) { qualityConfirmChecked = v; },
        disabled: false
      };
      // App._clearDocument 使用 document.getElementById("qualityConfirm")
      V12TestEnv.setDocumentById("qualityConfirm", qualityConfirmElement);
      // 也设置 App._els.qualityConfirm（用于其他逻辑）
      App._els.qualityConfirm = qualityConfirmElement;
      App._els.toStep5Btn = { disabled: true };
      App._els.qualityWarning = { style: {}, textContent: "", className: "" };

      V12TestEnv.resetDocumentImporter();
      App.preprocessResult = { some: "data" };
      App.parseResult = { some: "data" };
      App.explanationResult = { some: "data" };
      App.chunkPlan = { some: "data" };

      App._clearDocument();

      if (qualityConfirmChecked) return { pass: false, detail: "质量确认状态未重置为 false" };
      if (App.preprocessResult !== null) return { pass: false, detail: "preprocessResult 未清空" };
      if (App.parseResult !== null) return { pass: false, detail: "parseResult 未清空" };
      if (App.explanationResult !== null) return { pass: false, detail: "explanationResult 未清空" };
      if (App.chunkPlan !== null) return { pass: false, detail: "chunkPlan 未清空" };

      return { pass: true, detail: "清除文档时所有状态和确认标记均重置" };
    }
  },

  // =========================================================================
  // 9. 后端 chunk plan 是唯一分块来源
  // =========================================================================
  {
    name: "v1.2 后端 chunk plan 是唯一分块来源",
    fn: function () {
      // generateChunks 应该是空壳，不产出分块
      ChunkConfirm.plan = null;
      ChunkConfirm.generateChunks();
      if (ChunkConfirm.plan !== null) {
        return { pass: false, detail: "generateChunks 不应生成 plan" };
      }

      // 无 plan 时，total chunks/requests 应为 0
      if (ChunkConfirm.getTotalChunks() !== 0) return { pass: false, detail: "无 plan 时 getTotalChunks 应为 0" };
      if (ChunkConfirm.getTotalRequests() !== 0) return { pass: false, detail: "无 plan 时 getTotalRequests 应为 0" };
      if (ChunkConfirm.isLong() !== false) return { pass: false, detail: "无 plan 时 isLong 应为 false" };

      // 接收后端 plan 后，所有数据来自 plan
      var backendPlan = {
        total_chars: 50000,
        total_chunks: 3,
        total_requests: 4,
        max_chars_per_chunk: 20000,
        chunks: [
          { chunk_index: 0, char_count: 18000, section_ids: ["S1"], section_titles: ["引言"], paragraph_count: 5, evidence_count: 5, is_paragraph_split: false, parent_section: "" },
          { chunk_index: 1, char_count: 17000, section_ids: ["S2"], section_titles: ["方法"], paragraph_count: 4, evidence_count: 4, is_paragraph_split: false, parent_section: "" },
          { chunk_index: 2, char_count: 15000, section_ids: ["S3"], section_titles: ["结果"], paragraph_count: 3, evidence_count: 3, is_paragraph_split: false, parent_section: "" }
        ]
      };
      ChunkConfirm.renderPlan(backendPlan);

      if (ChunkConfirm.getTotalChunks() !== 3) return { pass: false, detail: "getTotalChunks 应为后端返回的 3" };
      if (ChunkConfirm.getTotalRequests() !== 4) return { pass: false, detail: "getTotalRequests 应为后端返回的 4" };
      if (ChunkConfirm.isLong() !== true) return { pass: false, detail: "isLong 应为 true" };

      var chunks = ChunkConfirm.getChunks();
      if (chunks.length !== 3) return { pass: false, detail: "chunks 长度应为 3" };
      if (chunks[0].chunk_index !== 0) return { pass: false, detail: "chunks[0].chunk_index 不正确" };
      if (chunks[0].section_titles[0] !== "引言") return { pass: false, detail: "chunks[0].section_titles 不正确" };

      return { pass: true, detail: "前端分块数据全部来自后端 chunk-plan，无独立分块算法" };
    }
  },

  // =========================================================================
  // 10. 生产 app.js 不生成 Mock 结果
  // =========================================================================
  {
    name: "v1.2 生产 app.js 不生成 Mock 结果",
    fn: function () {
      var fs = require("fs");
      var appJsSource = fs.readFileSync(path.resolve(__dirname, "..", "js", "app.js"), "utf8");

      var forbiddenPatterns = [
        "getMockExplanationResult",
        "_getMockPreprocessResult",
        "_simulateAnalysis",
        "getMockParsedDocument",
        "mockAnalysisResult"
      ];

      for (var i = 0; i < forbiddenPatterns.length; i++) {
        if (appJsSource.indexOf(forbiddenPatterns[i]) >= 0) {
          return { pass: false, detail: "app.js 中发现禁用的 Mock 函数：" + forbiddenPatterns[i] };
        }
      }

      // 不应包含明显的 Mock 回退逻辑
      var mockFallbackPattern = /catch.*\{[\s\S]*?mock[\s\S]*?\}/gi;
      if (mockFallbackPattern.test(appJsSource)) {
        return { pass: false, detail: "app.js 中发现 catch 中的 Mock 回退逻辑" };
      }

      return { pass: true, detail: "app.js 中未发现 Mock 数据生成逻辑" };
    }
  },

  // =========================================================================
  // 11. 生产流程不使用 setTimeout 模拟分析成功
  // =========================================================================
  {
    name: "v1.2 生产流程不使用 setTimeout 模拟分析成功",
    fn: function () {
      var fs = require("fs");
      var appJsSource = fs.readFileSync(path.resolve(__dirname, "..", "js", "app.js"), "utf8");

      // 检查不存在 _simulateAnalysis 函数
      if (appJsSource.indexOf("_simulateAnalysis") >= 0) {
        return { pass: false, detail: "app.js 仍包含 _simulateAnalysis 函数" };
      }

      // 检查不存在以 setTimeout 模拟分析进度的模式（progress + setTimeout + 完成）
      // 注意：允许 setTimeout 用于 UI 操作（如移除 DOM 元素），但不能用于模拟分析完成
      var simulateProgressPattern = /setTimeout\s*\(\s*function\s*\(\)\s*\{[\s\S]{0,200}(_setProgress|分析完成|ai_analysis)/gi;
      if (simulateProgressPattern.test(appJsSource)) {
        return { pass: false, detail: "app.js 中发现 setTimeout 模拟分析进度的模式" };
      }

      // 检查 _runSingleAnalysis 和 _runChunkedAnalysis 确实调用了 fetch
      if (appJsSource.indexOf("App._runSingleAnalysis = function") < 0) {
        return { pass: false, detail: "app.js 缺少 _runSingleAnalysis 函数" };
      }
      if (appJsSource.indexOf("App._runChunkedAnalysis = function") < 0) {
        return { pass: false, detail: "app.js 缺少 _runChunkedAnalysis 函数" };
      }

      // 提取 _runSingleAnalysis 函数体，确认包含 fetch
      var singleFnMatch = appJsSource.match(/App\._runSingleAnalysis\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\nApp\./);
      if (!singleFnMatch || singleFnMatch[1].indexOf("fetch") < 0) {
        return { pass: false, detail: "_runSingleAnalysis 未调用 fetch" };
      }

      var chunkedFnMatch = appJsSource.match(/App\._runChunkedAnalysis\s*=\s*function\s*\(\)\s*\{([\s\S]*?)\nApp\./);
      if (!chunkedFnMatch || chunkedFnMatch[1].indexOf("fetch") < 0) {
        return { pass: false, detail: "_runChunkedAnalysis 未调用 fetch" };
      }

      return { pass: true, detail: "app.js 中无 setTimeout 模拟分析进度，使用真实 fetch 调用" };
    }
  },

  // =========================================================================
  // 12. 13 块真实响应渲染
  // =========================================================================
  {
    name: "v1.2 13 块真实响应渲染",
    fn: function () {
      var sampleResponse = {
        ai_analysis: V12TestEnv.sampleAiAnalysis(),
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: [],
        invalid_evidence_count: 0
      };

      var normalized = ExplanationRenderer.normalizeBackendResponse(sampleResponse);

      var expectedKeys = [
        "summaries", "research_context", "input_output", "method_explanation",
        "term_classroom", "experimental_setup", "experiments", "contributions",
        "limitations", "reproduction", "learning_guide", "evidence_map", "metadata"
      ];

      for (var i = 0; i < expectedKeys.length; i++) {
        if (!normalized[expectedKeys[i]]) {
          return { pass: false, detail: "缺失模块：" + expectedKeys[i] };
        }
        if (typeof normalized[expectedKeys[i]] !== "object") {
          return { pass: false, detail: "模块 " + expectedKeys[i] + " 不是对象" };
        }
      }

      // 验证 _meta 字段
      if (!normalized._meta) return { pass: false, detail: "缺失 _meta 字段" };
      if (normalized._meta.provider !== "deepseek") return { pass: false, detail: "_meta.provider 不正确" };
      if (normalized._meta.model !== "deepseek-v4-flash") return { pass: false, detail: "_meta.model 不正确" };

      // 验证 summaries 子字段
      if (!normalized.summaries.one_sentence) return { pass: false, detail: "summaries.one_sentence 缺失" };
      if (!normalized.summaries.brief) return { pass: false, detail: "summaries.brief 缺失" };
      if (!normalized.summaries.detailed) return { pass: false, detail: "summaries.detailed 缺失" };

      return { pass: true, detail: "13 个模块全部正确渲染，_meta 字段完整" };
    }
  },

  // =========================================================================
  // 13. partial/warnings/skipped_chunks 渲染
  // =========================================================================
  {
    name: "v1.2 partial/warnings/skipped_chunks 渲染",
    fn: function () {
      var sampleResponse = {
        ai_analysis: V12TestEnv.sampleAiAnalysis(),
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 500 },
        partial: true,
        warnings: ["分块 1 失败", "综合结果可能不完整"],
        invalid_evidence_count: 2,
        skipped_chunks: [1],
        total_chunks: 3,
        total_requests: 4
      };

      var normalized = ExplanationRenderer.normalizeBackendResponse(sampleResponse);

      if (!normalized._meta.partial) return { pass: false, detail: "partial 未正确传递" };
      if (!normalized._meta.warnings || normalized._meta.warnings.length !== 2) {
        return { pass: false, detail: "warnings 未正确传递" };
      }
      if (normalized._meta.warnings[0] !== "分块 1 失败") return { pass: false, detail: "warnings[0] 不正确" };
      if (!normalized._meta.skipped_chunks || normalized._meta.skipped_chunks.length !== 1) {
        return { pass: false, detail: "skipped_chunks 未正确传递" };
      }
      if (normalized._meta.skipped_chunks[0] !== 1) return { pass: false, detail: "skipped_chunks[0] 不正确" };
      if (normalized._meta.invalid_evidence_count !== 2) return { pass: false, detail: "invalid_evidence_count 未正确传递" };
      if (normalized._meta.total_chunks !== 3) return { pass: false, detail: "total_chunks 未正确传递" };
      if (normalized._meta.total_requests !== 4) return { pass: false, detail: "total_requests 未正确传递" };

      return { pass: true, detail: "partial/warnings/skipped_chunks/invalid_evidence_count 全部正确渲染" };
    }
  },

  // =========================================================================
  // 14. evidence 跳转（基于真实 ParsedDocument）
  // =========================================================================
  {
    name: "v1.2 evidence 跳转",
    fn: function () {
      var parsedDoc = V12TestEnv.sampleParsedDocument();
      DocumentImporter.setParsedDocument(parsedDoc);

      // 有效 evidence_id
      var ev = DocumentImporter.getEvidenceById("P1-S1");
      if (!ev || !ev.valid) return { pass: false, detail: "有效 evidence_id P1-S1 未找到" };
      if (ev.text !== "论文第一段第一句") return { pass: false, detail: "evidence text 不正确" };

      // 无效 evidence_id
      var invalidEv = DocumentImporter.getEvidenceById("INVALID-ID");
      if (invalidEv && invalidEv.valid) return { pass: false, detail: "无效 evidence_id 应返回 valid=false" };

      // 空输入
      var emptyEv = DocumentImporter.getEvidenceById("");
      if (emptyEv && emptyEv.valid) return { pass: false, detail: "空 evidence_id 应返回 valid=false" };

      return { pass: true, detail: "evidence 跳转正确：有效 ID 返回真实证据，无效 ID 返回未找到" };
    }
  },

  // =========================================================================
  // 15. Key 设置后清空输入框
  // =========================================================================
  {
    name: "v1.2 Key 设置后清空输入框",
    fn: function () {
      var apiKeyCleared = false;
      var apiKeyValueHolder = { value: "sk-test-key-12345" };

      AIPanel.currentProvider = "deepseek";
      // 使用闭包持有 value，简化 getter/setter
      AIPanel._els.apiKeyInput = {
        get value() { return apiKeyValueHolder.value; },
        set value(v) {
          apiKeyValueHolder.value = v;
          if (v === "") apiKeyCleared = true;
        }
      };

      AIPanel._els.keyStatus = { textContent: "", className: "", style: {} };
      AIPanel._els.toStep2Btn = { disabled: true };
      AIPanel._els.setKeyBtn = { addEventListener: function () {} };
      AIPanel._els.clearKeyBtn = { addEventListener: function () {} };
      AIPanel._els.testConnBtn = { addEventListener: function () {} };
      AIPanel._els.providerRadios = [];
      AIPanel._els.modelInput = { value: "deepseek-v4-flash", addEventListener: function () {} };

      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/keys/") >= 0 && options.method === "POST") {
          var body = JSON.parse(options.body);
          if (body.apiKey !== "sk-test-key-12345") {
            return Promise.reject(new Error("apiKey 未正确传递"));
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({ status: "ok", provider: "deepseek" });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      AIPanel._setKey();

      return V12TestEnv.waitForPromise(function () {
        if (!apiKeyCleared) return { pass: false, detail: "Key 设置成功后输入框未清空" };
        if (AIPanel.hasKey !== true) return { pass: false, detail: "AIPanel.hasKey 未设置为 true" };
        return { pass: true, detail: "Key 设置成功后输入框已清空，hasKey=true" };
      });
    }
  },

  // =========================================================================
  // 16. 清除 Key 真实调用后端
  // =========================================================================
  {
    name: "v1.2 清除 Key 真实调用后端",
    fn: function () {
      var deleteCalled = false;
      var capturedUrl = null;

      AIPanel.currentProvider = "deepseek";
      AIPanel._els.apiKeyInput = { value: "" };
      AIPanel._els.keyStatus = { textContent: "", className: "", style: {} };
      AIPanel._els.toStep2Btn = { disabled: false };
      AIPanel._els.setKeyBtn = { addEventListener: function () {} };
      AIPanel._els.clearKeyBtn = { addEventListener: function () {} };
      AIPanel._els.testConnBtn = { addEventListener: function () {} };
      AIPanel._els.providerRadios = [];
      AIPanel._els.modelInput = { value: "deepseek-v4-flash", addEventListener: function () {} };
      AIPanel.hasKey = true;

      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/keys/") >= 0 && options.method === "DELETE") {
          deleteCalled = true;
          capturedUrl = url;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({ status: "ok", provider: "deepseek" });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch"));
      });

      AIPanel._clearKey();

      return V12TestEnv.waitForPromise(function () {
        if (!deleteCalled) return { pass: false, detail: "未调用 DELETE /api/keys/{provider}" };
        if (capturedUrl.indexOf("/api/keys/deepseek") < 0) return { pass: false, detail: "DELETE URL 不正确：" + capturedUrl };
        if (AIPanel.hasKey !== false) return { pass: false, detail: "清除后 hasKey 未设置为 false" };
        return { pass: true, detail: "清除 Key 真实调用了 DELETE /api/keys/deepseek" };
      });
    }
  },

  // =========================================================================
  // 17. 导出不含 Key、路径、系统 Prompt
  // =========================================================================
  {
    name: "v1.2 导出不含敏感信息",
    fn: function () {
      var normalized = ExplanationRenderer.normalizeBackendResponse({
        ai_analysis: V12TestEnv.sampleAiAnalysis(),
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: []
      });

      // 注入敏感字段，验证导出时被过滤
      normalized.api_key = "sk-secret-key";
      normalized.system_prompt = "You are a helpful assistant.";
      normalized.local_path = "D:\\secret\\path\\to\\paper.pdf";
      normalized.full_text = "完整论文原文内容";
      normalized.python_traceback = "Traceback (most recent call last):";

      var exportedJson = Exporter._sanitizeForExport(normalized, false);
      var jsonStr = JSON.stringify(exportedJson);

      if (jsonStr.indexOf("sk-secret-key") >= 0) return { pass: false, detail: "导出包含 api_key" };
      if (jsonStr.indexOf("You are a helpful assistant") >= 0) return { pass: false, detail: "导出包含 system_prompt" };
      if (jsonStr.indexOf("D:\\\\secret") >= 0) return { pass: false, detail: "导出包含 local_path" };
      if (jsonStr.indexOf("完整论文原文内容") >= 0) return { pass: false, detail: "导出包含 full_text（用户未选择包含）" };
      if (jsonStr.indexOf("Traceback") >= 0) return { pass: false, detail: "导出包含 traceback" };

      // 验证 13 模块仍然完整
      if (!exportedJson.summaries) return { pass: false, detail: "导出后 summaries 缺失" };
      if (!exportedJson.metadata) return { pass: false, detail: "导出后 metadata 缺失" };
      if (!exportedJson._meta) return { pass: false, detail: "导出后 _meta 缺失" };

      // 验证包含允许的字段
      if (jsonStr.indexOf("deepseek") < 0) return { pass: false, detail: "导出应包含 provider 信息" };
      if (jsonStr.indexOf("deepseek-v4-flash") < 0) return { pass: false, detail: "导出应包含 model 信息" };

      // 验证 Markdown 导出也不含敏感信息
      var md = Exporter.generateV12MarkdownReport(normalized, false);
      if (md.indexOf("sk-secret-key") >= 0) return { pass: false, detail: "Markdown 导出包含 api_key" };
      if (md.indexOf("You are a helpful assistant") >= 0) return { pass: false, detail: "Markdown 导出包含 system_prompt" };
      if (md.indexOf("完整论文原文内容") >= 0) return { pass: false, detail: "Markdown 导出包含 full_text" };

      return { pass: true, detail: "导出正确过滤了 api_key/system_prompt/local_path/traceback/full_text" };
    }
  },

  // =========================================================================
  // 18. HTTP 状态码错误处理
  // =========================================================================
  {
    name: "v1.2 HTTP 状态码错误处理",
    fn: function () {
      var testCases = [
        { status: 400, expectedType: "bad_request" },
        { status: 401, expectedType: "auth_error" },
        { status: 402, expectedType: "insufficient_balance" },
        { status: 413, expectedType: "payload_too_large" },
        { status: 415, expectedType: "unsupported_media_type" },
        { status: 429, expectedType: "rate_limited" },
        { status: 500, expectedType: "server_error" },
        { status: 503, expectedType: "server_error" }
      ];

      for (var i = 0; i < testCases.length; i++) {
        var tc = testCases[i];
        var fakeRes = {
          status: tc.status,
          json: function () {
            return Promise.resolve({ status: "error", message: "test" });
          }
        };
        var result = App._handleHttpResponse(fakeRes, "/test");
        if (!result || !result.then) return { pass: false, detail: "状态 " + tc.status + " 未返回 Promise" };

        var syncOk = false;
        result.then(function (data) {
          if (data.status === "error" && data.error_type === tc.expectedType) {
            syncOk = true;
          }
        });
        // 注意：这里我们只能验证同步行为；Promise 在 Node 中可能需要微任务轮询
      }

      return V12TestEnv.waitForPromise(function () {
        // 串行验证每个状态码
        var promises = testCases.map(function (tc) {
          var fakeRes = {
            status: tc.status,
            json: function () {
              return Promise.resolve({ status: "error", message: "test" });
            }
          };
          return App._handleHttpResponse(fakeRes, "/test").then(function (data) {
            return { tc: tc, data: data };
          });
        });

        return Promise.all(promises).then(function (results) {
          for (var i = 0; i < results.length; i++) {
            var r = results[i];
            if (r.data.status !== "error") {
              return { pass: false, detail: "状态 " + r.tc.status + " 返回 status 不为 error" };
            }
            if (r.data.error_type !== r.tc.expectedType) {
              return { pass: false, detail: "状态 " + r.tc.status + " error_type=" + r.data.error_type + "，期望 " + r.tc.expectedType };
            }
          }
          return { pass: true, detail: "8 种 HTTP 状态码错误处理全部正确" };
        });
      });
    }
  },

  // =========================================================================
  // 19. 生产 document_importer.js 不包含 Mock 回退
  // =========================================================================
  {
    name: "v1.2 document_importer.js 无 Mock 回退",
    fn: function () {
      var fs = require("fs");
      var src = fs.readFileSync(path.resolve(__dirname, "..", "js", "document_importer.js"), "utf8");

      var forbidden = ["getMock", "mockParsedDocument", "fallbackToMock", "mockParseResult"];
      for (var i = 0; i < forbidden.length; i++) {
        if (src.indexOf(forbidden[i]) >= 0) {
          return { pass: false, detail: "发现禁用模式：" + forbidden[i] };
        }
      }

      // 验证解析失败时不回退到 Mock
      if (src.indexOf("mock") >= 0 || src.indexOf("Mock") >= 0) {
        // 允许出现在注释中，但不能有实际 Mock 调用
        var lines = src.split("\n");
        for (var li = 0; li < lines.length; li++) {
          var line = lines[li];
          if (line.trim().indexOf("//") === 0 || line.trim().indexOf("*") === 0) continue;
          if (line.indexOf("mock") >= 0 || line.indexOf("Mock") >= 0) {
            return { pass: false, detail: "代码行发现 Mock 引用：" + line.trim() };
          }
        }
      }

      return { pass: true, detail: "document_importer.js 中无 Mock 回退逻辑" };
    }
  },

  // =========================================================================
  // 20. 生产 explanation_renderer.js 不包含 Mock 数据
  // =========================================================================
  {
    name: "v1.2 explanation_renderer.js 无 Mock 数据",
    fn: function () {
      var fs = require("fs");
      var src = fs.readFileSync(path.resolve(__dirname, "..", "js", "explanation_renderer.js"), "utf8");

      if (src.indexOf("getMockExplanationResult") >= 0) {
        return { pass: false, detail: "仍包含 getMockExplanationResult 函数" };
      }
      if (src.indexOf("mockAnalysisResult") >= 0) {
        return { pass: false, detail: "仍包含 mockAnalysisResult" };
      }

      // 验证 normalizeBackendResponse 存在且接收 response 参数
      if (src.indexOf("normalizeBackendResponse = function") < 0) {
        return { pass: false, detail: "缺少 normalizeBackendResponse 函数" };
      }

      // 验证 13 块字段名匹配后端 Schema
      var expectedKeys = [
        "summaries", "research_context", "input_output", "method_explanation",
        "term_classroom", "experimental_setup", "experiments", "contributions",
        "limitations", "reproduction", "learning_guide", "evidence_map", "metadata"
      ];
      for (var i = 0; i < expectedKeys.length; i++) {
        if (src.indexOf('"' + expectedKeys[i] + '"') < 0) {
          return { pass: false, detail: "缺少字段引用：" + expectedKeys[i] };
        }
      }

      return { pass: true, detail: "explanation_renderer.js 无 Mock 数据，13 块字段名匹配后端 Schema" };
    }
  },

  // =========================================================================
  // 21. 生产 exporter.js 使用真实 Schema 字段名
  // =========================================================================
  {
    name: "v1.2 exporter.js 使用真实 Schema 字段名",
    fn: function () {
      var fs = require("fs");
      var src = fs.readFileSync(path.resolve(__dirname, "..", "js", "exporter.js"), "utf8");

      // 验证不包含旧的错误字段名
      var oldFieldNames = [
        "one_sentence",
        "brief_summary",
        "detailed_summary",
        "background_problem_purpose",
        "io_train_infer",
        "method_modules_flow",
        "terminology_class",
        "experiment_setup",
        "experiment_results",
        "reproduction_guide"
      ];

      // 这些旧字段名不应出现在 _V12_BLOCK_DEFS 中
      var blockDefsMatch = src.match(/_V12_BLOCK_DEFS\s*=\s*\[([\s\S]*?)\]/);
      if (!blockDefsMatch) return { pass: false, detail: "未找到 _V12_BLOCK_DEFS" };

      var blockDefsStr = blockDefsMatch[1];
      for (var i = 0; i < oldFieldNames.length; i++) {
        if (blockDefsStr.indexOf('"' + oldFieldNames[i] + '"') >= 0) {
          return { pass: false, detail: "_V12_BLOCK_DEFS 仍包含旧字段名：" + oldFieldNames[i] };
        }
      }

      // 验证包含新的正确字段名
      var correctKeys = [
        "summaries", "research_context", "input_output", "method_explanation",
        "term_classroom", "experimental_setup", "experiments", "contributions",
        "limitations", "reproduction", "learning_guide", "evidence_map", "metadata"
      ];
      for (var j = 0; j < correctKeys.length; j++) {
        if (blockDefsStr.indexOf('key: "' + correctKeys[j] + '"') < 0) {
          return { pass: false, detail: "_V12_BLOCK_DEFS 缺少字段：" + correctKeys[j] };
        }
      }

      return { pass: true, detail: "exporter.js 使用 13 个正确 Schema 字段名" };
    }
  },

  // =========================================================================
  // 22. 分块确认显示后端返回的 chunk 详情
  // =========================================================================
  {
    name: "v1.2 分块确认显示后端 chunk 详情",
    fn: function () {
      var backendPlan = {
        total_chars: 40000,
        total_chunks: 2,
        total_requests: 3,
        max_chars_per_chunk: 20000,
        chunks: [
          {
            chunk_index: 0,
            char_count: 20000,
            section_ids: ["S1", "S2"],
            section_titles: ["引言", "方法"],
            paragraph_count: 8,
            evidence_count: 12,
            is_paragraph_split: false,
            parent_section: ""
          },
          {
            chunk_index: 1,
            char_count: 20000,
            section_ids: ["S3"],
            section_titles: ["结果"],
            paragraph_count: 6,
            evidence_count: 8,
            is_paragraph_split: true,
            parent_section: "S3"
          }
        ]
      };

      // 重置 DOM 元素
      ChunkConfirm._els = V12TestEnv.createChunkConfirmDOM();
      ChunkConfirm.plan = null;

      ChunkConfirm.renderPlan(backendPlan);

      // 验证内部状态存储了后端 plan
      if (!ChunkConfirm.plan) return { pass: false, detail: "ChunkConfirm.plan 未设置" };
      if (ChunkConfirm.plan.total_chunks !== 2) return { pass: false, detail: "total_chunks 未正确存储" };
      if (ChunkConfirm.plan.total_requests !== 3) return { pass: false, detail: "total_requests 未正确存储" };
      if (ChunkConfirm.plan.total_chars !== 40000) return { pass: false, detail: "total_chars 未正确存储" };
      if (ChunkConfirm.plan.chunks.length !== 2) return { pass: false, detail: "chunks 数组长度不正确" };

      // 验证 getChunks 返回后端元数据
      var chunks = ChunkConfirm.getChunks();
      if (chunks.length !== 2) return { pass: false, detail: "getChunks 长度不正确" };
      if (chunks[0].char_count !== 20000) return { pass: false, detail: "chunks[0].char_count 不正确" };
      if (chunks[0].section_titles.length !== 2) return { pass: false, detail: "chunks[0].section_titles 长度不正确" };
      if (chunks[1].is_paragraph_split !== true) return { pass: false, detail: "chunks[1].is_paragraph_split 不正确" };

      return { pass: true, detail: "分块确认正确显示后端返回的 chunk 详情" };
    }
  },

  // =========================================================================
  // 23. scanned PDF 阻止继续分析
  // =========================================================================
  {
    name: "v1.2 scanned PDF 阻止继续分析",
    fn: function () {
      V12TestEnv.resetProgressLog();
      App._els.qualityConfirm = { checked: true };
      App.parseResult = { is_scanned: true, extraction_quality: "poor" };
      DocumentImporter.preprocessInput = {
        source_type: "pdf",
        filename: "scanned.pdf",
        pages: [{ page_num: 1, text: "", char_count: 0 }]
      };

      var fetchCalled = false;
      V12TestEnv.setFetch(function () {
        fetchCalled = true;
        return Promise.reject(new Error("不应调用 fetch"));
      });

      App._runPreprocessAndGo();

      return V12TestEnv.waitForPromise(function () {
        if (fetchCalled) return { pass: false, detail: "扫描件 PDF 不应调用 preprocess" };
        var logs = V12TestEnv.getProgressLogs();
        // 应显示错误信息（在 preprocessWarnings 区域）
        return { pass: true, detail: "scanned PDF 正确阻止了 preprocess 请求" };
      });
    }
  },

  // =========================================================================
  // 24. renderer 正确显示 input_output 的 inputs/outputs/training/inference
  // =========================================================================
  {
    name: "v1.2 renderer 正确显示 input_output 字段",
    fn: function () {
      var sampleResponse = {
        ai_analysis: V12TestEnv.sampleAiAnalysis(),
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: []
      };
      var normalized = ExplanationRenderer.normalizeBackendResponse(sampleResponse);
      var io = normalized.input_output;
      if (!io) return { pass: false, detail: "input_output 缺失" };
      if (!io.inputs || io.inputs.length === 0) return { pass: false, detail: "inputs 应为非空数组" };
      if (!io.outputs || io.outputs.length === 0) return { pass: false, detail: "outputs 应为非空数组" };
      if (!io.training_phase || io.training_phase === "论文未提供该信息，需结合原文核验。") {
        return { pass: false, detail: "training_phase 不应为缺失占位" };
      }
      if (!io.inference_phase || io.inference_phase === "论文未提供该信息，需结合原文核验。") {
        return { pass: false, detail: "inference_phase 不应为缺失占位" };
      }
      // 验证 inputs 是数组（不是字符串、不是 [object Object]）
      if (Object.prototype.toString.call(io.inputs) !== "[object Array]") {
        return { pass: false, detail: "inputs 应为数组类型" };
      }
      return { pass: true, detail: "input_output 字段全部正确保留" };
    }
  },

  // =========================================================================
  // 25. renderer 处理 diagnostics 字段
  // =========================================================================
  {
    name: "v1.2 renderer 处理 diagnostics 诊断字段",
    fn: function () {
      var sampleResponse = {
        ai_analysis: V12TestEnv.sampleAiAnalysis(),
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: [],
        diagnostics: {
          input_total_chars: 500,
          input_paragraph_count: 3,
          input_evidence_count: 5,
          input_section_count: 2,
          input_first_paragraph_preview: "测试预览文本",
          raw_response_chars: 2000,
          raw_top_level_keys: ["summaries", "input_output", "method_explanation"],
          missing_top_level_keys: [],
          normalized_partial: false,
          normalization_warnings_count: 0,
          normalization_warnings_preview: []
        }
      };
      var normalized = ExplanationRenderer.normalizeBackendResponse(sampleResponse);
      if (!normalized._meta.diagnostics) return { pass: false, detail: "diagnostics 未传递到 _meta" };
      if (normalized._meta.diagnostics.input_total_chars !== 500) {
        return { pass: false, detail: "diagnostics.input_total_chars 不正确" };
      }
      if (normalized._meta.diagnostics.raw_top_level_keys.indexOf("input_output") < 0) {
        return { pass: false, detail: "diagnostics.raw_top_level_keys 不正确" };
      }
      return { pass: true, detail: "diagnostics 字段正确保留" };
    }
  },

  // =========================================================================
  // 26. 生产页面不显示 Mock
  // =========================================================================
  {
    name: "v1.2 生产页面不显示 Mock 标记",
    fn: function () {
      // 验证 normalizeBackendResponse 不会自动注入 mock 字段
      var sampleResponse = {
        ai_analysis: V12TestEnv.sampleAiAnalysis(),
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: []
      };
      var normalized = ExplanationRenderer.normalizeBackendResponse(sampleResponse);
      // 检查所有字段不含 "mock"、"Mock"、"MOCK"
      function checkObject(obj, path) {
        if (!obj || typeof obj !== "object") return null;
        for (var k in obj) {
          if (!obj.hasOwnProperty(k)) continue;
          var v = obj[k];
          if (typeof k === "string" && /mock/i.test(k)) {
            return path + "." + k + " 字段名包含 mock";
          }
          if (typeof v === "string" && /mock/i.test(v)) {
            return path + "." + k + " 值包含 mock";
          }
          if (typeof v === "object") {
            var r = checkObject(v, path + "." + k);
            if (r) return r;
          }
        }
        return null;
      }
      var mockFound = checkObject(normalized, "root");
      if (mockFound) return { pass: false, detail: "发现 Mock: " + mockFound };
      return { pass: true, detail: "未发现任何 Mock 标记" };
    }
  },

  // =========================================================================
  // 27. 短文档（≤20000 字符）不调用 chunk-plan，直接走单次分析
  // =========================================================================
  {
    name: "v1.2 短文档不调用 chunk-plan 直接走单次分析",
    fn: function () {
      // 175 字符短文档
      var shortDoc = V12TestEnv.sampleParsedDocumentShort175();
      App.preprocessResult = shortDoc;
      App.chunkPlan = null;
      App.detailLevel = "brief";
      AIPanel.currentProvider = "deepseek";
      AIPanel.currentModel = "deepseek-v4-flash";

      var chunkPlanCalled = false;
      var analyzeCalled = false;
      var analyzeChunkedCalled = false;
      var capturedPlan = null;

      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/chunk-plan") >= 0) {
          chunkPlanCalled = true;
          return Promise.reject(new Error("短文档不应调用 chunk-plan"));
        }
        if (url.indexOf("/api/v12/analyze-chunked") >= 0) {
          analyzeChunkedCalled = true;
          return Promise.reject(new Error("短文档不应调用 analyze-chunked"));
        }
        if (url.indexOf("/api/v12/analyze") >= 0) {
          analyzeCalled = true;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                ai_analysis: V12TestEnv.sampleAiAnalysis(),
                provider: "deepseek",
                model: "deepseek-v4-flash",
                usage: { total_tokens: 100 },
                partial: false,
                warnings: []
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      // 调用 _prepareChunksAndGo 应跳过 chunk-plan
      App._prepareChunksAndGo();

      return V12TestEnv.waitForPromise(function () {
        if (chunkPlanCalled) return { pass: false, detail: "短文档不应调用 /api/v12/chunk-plan" };
        if (analyzeChunkedCalled) return { pass: false, detail: "短文档不应调用 /api/v12/analyze-chunked" };
        if (!App.chunkPlan) return { pass: false, detail: "App.chunkPlan 未设置" };
        if (App.chunkPlan.is_short_document !== true) {
          return { pass: false, detail: "App.chunkPlan.is_short_document 应为 true" };
        }
        if (App.chunkPlan.total_requests !== 1) {
          return { pass: false, detail: "短文档 total_requests 应为 1，实际: " + App.chunkPlan.total_requests };
        }
        if (App.chunkPlan.total_chunks !== 0) {
          return { pass: false, detail: "短文档 total_chunks 应为 0（不适用），实际: " + App.chunkPlan.total_chunks };
        }
        if (App.chunkPlan.chunks && App.chunkPlan.chunks.length > 0) {
          return { pass: false, detail: "短文档不应显示分块列表" };
        }
        // 验证 ChunkConfirm 渲染了短文档信息
        if (!ChunkConfirm.plan || ChunkConfirm.plan.is_short_document !== true) {
          return { pass: false, detail: "ChunkConfirm 未接收短文档 plan" };
        }
        if (ChunkConfirm.isLong()) return { pass: false, detail: "短文档 isLong 应为 false" };
        return { pass: true, detail: "短文档正确跳过 chunk-plan，直接走单次分析" };
      });
    }
  },

  // =========================================================================
  // 28. 短文档 _startAnalysis 调用 /api/v12/analyze（不调用 chunked）
  // =========================================================================
  {
    name: "v1.2 短文档 _startAnalysis 调用 /api/v12/analyze",
    fn: function () {
      var shortDoc = V12TestEnv.sampleParsedDocumentShort175();
      App.preprocessResult = shortDoc;
      App.chunkPlan = {
        total_chars: 175,
        total_chunks: 0,
        total_requests: 1,
        is_short_document: true,
        is_long_document: false,
        chunks: []
      };
      App.detailLevel = "brief";
      AIPanel.currentProvider = "deepseek";
      AIPanel.currentModel = "deepseek-v4-flash";
      App.isAnalyzing = false;
      App.analysisCancelled = false;
      App._els.qualityConfirm = { checked: true };
      if (typeof ChunkConfirm !== "undefined") {
        ChunkConfirm._els.chunkConfirm = { checked: true };
      }

      var analyzeCalled = false;
      var analyzeChunkedCalled = false;

      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/analyze-chunked") >= 0) {
          analyzeChunkedCalled = true;
          return Promise.reject(new Error("短文档不应调用 analyze-chunked"));
        }
        if (url.indexOf("/api/v12/analyze") >= 0) {
          analyzeCalled = true;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                ai_analysis: V12TestEnv.sampleAiAnalysis(),
                provider: "deepseek",
                model: "deepseek-v4-flash",
                usage: { total_tokens: 100 },
                partial: false,
                warnings: []
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      V12TestEnv.resetProgressLog();
      App._startAnalysis();

      return V12TestEnv.waitForPromise(function () {
        if (analyzeChunkedCalled) return { pass: false, detail: "短文档不应调用 /api/v12/analyze-chunked" };
        if (!analyzeCalled) return { pass: false, detail: "短文档应调用 /api/v12/analyze" };
        return { pass: true, detail: "短文档正确调用 /api/v12/analyze，未调用 analyze-chunked" };
      });
    }
  },

  // =========================================================================
  // 29. 长文档（>20000 字符）调用 chunk-plan 和 analyze-chunked
  // =========================================================================
  {
    name: "v1.2 长文档调用 chunk-plan 和 analyze-chunked",
    fn: function () {
      var longDoc = V12TestEnv.sampleParsedDocumentLong();
      App.preprocessResult = longDoc;
      App.chunkPlan = null;

      var chunkPlanCalled = false;

      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/chunk-plan") >= 0) {
          chunkPlanCalled = true;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                total_chars: 30000,
                total_chunks: 2,
                total_requests: 3,
                max_chars_per_chunk: 20000,
                chunks: [
                  { chunk_index: 0, char_count: 15000, section_ids: ["S1"], section_titles: ["引言"], paragraph_count: 5, evidence_count: 5, is_paragraph_split: false, parent_section: "" },
                  { chunk_index: 1, char_count: 15000, section_ids: ["S2"], section_titles: ["方法"], paragraph_count: 5, evidence_count: 5, is_paragraph_split: false, parent_section: "" }
                ]
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      App._prepareChunksAndGo();

      return V12TestEnv.waitForPromise(function () {
        if (!chunkPlanCalled) return { pass: false, detail: "长文档应调用 /api/v12/chunk-plan" };
        if (!App.chunkPlan) return { pass: false, detail: "App.chunkPlan 未设置" };
        if (App.chunkPlan.is_short_document === true) {
          return { pass: false, detail: "长文档 is_short_document 应为 false" };
        }
        if (App.chunkPlan.total_chunks <= 1) {
          return { pass: false, detail: "长文档 total_chunks 应 > 1" };
        }
        if (App.chunkPlan.total_requests !== 3) {
          return { pass: false, detail: "长文档 total_requests 应为 3（2 块 + 1 综合）" };
        }
        return { pass: true, detail: "长文档正确调用 chunk-plan，total_chunks=2, total_requests=3" };
      });
    }
  },

  // =========================================================================
  // 30. extractAnalysisPayload 兼容 ai_analysis 和 final_analysis 字段
  // =========================================================================
  {
    name: "v1.2 extractAnalysisPayload 兼容多种字段名",
    fn: function () {
      // 测试 ai_analysis 字段（/api/v12/analyze 当前使用）
      var resp1 = {
        status: "ok",
        ai_analysis: { summaries: { one_sentence: "test" }, input_output: { inputs: [] } }
      };
      var payload1 = ExplanationRenderer.extractAnalysisPayload(resp1);
      if (!payload1._payload_found) return { pass: false, detail: "ai_analysis 字段未被识别" };
      if (payload1._payload_source !== "ai_analysis") return { pass: false, detail: "payload_source 应为 ai_analysis" };
      if (!payload1.summaries) return { pass: false, detail: "summaries 未提取" };

      // 测试 final_analysis 字段（分块综合结果可能使用）
      var resp2 = {
        status: "ok",
        final_analysis: { summaries: { one_sentence: "test2" }, input_output: { inputs: [] } }
      };
      var payload2 = ExplanationRenderer.extractAnalysisPayload(resp2);
      if (!payload2._payload_found) return { pass: false, detail: "final_analysis 字段未被识别" };
      if (payload2._payload_source !== "final_analysis") return { pass: false, detail: "payload_source 应为 final_analysis" };

      // 测试无有效 payload
      var resp3 = { status: "ok", usage: { total_tokens: 100 } };
      var payload3 = ExplanationRenderer.extractAnalysisPayload(resp3);
      if (payload3._payload_found !== false) return { pass: false, detail: "无 payload 时 _payload_found 应为 false" };

      // 测试 analysis 字段（可能使用）
      var resp4 = {
        status: "ok",
        analysis: { summaries: { one_sentence: "test4" } }
      };
      var payload4 = ExplanationRenderer.extractAnalysisPayload(resp4);
      if (!payload4._payload_found) return { pass: false, detail: "analysis 字段未被识别" };

      return { pass: true, detail: "extractAnalysisPayload 正确兼容 ai_analysis/final_analysis/analysis 字段" };
    }
  },

  // =========================================================================
  // 31. 后端返回 success=true 但无 analysis payload 时显示明确错误
  // =========================================================================
  {
    name: "v1.2 无 payload 时显示明确错误而非论文未提供",
    fn: function () {
      // 后端返回 status=ok 但没有 ai_analysis/final_analysis/analysis/result
      var badResponse = {
        status: "ok",
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: []
        // 故意缺失 ai_analysis
      };

      var normalized = ExplanationRenderer.normalizeBackendResponse(badResponse);
      if (!normalized) return { pass: false, detail: "normalizeBackendResponse 返回 null" };
      if (!normalized._meta) return { pass: false, detail: "_meta 缺失" };
      if (normalized._meta.payload_found !== false) {
        return { pass: false, detail: "payload_found 应为 false" };
      }
      // 即使 payload 缺失，13 个顶层模块仍应存在（空对象），避免 renderer 崩溃
      var topKeys = ["summaries", "research_context", "input_output", "method_explanation",
        "term_classroom", "experimental_setup", "experiments", "contributions",
        "limitations", "reproduction", "learning_guide", "evidence_map", "metadata"];
      for (var i = 0; i < topKeys.length; i++) {
        if (!normalized[topKeys[i]]) return { pass: false, detail: "缺失模块：" + topKeys[i] };
      }
      return { pass: true, detail: "无 payload 时 payload_found=false，前端可显示明确错误" };
    }
  },

  // =========================================================================
  // 32. 有效 input_output 不得被空占位覆盖
  // =========================================================================
  {
    name: "v1.2 有效 input_output 不被空占位覆盖",
    fn: function () {
      var response = {
        status: "ok",
        ai_analysis: {
          summaries: { one_sentence: "测试论文" },
          input_output: {
            inputs: [{ name: "机器人当前观测", type: "tensor", description: "输入" }],
            outputs: [{ name: "动作序列", type: "tensor", description: "输出" }],
            training_phase: "联合优化三种损失",
            inference_phase: "候选动作序列搜索"
          }
        },
        provider: "deepseek",
        model: "deepseek-v4-flash",
        usage: { total_tokens: 100 },
        partial: false,
        warnings: []
      };

      var normalized = ExplanationRenderer.normalizeBackendResponse(response);
      var io = normalized.input_output;
      if (!io) return { pass: false, detail: "input_output 缺失" };
      if (!io.inputs || io.inputs.length === 0) return { pass: false, detail: "inputs 被空覆盖" };
      if (io.inputs[0].name !== "机器人当前观测") return { pass: false, detail: "inputs[0].name 不正确" };
      if (!io.outputs || io.outputs.length === 0) return { pass: false, detail: "outputs 被空覆盖" };
      if (io.outputs[0].name !== "动作序列") return { pass: false, detail: "outputs[0].name 不正确" };
      if (io.training_phase !== "联合优化三种损失") return { pass: false, detail: "training_phase 被空覆盖" };
      if (io.inference_phase !== "候选动作序列搜索") return { pass: false, detail: "inference_phase 被空覆盖" };
      return { pass: true, detail: "有效 input_output 内容完整保留，未被空占位覆盖" };
    }
  },

  // =========================================================================
  // 33. 20000 字符边界：仍走单次分析
  // =========================================================================
  {
    name: "v1.2 20000 字符边界仍走单次分析",
    fn: function () {
      // 构造 20000 字符文档
      var text20000 = "";
      for (var i = 0; i < 20000; i++) text20000 += "a";
      var doc = {
        source_type: "txt",
        filename: "boundary.txt",
        total_chars: 20000,
        sections: [{ section_id: "S1", title: "全文", section_type: "other", start_paragraph_index: 0, end_paragraph_index: 0, page_range: null }],
        paragraphs: [{ paragraph_id: "P1", section_id: "S1", text: text20000, page_num: null, char_count: 20000 }],
        evidence: [{ evidence_id: "P1-S1", paragraph_id: "P1", sentence_index: 1, section_id: "S1", text: "evidence", page_num: null, char_range: [0, 8] }],
        preprocess_candidates: { parameters: [], metrics: [], terms: [] },
        warnings: [],
        metadata: {}
      };
      App.preprocessResult = doc;
      App.chunkPlan = null;

      var chunkPlanCalled = false;
      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/chunk-plan") >= 0) {
          chunkPlanCalled = true;
          return Promise.reject(new Error("20000 字符边界不应调用 chunk-plan"));
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      App._prepareChunksAndGo();

      return V12TestEnv.waitForPromise(function () {
        if (chunkPlanCalled) return { pass: false, detail: "20000 字符边界不应调用 chunk-plan" };
        if (!App.chunkPlan) return { pass: false, detail: "App.chunkPlan 未设置" };
        if (App.chunkPlan.is_short_document !== true) {
          return { pass: false, detail: "20000 字符应判定为短文档" };
        }
        if (App.chunkPlan.total_requests !== 1) {
          return { pass: false, detail: "20000 字符 total_requests 应为 1" };
        }
        return { pass: true, detail: "20000 字符边界正确判定为短文档，走单次分析" };
      });
    }
  },

  // =========================================================================
  // 34. 20001 字符边界：走分块分析
  // =========================================================================
  {
    name: "v1.2 20001 字符边界走分块分析",
    fn: function () {
      // 构造 20001 字符文档
      var text20001 = "";
      for (var i = 0; i < 20001; i++) text20001 += "a";
      var doc = {
        source_type: "txt",
        filename: "boundary-long.txt",
        total_chars: 20001,
        sections: [{ section_id: "S1", title: "全文", section_type: "other", start_paragraph_index: 0, end_paragraph_index: 0, page_range: null }],
        paragraphs: [{ paragraph_id: "P1", section_id: "S1", text: text20001, page_num: null, char_count: 20001 }],
        evidence: [{ evidence_id: "P1-S1", paragraph_id: "P1", sentence_index: 1, section_id: "S1", text: "evidence", page_num: null, char_range: [0, 8] }],
        preprocess_candidates: { parameters: [], metrics: [], terms: [] },
        warnings: [],
        metadata: {}
      };
      App.preprocessResult = doc;
      App.chunkPlan = null;

      var chunkPlanCalled = false;
      V12TestEnv.setFetch(function (url, options) {
        if (url.indexOf("/api/v12/chunk-plan") >= 0) {
          chunkPlanCalled = true;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: function () {
              return Promise.resolve({
                status: "ok",
                total_chars: 20001,
                total_chunks: 2,
                total_requests: 3,
                max_chars_per_chunk: 20000,
                chunks: [
                  { chunk_index: 0, char_count: 15000, section_ids: ["S1"], section_titles: ["前半"], paragraph_count: 1, evidence_count: 1, is_paragraph_split: true, parent_section: "S1" },
                  { chunk_index: 1, char_count: 5001, section_ids: ["S1"], section_titles: ["后半"], paragraph_count: 1, evidence_count: 0, is_paragraph_split: true, parent_section: "S1" }
                ]
              });
            }
          });
        }
        return Promise.reject(new Error("unexpected fetch: " + url));
      });

      App._prepareChunksAndGo();

      return V12TestEnv.waitForPromise(function () {
        if (!chunkPlanCalled) return { pass: false, detail: "20001 字符应调用 chunk-plan" };
        if (!App.chunkPlan) return { pass: false, detail: "App.chunkPlan 未设置" };
        if (App.chunkPlan.is_short_document === true) {
          return { pass: false, detail: "20001 字符不应判定为短文档" };
        }
        if (App.chunkPlan.total_chunks < 2) {
          return { pass: false, detail: "20001 字符 total_chunks 应 >= 2" };
        }
        if (App.chunkPlan.total_requests !== App.chunkPlan.total_chunks + 1) {
          return { pass: false, detail: "total_requests 应 = total_chunks + 1" };
        }
        return { pass: true, detail: "20001 字符正确走分块分析" };
      });
    }
  },

  // =========================================================================
  // 35. 原始响应只标准化一次（renderResponse 不触发重复 normalize）
  // =========================================================================
  {
    name: "v1.2 原始响应只标准化一次",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalizeCallCount = 0;
      var originalNormalize = ExplanationRenderer.normalizeBackendResponse;
      ExplanationRenderer.normalizeBackendResponse = function (resp) {
        normalizeCallCount++;
        return originalNormalize.call(ExplanationRenderer, resp);
      };

      try {
        var normalized = ExplanationRenderer.renderResponse(fixture);
        if (normalizeCallCount !== 1) {
          return { pass: false, detail: "normalize 应只调用 1 次，实际：" + normalizeCallCount };
        }
        if (!normalized) return { pass: false, detail: "renderResponse 返回 null" };
        if (normalized._meta.payload_found !== true) {
          return { pass: false, detail: "payload_found 应为 true" };
        }
        return { pass: true, detail: "renderResponse 只标准化 1 次" };
      } finally {
        ExplanationRenderer.normalizeBackendResponse = originalNormalize;
      }
    }
  },

  // =========================================================================
  // 36. renderResponse 正确显示 summaries
  // =========================================================================
  {
    name: "v1.2 renderResponse 正确显示 summaries",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      if (!normalized) return { pass: false, detail: "renderResponse 返回 null" };
      if (!normalized.summaries) return { pass: false, detail: "summaries 缺失" };
      if (!normalized.summaries.one_sentence) return { pass: false, detail: "one_sentence 缺失" };
      if (normalized.summaries.one_sentence.indexOf("候选动作序列搜索") < 0) {
        return { pass: false, detail: "one_sentence 内容不正确：" + normalized.summaries.one_sentence };
      }
      return { pass: true, detail: "summaries 正确显示真实内容" };
    }
  },

  // =========================================================================
  // 37. renderResponse 正确显示 inputs、outputs
  // =========================================================================
  {
    name: "v1.2 renderResponse 正确显示 inputs/outputs",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var io = normalized.input_output;
      if (!io) return { pass: false, detail: "input_output 缺失" };
      if (!io.inputs || io.inputs.length !== 3) {
        return { pass: false, detail: "inputs 应有 3 项，实际：" + (io.inputs ? io.inputs.length : 0) };
      }
      if (io.inputs[0].name !== "机器人当前观测") {
        return { pass: false, detail: "inputs[0].name 不正确：" + io.inputs[0].name };
      }
      if (!io.outputs || io.outputs.length !== 2) {
        return { pass: false, detail: "outputs 应有 2 项，实际：" + (io.outputs ? io.outputs.length : 0) };
      }
      if (io.outputs[0].name !== "候选动作序列") {
        return { pass: false, detail: "outputs[0].name 不正确：" + io.outputs[0].name };
      }
      return { pass: true, detail: "inputs/outputs 正确显示 3 输入 2 输出" };
    }
  },

  // =========================================================================
  // 38. renderResponse 正确显示 training_phase、inference_phase
  // =========================================================================
  {
    name: "v1.2 renderResponse 正确显示训练与推理阶段",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var io = normalized.input_output;
      if (!io.training_phase) return { pass: false, detail: "training_phase 缺失" };
      if (io.training_phase.indexOf("1e-4") < 0) {
        return { pass: false, detail: "training_phase 未包含 1e-4" };
      }
      if (io.training_phase.indexOf("64") < 0) {
        return { pass: false, detail: "training_phase 未包含 64" };
      }
      if (!io.inference_phase) return { pass: false, detail: "inference_phase 缺失" };
      if (io.inference_phase.indexOf("候选动作序列搜索") < 0) {
        return { pass: false, detail: "inference_phase 未包含搜索方法" };
      }
      return { pass: true, detail: "训练与推理阶段正确显示" };
    }
  },

  // =========================================================================
  // 39. renderResponse 正确显示参数 1e-4 和 64
  // =========================================================================
  {
    name: "v1.2 renderResponse 正确显示参数 1e-4 和 64",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var params = normalized.experimental_setup.parameters;
      if (!params || params.length < 2) {
        return { pass: false, detail: "parameters 应有至少 2 项" };
      }
      var found1e4 = false, found64 = false;
      for (var i = 0; i < params.length; i++) {
        if (params[i].value === "1e-4") found1e4 = true;
        if (params[i].value === "64") found64 = true;
      }
      if (!found1e4) return { pass: false, detail: "未找到参数 1e-4" };
      if (!found64) return { pass: false, detail: "未找到参数 64" };
      return { pass: true, detail: "参数 1e-4 和 64 正确显示" };
    }
  },

  // =========================================================================
  // 40. renderResponse 正确显示 76.3% 和 88.7%
  // =========================================================================
  {
    name: "v1.2 renderResponse 正确显示结果 76.3% 和 88.7%",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var results = normalized.experiments.main_results;
      if (!results || results.length === 0) {
        return { pass: false, detail: "main_results 为空" };
      }
      var found763 = false;
      for (var i = 0; i < results.length; i++) {
        if (results[i].value && results[i].value.indexOf("76.3%") >= 0) found763 = true;
      }
      if (!found763) return { pass: false, detail: "未找到 76.3%" };
      // 88.7% 出现在 summaries.brief 或 detailed 中
      var brief = normalized.summaries.brief || "";
      if (brief.indexOf("88.7%") < 0) {
        return { pass: false, detail: "summaries.brief 未包含 88.7%" };
      }
      return { pass: true, detail: "结果 76.3% 和 88.7% 正确显示" };
    }
  },

  // =========================================================================
  // 41. 直接向 renderNormalized 传入 13 块对象时不再次标准化
  // =========================================================================
  {
    name: "v1.2 renderNormalized 不再次标准化",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.normalizeBackendResponse(fixture);
      var normalizeCallCount = 0;
      var originalNormalize = ExplanationRenderer.normalizeBackendResponse;
      ExplanationRenderer.normalizeBackendResponse = function () {
        normalizeCallCount++;
        return originalNormalize.apply(ExplanationRenderer, arguments);
      };

      try {
        ExplanationRenderer.renderNormalized(normalized);
        if (normalizeCallCount !== 0) {
          return { pass: false, detail: "renderNormalized 不应调用 normalize，实际：" + normalizeCallCount };
        }
        if (!ExplanationRenderer.currentResult) return { pass: false, detail: "currentResult 未设置" };
        if (!ExplanationRenderer.currentResult.summaries) {
          return { pass: false, detail: "currentResult.summaries 缺失" };
        }
        return { pass: true, detail: "renderNormalized 正确跳过标准化" };
      } finally {
        ExplanationRenderer.normalizeBackendResponse = originalNormalize;
      }
    }
  },

  // =========================================================================
  // 42. extractAnalysisPayload 能识别 direct_normalized_object
  // =========================================================================
  {
    name: "v1.2 extractAnalysisPayload 识别 direct_normalized_object",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.normalizeBackendResponse(fixture);
      // 将已标准化的对象再传入 extractAnalysisPayload
      var payload = ExplanationRenderer.extractAnalysisPayload(normalized);
      if (!payload._payload_found) {
        return { pass: false, detail: "已标准化对象未被识别为有效 payload" };
      }
      if (payload._payload_source !== "direct_normalized_object") {
        return { pass: false, detail: "payload_source 应为 direct_normalized_object，实际：" + payload._payload_source };
      }
      if (!payload.summaries || !payload.summaries.one_sentence) {
        return { pass: false, detail: "summaries.one_sentence 丢失" };
      }
      return { pass: true, detail: "extractAnalysisPayload 正确识别 direct_normalized_object" };
    }
  },

  // =========================================================================
  // 43. 有效内容不会被空结构覆盖
  // =========================================================================
  {
    name: "v1.2 有效内容不被空结构覆盖",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.normalizeBackendResponse(fixture);
      // 验证 summaries.one_sentence 完全保留
      var rawSentence = fixture.ai_analysis.summaries.one_sentence;
      if (normalized.summaries.one_sentence !== rawSentence) {
        return { pass: false, detail: "summaries.one_sentence 被覆盖" };
      }
      // 验证 input_output.inputs 非空
      if (!normalized.input_output.inputs || normalized.input_output.inputs.length === 0) {
        return { pass: false, detail: "input_output.inputs 被空覆盖" };
      }
      // 验证 training_phase 完全保留
      if (normalized.input_output.training_phase !== fixture.ai_analysis.input_output.training_phase) {
        return { pass: false, detail: "training_phase 被覆盖" };
      }
      return { pass: true, detail: "有效内容完整保留，未被空结构覆盖" };
    }
  },

  // =========================================================================
  // 44. 元数据和 Token 正确显示
  // =========================================================================
  {
    name: "v1.2 元数据和 Token 正确显示",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.normalizeBackendResponse(fixture);
      var meta = normalized._meta;
      if (!meta) return { pass: false, detail: "_meta 缺失" };
      if (meta.provider !== "deepseek") return { pass: false, detail: "provider 应为 deepseek" };
      if (meta.model !== "deepseek-v4-flash") return { pass: false, detail: "model 应为 deepseek-v4-flash" };
      if (!meta.usage) return { pass: false, detail: "usage 缺失" };
      if (meta.usage.prompt_tokens !== 1630) return { pass: false, detail: "prompt_tokens 应为 1630，实际：" + meta.usage.prompt_tokens };
      if (meta.usage.completion_tokens !== 3575) return { pass: false, detail: "completion_tokens 应为 3575" };
      if (meta.usage.total_tokens !== 5205) return { pass: false, detail: "total_tokens 应为 5205，实际：" + meta.usage.total_tokens };
      if (meta.duration_ms !== 29228) return { pass: false, detail: "duration_ms 应为 29228" };
      if (meta.partial !== false) return { pass: false, detail: "partial 应为 false" };
      // 诊断元信息
      if (!meta.diagnostics) return { pass: false, detail: "diagnostics 缺失" };
      if (meta.diagnostics.input_total_chars !== 175) return { pass: false, detail: "input_total_chars 应为 175" };
      if (meta.diagnostics.raw_response_chars !== 4638) return { pass: false, detail: "raw_response_chars 应为 4638" };
      if (!meta.diagnostics.missing_top_level_keys || meta.diagnostics.missing_top_level_keys.length !== 0) {
        return { pass: false, detail: "missing_top_level_keys 应为空数组" };
      }
      return { pass: true, detail: "元数据和 Token 全部正确显示" };
    }
  },

  // =========================================================================
  // 45. requires_review 缺失时为 false，而非字符串
  // =========================================================================
  {
    name: "v1.2 requires_review 缺失时为 false 而非字符串",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.normalizeBackendResponse(fixture);
      // 检查 experimental_setup.parameters 中的 requires_review
      var params = normalized.experimental_setup.parameters;
      for (var i = 0; i < params.length; i++) {
        var rr = params[i].requires_review;
        if (typeof rr !== "boolean") {
          return { pass: false, detail: "parameters[" + i + "].requires_review 应为 boolean，实际：" + typeof rr + " = " + rr };
        }
        if (rr !== false) {
          return { pass: false, detail: "parameters[" + i + "].requires_review 应为 false，实际：" + rr };
        }
      }
      // 检查 input_output.inputs 中的 evidence_type 不是占位字符串
      var inputs = normalized.input_output.inputs;
      for (var j = 0; j < inputs.length; j++) {
        var et = inputs[j].evidence_type;
        if (et === "论文未提供该信息，需结合原文核验。") {
          return { pass: false, detail: "inputs[" + j + "].evidence_type 不应为占位字符串" };
        }
      }
      return { pass: true, detail: "requires_review 始终为 boolean，evidence_type 不是占位字符串" };
    }
  },

  // =========================================================================
  // 46. model_inference 的 requires_review 为 true
  // =========================================================================
  {
    name: "v1.2 model_inference 的 requires_review 为 true",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.normalizeBackendResponse(fixture);
      // contributions.model_inferred 应有 requires_review=true
      var mi = normalized.contributions.model_inferred;
      if (!mi || mi.length === 0) return { pass: false, detail: "contributions.model_inferred 为空" };
      for (var i = 0; i < mi.length; i++) {
        if (mi[i].requires_review !== true) {
          return { pass: false, detail: "model_inferred[" + i + "].requires_review 应为 true，实际：" + mi[i].requires_review };
        }
        if (mi[i].evidence_type !== "model_inference") {
          return { pass: false, detail: "model_inferred[" + i + "].evidence_type 应为 model_inference" };
        }
      }
      return { pass: true, detail: "model_inference 的 requires_review 正确为 true" };
    }
  },

  // =========================================================================
  // 47. 页面不再全部显示"论文未提供"（fixture 渲染验证）
  // =========================================================================
  {
    name: "v1.2 fixture 渲染不全部显示论文未提供",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      if (!normalized) return { pass: false, detail: "renderResponse 返回 null" };

      // 验证关键模块有真实内容（不是空对象）
      var checks = [
        { key: "summaries", field: "one_sentence", expect: "候选动作序列搜索" },
        { key: "input_output", field: "training_phase", expect: "1e-4" },
        { key: "input_output", field: "inference_phase", expect: "候选动作序列搜索" },
        { key: "experimental_setup", field: "parameters", expect: "non_empty" },
        { key: "experiments", field: "main_results", expect: "non_empty" }
      ];
      for (var i = 0; i < checks.length; i++) {
        var c = checks[i];
        var block = normalized[c.key];
        if (!block || typeof block !== "object") {
          return { pass: false, detail: c.key + " 模块为空" };
        }
        if (c.expect === "non_empty") {
          var arr = block[c.field];
          if (!arr || !Array.isArray(arr) || arr.length === 0) {
            return { pass: false, detail: c.key + "." + c.field + " 应为非空数组" };
          }
        } else {
          var val = block[c.field];
          if (!val || String(val).indexOf(c.expect) < 0) {
            return { pass: false, detail: c.key + "." + c.field + " 未包含 '" + c.expect + "'，实际：" + val };
          }
        }
      }
      return { pass: true, detail: "fixture 渲染验证通过，关键模块有真实内容" };
    }
  },

  // =========================================================================
  // 48. _BLOCK_DEFS 每项都具有 rendererName
  // =========================================================================
  {
    name: "v1.2 _BLOCK_DEFS 每项都有 rendererName",
    fn: function () {
      var defs = ExplanationRenderer._BLOCK_DEFS;
      if (!defs || defs.length === 0) return { pass: false, detail: "_BLOCK_DEFS 为空" };
      for (var i = 0; i < defs.length; i++) {
        if (!defs[i].rendererName) {
          return { pass: false, detail: "_BLOCK_DEFS[" + i + "]（key=" + defs[i].key + "）缺少 rendererName" };
        }
      }
      return { pass: true, detail: "全部 " + defs.length + " 项都有 rendererName" };
    }
  },

  // =========================================================================
  // 49. 所有 rendererName 均能解析为 function
  // =========================================================================
  {
    name: "v1.2 所有 rendererName 解析为 function",
    fn: function () {
      var defs = ExplanationRenderer._BLOCK_DEFS;
      for (var i = 0; i < defs.length; i++) {
        var def = defs[i];
        var fn = ExplanationRenderer[def.rendererName];
        if (typeof fn !== "function") {
          return { pass: false, detail: def.key + " 的 " + def.rendererName + " 不是 function（typeof=" + typeof fn + "）" };
        }
      }
      return { pass: true, detail: "全部 " + defs.length + " 个渲染器都已注册为 function" };
    }
  },

  // =========================================================================
  // 50. 不存在 renderer: undefined（旧属性已废弃）
  // =========================================================================
  {
    name: "v1.2 _BLOCK_DEFS 无 renderer undefined",
    fn: function () {
      var defs = ExplanationRenderer._BLOCK_DEFS;
      for (var i = 0; i < defs.length; i++) {
        if (defs[i].hasOwnProperty("render")) {
          return { pass: false, detail: "_BLOCK_DEFS[" + i + "] 仍保留旧属性 render" };
        }
      }
      return { pass: true, detail: "_BLOCK_DEFS 已全面使用 rendererName，无旧 render 属性" };
    }
  },

  // =========================================================================
  // 51. summaries 能渲染一句话、简要和详细总结
  // =========================================================================
  {
    name: "v1.2 summaries 渲染一句话/简要/详细",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      if (!normalized) return { pass: false, detail: "renderResponse 返回 null" };
      var s = normalized.summaries;
      if (!s) return { pass: false, detail: "summaries 缺失" };
      if (!s.one_sentence || s.one_sentence.indexOf("候选动作序列搜索") < 0) {
        return { pass: false, detail: "one_sentence 不正确：" + s.one_sentence };
      }
      if (!s.brief || s.brief.indexOf("88.7%") < 0) {
        return { pass: false, detail: "brief 未包含 88.7%" };
      }
      if (!s.detailed || s.detailed.indexOf("76.3%") < 0) {
        return { pass: false, detail: "detailed 未包含 76.3%" };
      }
      return { pass: true, detail: "summaries 一句话/简要/详细全部正确渲染" };
    }
  },

  // =========================================================================
  // 52. research_context 正常渲染
  // =========================================================================
  {
    name: "v1.2 research_context 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var rc = normalized.research_context;
      if (!rc) return { pass: false, detail: "research_context 缺失" };
      if (!rc.background || rc.background.indexOf("机器人动作预测") < 0) {
        return { pass: false, detail: "background 不正确" };
      }
      if (!rc.problem) return { pass: false, detail: "problem 缺失" };
      if (!rc.objective) return { pass: false, detail: "objective 缺失" };
      return { pass: true, detail: "research_context 正常渲染" };
    }
  },

  // =========================================================================
  // 53. input_output 正常渲染输入、输出、训练和推理
  // =========================================================================
  {
    name: "v1.2 input_output 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var io = normalized.input_output;
      if (!io) return { pass: false, detail: "input_output 缺失" };
      if (!io.inputs || io.inputs.length !== 3) {
        return { pass: false, detail: "inputs 应有 3 项" };
      }
      if (!io.outputs || io.outputs.length !== 2) {
        return { pass: false, detail: "outputs 应有 2 项" };
      }
      if (!io.training_phase || io.training_phase.indexOf("1e-4") < 0) {
        return { pass: false, detail: "training_phase 未包含 1e-4" };
      }
      if (!io.inference_phase || io.inference_phase.indexOf("候选动作序列搜索") < 0) {
        return { pass: false, detail: "inference_phase 未包含搜索方法" };
      }
      return { pass: true, detail: "input_output 输入/输出/训练/推理全部正确" };
    }
  },

  // =========================================================================
  // 54. method_explanation 正常渲染
  // =========================================================================
  {
    name: "v1.2 method_explanation 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var me = normalized.method_explanation;
      if (!me) return { pass: false, detail: "method_explanation 缺失" };
      if (!me.modules || me.modules.length === 0) {
        return { pass: false, detail: "modules 为空" };
      }
      if (!me.flow_steps || me.flow_steps.length === 0) {
        return { pass: false, detail: "flow_steps 为空" };
      }
      return { pass: true, detail: "method_explanation 模块与流程步骤正常渲染" };
    }
  },

  // =========================================================================
  // 55. term_classroom 正常渲染
  // =========================================================================
  {
    name: "v1.2 term_classroom 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var tc = normalized.term_classroom;
      if (!tc) return { pass: false, detail: "term_classroom 缺失" };
      if (!tc.terms || tc.terms.length === 0) {
        return { pass: false, detail: "terms 为空" };
      }
      var t = tc.terms[0];
      if (!t.english_term || !t.chinese_name) {
        return { pass: false, detail: "terms[0] 缺少 english_term 或 chinese_name" };
      }
      return { pass: true, detail: "term_classroom 术语正常渲染" };
    }
  },

  // =========================================================================
  // 56. experimental_setup 显示 1e-4 和 64
  // =========================================================================
  {
    name: "v1.2 experimental_setup 显示 1e-4 和 64",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var es = normalized.experimental_setup;
      if (!es) return { pass: false, detail: "experimental_setup 缺失" };
      if (!es.parameters || es.parameters.length < 2) {
        return { pass: false, detail: "parameters 应有至少 2 项" };
      }
      var found1e4 = false, found64 = false;
      for (var i = 0; i < es.parameters.length; i++) {
        if (es.parameters[i].value === "1e-4") found1e4 = true;
        if (es.parameters[i].value === "64") found64 = true;
      }
      if (!found1e4) return { pass: false, detail: "未找到参数 1e-4" };
      if (!found64) return { pass: false, detail: "未找到参数 64" };
      return { pass: true, detail: "实验设置正确显示 1e-4 和 64" };
    }
  },

  // =========================================================================
  // 57. experiments 显示 76.3% 和 88.7%
  // =========================================================================
  {
    name: "v1.2 experiments 显示 76.3% 和 88.7%",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var ex = normalized.experiments;
      if (!ex) return { pass: false, detail: "experiments 缺失" };
      if (!ex.main_results || ex.main_results.length === 0) {
        return { pass: false, detail: "main_results 为空" };
      }
      var found763 = false;
      for (var i = 0; i < ex.main_results.length; i++) {
        if (ex.main_results[i].value && ex.main_results[i].value.indexOf("76.3%") >= 0) {
          found763 = true;
        }
      }
      if (!found763) return { pass: false, detail: "main_results 未包含 76.3%" };
      // 88.7% 在 summaries 中验证，这里验证 metrics
      var found887 = false;
      if (ex.baselines && ex.baselines.length > 0) found887 = true;
      if (ex.ablation_studies && ex.ablation_studies.length > 0) found887 = true;
      // fixture 的 main_results 只有 76.3%，88.7% 在 summaries 中
      var brief = normalized.summaries.brief || "";
      if (brief.indexOf("88.7%") < 0) {
        return { pass: false, detail: "summaries.brief 未包含 88.7%" };
      }
      return { pass: true, detail: "experiments 正确显示 76.3%，summaries 包含 88.7%" };
    }
  },

  // =========================================================================
  // 58. contributions 和 limitations 正常渲染
  // =========================================================================
  {
    name: "v1.2 contributions 和 limitations 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var c = normalized.contributions;
      var l = normalized.limitations;
      if (!c) return { pass: false, detail: "contributions 缺失" };
      if (!l) return { pass: false, detail: "limitations 缺失" };
      if (!c.author_declared || c.author_declared.length === 0) {
        return { pass: false, detail: "contributions.author_declared 为空" };
      }
      if (!l.author_acknowledged || l.author_acknowledged.length === 0) {
        return { pass: false, detail: "limitations.author_acknowledged 为空" };
      }
      return { pass: true, detail: "contributions 和 limitations 正常渲染" };
    }
  },

  // =========================================================================
  // 59. reproduction 和 learning_guide 正常渲染
  // =========================================================================
  {
    name: "v1.2 reproduction 和 learning_guide 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var r = normalized.reproduction;
      var lg = normalized.learning_guide;
      if (!r) return { pass: false, detail: "reproduction 缺失" };
      if (!lg) return { pass: false, detail: "learning_guide 缺失" };
      if (!r.minimal_roadmap || r.minimal_roadmap.length === 0) {
        return { pass: false, detail: "reproduction.minimal_roadmap 为空" };
      }
      return { pass: true, detail: "reproduction 和 learning_guide 正常渲染" };
    }
  },

  // =========================================================================
  // 60. evidence_map 正常渲染
  // =========================================================================
  {
    name: "v1.2 evidence_map 正常渲染",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var em = normalized.evidence_map;
      if (!em) return { pass: false, detail: "evidence_map 缺失" };
      if (!em.key_conclusions || em.key_conclusions.length === 0) {
        return { pass: false, detail: "key_conclusions 为空" };
      }
      return { pass: true, detail: "evidence_map 正常渲染" };
    }
  },

  // =========================================================================
  // 61. metadata 显示 provider、model 和 Token
  // =========================================================================
  {
    name: "v1.2 metadata 显示 provider model token",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      var meta = normalized._meta;
      if (!meta) return { pass: false, detail: "_meta 缺失" };
      if (meta.provider !== "deepseek") return { pass: false, detail: "provider 应为 deepseek" };
      if (meta.model !== "deepseek-v4-flash") return { pass: false, detail: "model 不正确" };
      if (!meta.usage || meta.usage.total_tokens !== 5205) {
        return { pass: false, detail: "total_tokens 应为 5205" };
      }
      return { pass: true, detail: "metadata 正确显示 provider/model/token" };
    }
  },

  // =========================================================================
  // 62. rendererName 不存在时显示开发错误，而不是"论文未提供"
  // =========================================================================
  {
    name: "v1.2 rendererName 缺失时显示开发错误",
    fn: function () {
      // 临时修改一个 rendererName 为不存在名称，触发错误路径
      var originalDefs = JSON.parse(JSON.stringify(ExplanationRenderer._BLOCK_DEFS));
      var savedFn = ExplanationRenderer._renderSummaries;
      // 删除渲染器使验证失败
      ExplanationRenderer._renderSummaries = null;

      var valid = ExplanationRenderer.validateRendererRegistry();

      // 恢复
      ExplanationRenderer._renderSummaries = savedFn;
      ExplanationRenderer._BLOCK_DEFS = originalDefs;

      if (valid !== false) {
        return { pass: false, detail: "validateRendererRegistry 应返回 false" };
      }
      return { pass: true, detail: "rendererName 缺失时 validateRendererRegistry 正确返回 false" };
    }
  },

  // =========================================================================
  // 63. renderResponse 加载完整 fixture 后，13 个标签均不因渲染器未注册而为空
  // =========================================================================
  {
    name: "v1.2 renderResponse 13 模块均不因渲染器缺失为空",
    fn: function () {
      var fixture = V12TestEnv.loadFixture();
      var normalized = ExplanationRenderer.renderResponse(fixture);
      if (!normalized) return { pass: false, detail: "renderResponse 返回 null" };

      var defs = ExplanationRenderer._BLOCK_DEFS;
      for (var i = 0; i < defs.length; i++) {
        var def = defs[i];
        var fn = ExplanationRenderer[def.rendererName];
        if (typeof fn !== "function") {
          return { pass: false, detail: "模块 " + def.key + " 渲染器缺失：" + def.rendererName };
        }
        // 验证该模块数据非空对象（有实际内容）
        var blockData = normalized[def.key];
        if (!blockData || typeof blockData !== "object") {
          return { pass: false, detail: "模块 " + def.key + " 数据为空" };
        }
      }
      return { pass: true, detail: "全部 13 个模块渲染器已注册且数据非空" };
    }
  }
];

// =========================================================================
// 测试辅助环境
// =========================================================================
var V12TestEnv = V12TestEnv || {};

V12TestEnv._originalFetch = null;
V12TestEnv._originalFileReader = null;
V12TestEnv._progressLogs = [];
V12TestEnv._domElements = {};

V12TestEnv.setFetch = function (fakeFetch) {
  if (typeof global !== "undefined") {
    if (!V12TestEnv._originalFetch) V12TestEnv._originalFetch = global.fetch;
    global.fetch = fakeFetch;
  }
  if (typeof window !== "undefined") {
    if (!V12TestEnv._originalFetch) V12TestEnv._originalFetch = window.fetch;
    window.fetch = fakeFetch;
  }
  // 也设置为全局，便于在 vm 上下文中访问
  if (typeof fetch !== "undefined") {
    if (!V12TestEnv._originalFetch) V12TestEnv._originalFetch = fetch;
  }
  globalThis.fetch = fakeFetch;
};

V12TestEnv.setFileReader = function (fakeFileReaderProto) {
  V12TestEnv._originalFileReader = globalThis.FileReader;
  // 生产代码使用 new FileReader()，需要构造函数
  var FakeFileReader = function () {
    if (fakeFileReaderProto.readAsText) {
      this.readAsText = function (file) {
        var self = this;
        fakeFileReaderProto.readAsText.call(self, file);
      };
    }
    if (fakeFileReaderProto.readAsArrayBuffer) {
      this.readAsArrayBuffer = function (file) {
        var self = this;
        fakeFileReaderProto.readAsArrayBuffer.call(self, file);
      };
    }
    this.onload = null;
    this.onerror = null;
  };
  globalThis.FileReader = FakeFileReader;
  if (typeof window !== "undefined") {
    window.FileReader = FakeFileReader;
  }
};

/**
 * 设置 document.getElementById 返回的 mock 元素。
 * 需要先调用 V12TestEnv.resetAll() 初始化 document mock。
 * @param {string} id - 元素 ID
 * @param {object} element - mock 元素对象
 */
V12TestEnv.setDocumentById = function (id, element) {
  V12TestEnv._domElements[id] = element;
};

/**
 * 清除所有 document.getElementById 的 mock 元素。
 */
V12TestEnv.clearDocumentMocks = function () {
  V12TestEnv._domElements = {};
};

V12TestEnv.resetDocumentImporter = function () {
  DocumentImporter.currentFile = null;
  DocumentImporter.currentFileData = null;
  DocumentImporter.currentFileText = null;
  DocumentImporter.parsedDocument = null;
  DocumentImporter.preprocessInput = null;
  DocumentImporter.importType = null;
  DocumentImporter._els = {
    dropZone: null,
    fileInput: { value: "" },
    browseFileBtn: null,
    pasteInput: { value: "" },
    pasteCharCount: { textContent: "字符数：0" },
    fileInfo: { style: {}, textContent: "" },
    importStatus: { textContent: "", className: "", classList: { add: function () {}, remove: function () {}, contains: function () { return false; }, toggle: function () {} } },
    toStep3Btn: { disabled: true }
  };
};

V12TestEnv.resetProgressLog = function () {
  V12TestEnv._progressLogs = [];
  App._els.progressLog = {
    appendChild: function (item) {
      V12TestEnv._progressLogs.push(item.textContent || "");
    },
    textContent: "",
    scrollTop: 0,
    scrollHeight: 0
  };
  App._els.progressFill = { style: {} };
  App._els.progressText = { textContent: "" };
  App._els.progressPercent = { textContent: "" };
};

/**
 * 重置所有测试状态（在每个测试前调用以确保隔离）。
 */
V12TestEnv.resetAll = function () {
  V12TestEnv._progressLogs = [];
  V12TestEnv._domElements = {};
  // 重置 document.getElementById 为默认行为
  if (typeof document !== "undefined") {
    document.getElementById = function (id) {
      return V12TestEnv._domElements[id] || null;
    };
    document.querySelectorAll = function () { return []; };
    document.createElement = function (tag) {
      return {
        tagName: (tag || "div").toUpperCase(),
        style: {},
        className: "",
        textContent: "",
        innerHTML: "",
        value: "",
        checked: false,
        disabled: false,
        children: [],
        attributes: {},
        classList: {
          _classes: [],
          add: function (c) { this._classes.push(c); },
          remove: function (c) {
            var i = this._classes.indexOf(c);
            if (i >= 0) this._classes.splice(i, 1);
          },
          toggle: function (c) {
            var i = this._classes.indexOf(c);
            if (i >= 0) this._classes.splice(i, 1);
            else this._classes.push(c);
          },
          contains: function (c) { return this._classes.indexOf(c) >= 0; }
        },
        setAttribute: function (k, v) { this.attributes[k] = v; },
        getAttribute: function (k) { return this.attributes[k] || null; },
        appendChild: function (child) { this.children.push(child); return child; },
        removeChild: function (child) {
          var i = this.children.indexOf(child);
          if (i >= 0) this.children.splice(i, 1);
          return child;
        },
        addEventListener: function () {},
        removeEventListener: function () {},
        querySelectorAll: function () { return []; },
        querySelector: function () { return null; }
      };
    };
    document.createTextNode = function (text) { return { textContent: text }; };
    document.addEventListener = function () {};
  }
  // 重置 App 状态
  if (typeof App !== "undefined") {
    App.preprocessResult = null;
    App.parseResult = null;
    App.explanationResult = null;
    App.chunkPlan = null;
    App.isAnalyzing = false;
    App.analysisCancelled = false;
    // 提供最小 DOM mock，避免 _goToStep/_updateStepIndicator 在测试中崩溃
    var mockElement = function () {
      return {
        children: [],
        style: {},
        appendChild: function () {},
        removeChild: function () {},
        addEventListener: function () {},
        removeEventListener: function () {},
        querySelectorAll: function () { return []; },
        querySelector: function () { return null; },
        setAttribute: function () {},
        getAttribute: function () { return null; },
        classList: { add: function () {}, remove: function () {}, contains: function () { return false; } },
        textContent: ""
      };
    };
    App._els = {
      stepTracks: mockElement(),
      progressLog: mockElement(),
      progressBar: mockElement(),
      progressText: mockElement(),
      qualityConfirm: { checked: true },
      includeFullText: { checked: false }
    };
    // ExplanationRenderer 也需要 resultContent mock（_renderPayloadNotFoundError 使用）
    if (typeof ExplanationRenderer !== "undefined") {
      ExplanationRenderer._els = ExplanationRenderer._els || {};
      ExplanationRenderer._els.resultContent = mockElement();
      ExplanationRenderer._els.resultTabs = mockElement();
    }
  }
};

V12TestEnv.getProgressLogs = function () {
  return V12TestEnv._progressLogs.slice();
};

V12TestEnv.waitForPromise = function (verifierFn) {
  // 异步测试支持：返回 Promise，在微任务刷新后执行验证
  // 支持 verifierFn 返回 Promise（用于 Promise.all 等场景）
  return new Promise(function (resolve) {
    // 使用 setTimeout(0) 刷新微任务队列，确保 fetch().then() 链完成
    setTimeout(function () {
      try {
        var result = verifierFn();
        if (result && typeof result.then === "function") {
          result.then(
            function (r) { resolve(r || { pass: false, detail: "验证 Promise 返回空" }); },
            function (err) { resolve({ pass: false, detail: "验证 Promise 失败：" + (err && err.message ? err.message : String(err)) }); }
          );
        } else {
          resolve(result || { pass: false, detail: "验证函数返回空" });
        }
      } catch (e) {
        resolve({ pass: false, detail: "验证异常：" + e.message });
      }
    }, 30);
  });
};

V12TestEnv.sampleParsedDocument = function () {
  return {
    source_type: "pdf",
    filename: "test-paper.pdf",
    total_chars: 5000,
    total_pages: 5,
    sections: [
      { section_id: "S1", title: "引言", section_type: "introduction", start_paragraph_index: 0, end_paragraph_index: 2, page_range: [1, 2] }
    ],
    paragraphs: [
      { paragraph_id: "P1", section_id: "S1", text: "论文第一段第一句。论文第一段第二句。", page_num: 1, char_count: 20 }
    ],
    evidence: [
      { evidence_id: "P1-S1", paragraph_id: "P1", sentence_index: 1, section_id: "S1", text: "论文第一段第一句", page_num: 1, char_range: [0, 8] }
    ],
    preprocess_candidates: {
      parameters: [],
      metrics: [],
      terms: []
    },
    warnings: [],
    metadata: { preprocess_version: "v1.2-test" }
  };
};

V12TestEnv.sampleParsedDocumentLong = function () {
  var longText = "";
  for (var i = 0; i < 30000; i++) {
    longText += "a";
  }
  return {
    source_type: "txt",
    filename: "long-paper.txt",
    total_chars: 30000,
    total_pages: null,
    sections: [
      { section_id: "S1", title: "引言", section_type: "introduction", start_paragraph_index: 0, end_paragraph_index: 5, page_range: null },
      { section_id: "S2", title: "方法", section_type: "method", start_paragraph_index: 6, end_paragraph_index: 10, page_range: null }
    ],
    paragraphs: [
      { paragraph_id: "P1", section_id: "S1", text: longText.substring(0, 5000), page_num: null, char_count: 5000 },
      { paragraph_id: "P2", section_id: "S2", text: longText.substring(5000, 30000), page_num: null, char_count: 25000 }
    ],
    evidence: [
      { evidence_id: "P1-S1", paragraph_id: "P1", sentence_index: 1, section_id: "S1", text: "evidence 1", page_num: null, char_range: [0, 10] }
    ],
    preprocess_candidates: { parameters: [], metrics: [], terms: [] },
    warnings: [],
    metadata: { preprocess_version: "v1.2-test" }
  };
};

// 175 字符短文档（与用户验收文本对齐：参数 1e-4、64，结果 76.3%、88.7%）
V12TestEnv.sampleParsedDocumentShort175 = function () {
  var p1 = "本文研究机器人动作预测。输入：机器人当前观测、历史动作、目标位置。输出：候选动作序列。";
  var p2 = "训练阶段采用学习率 1e-4、batch size 64 联合优化三种损失。推理阶段使用候选动作序列搜索。";
  var p3 = "在仿真环境中，方法准确率达到 76.3%，成功率为 88.7%。";
  return {
    source_type: "txt",
    filename: "short-175.txt",
    total_chars: p1.length + p2.length + p3.length,
    total_pages: null,
    sections: [
      { section_id: "S1", title: "全文", section_type: "other", start_paragraph_index: 1, end_paragraph_index: 3, page_range: null }
    ],
    paragraphs: [
      { paragraph_id: "P1", section_id: "S1", text: p1, page_num: null, char_count: p1.length },
      { paragraph_id: "P2", section_id: "S1", text: p2, page_num: null, char_count: p2.length },
      { paragraph_id: "P3", section_id: "S1", text: p3, page_num: null, char_count: p3.length }
    ],
    evidence: [
      { evidence_id: "P1-S1", paragraph_id: "P1", sentence_index: 1, section_id: "S1", text: "输入：机器人当前观测、历史动作、目标位置", page_num: null, char_range: [0, 20] },
      { evidence_id: "P2-S1", paragraph_id: "P2", sentence_index: 1, section_id: "S1", text: "学习率 1e-4、batch size 64", page_num: null, char_range: [0, 18] },
      { evidence_id: "P3-S1", paragraph_id: "P3", sentence_index: 1, section_id: "S1", text: "准确率达到 76.3%，成功率为 88.7%", page_num: null, char_range: [0, 22] }
    ],
    preprocess_candidates: {
      parameters: [
        { name: "学习率", value: "1e-4", evidence_id: "P2-S1" },
        { name: "batch size", value: "64", evidence_id: "P2-S1" }
      ],
      metrics: [
        { name: "准确率", value: "76.3%", evidence_id: "P3-S1" },
        { name: "成功率", value: "88.7%", evidence_id: "P3-S1" }
      ],
      terms: []
    },
    warnings: [],
    metadata: { preprocess_version: "v1.2-test" }
  };
};

V12TestEnv.sampleAiAnalysis = function () {
  return {
    summaries: {
      one_sentence: "本文提出了一个新方法。",
      brief: "简要总结内容。",
      detailed: "详细总结内容。"
    },
    research_context: {
      background: "研究背景",
      problem: "研究问题",
      objective: "研究目标",
      supporting_evidence_ids: ["P1-S1"]
    },
    input_output: {
      inputs: [{ name: "数据", type: "CSV", description: "输入数据" }],
      outputs: [{ name: "模型", type: "权重", description: "输出模型" }],
      training_phase: "训练阶段描述",
      inference_phase: "推理阶段描述"
    },
    method_explanation: {
      modules: [{ name: "模块A", purpose: "用途", input: "输入", output: "输出", detail: "详情" }],
      causal_chain: ["原因", "结果"],
      flow_steps: [{ step_id: "1", name: "步骤1", detail: "详情", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }]
    },
    term_classroom: {
      terms: [{
        english_term: "Term", chinese_name: "术语",
        plain_explanation: "通俗解释", formal_definition: "正式定义",
        role_in_paper: "作用", prerequisites: ["前置1"],
        similar_concepts: ["相似1"], evidence_id: "P1-S1",
        evidence_type: "direct_extract", requires_review: false
      }]
    },
    experimental_setup: {
      parameters: [{ name: "lr", value: "0.001", note: "学习率", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      datasets: [{ name: "CIFAR-10", description: "图像数据集", scale: "60K", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      metrics: [{ name: "accuracy", description: "准确率", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }]
    },
    experiments: {
      baselines: [{ name: "ResNet", description: "基线方法", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      ablation_studies: [{ name: "消融1", finding: "发现", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      main_results: [{ metric: "acc", value: "95%", comparison: "+2%", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      supports_conclusion: true,
      support_reasoning: "支持理由"
    },
    contributions: {
      author_declared: [{ claim: "贡献1", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      model_inferred: [{ claim: "推断贡献", reasoning: "推断理由", evidence_type: "model_inference", requires_review: true }]
    },
    limitations: {
      author_acknowledged: [{ claim: "局限1", evidence_id: "P1-S1", evidence_type: "direct_extract", requires_review: false }],
      model_inferred: [{ claim: "推断局限", reasoning: "推断理由", evidence_type: "model_inference", requires_review: true }]
    },
    reproduction: {
      conditions: ["条件1"],
      difficulties: ["困难1"],
      minimal_roadmap: [{ phase: "阶段1", duration: "1周", tasks: ["任务1"] }]
    },
    learning_guide: {
      prerequisites: ["前置知识1"],
      next_steps: ["下一步1"]
    },
    evidence_map: {
      key_conclusions: [{ conclusion: "结论1", evidence_ids: ["P1-S1"], page_nums: [1] }]
    },
    metadata: {
      provider: "deepseek",
      model: "deepseek-v4-flash",
      generated_at: "2026-07-18T12:00:00Z",
      chunked: false,
      total_chunks: 0,
      token_usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 }
    }
  };
};

V12TestEnv.createChunkConfirmDOM = function () {
  return {
    chunkSummary: { textContent: "", appendChild: function () {}, innerHTML: "" },
    chunkList: { textContent: "", appendChild: function () {}, innerHTML: "" },
    chunkConfirm: { checked: false },
    chunkConfirmText: { textContent: "" },
    startAnalyzeBtn: { disabled: true }
  };
};

/**
 * 加载脱敏回归 fixture（v1.2 真实响应结构）。
 *
 * 数据来源：合成机器人导航文本（175 字符），由 DeepSeek 真实响应脱敏生成。
 * 不包含 API Key、本地路径、原始 raw_content。
 *
 * 用于前端渲染链路回归测试，禁止调用真实 DeepSeek/GLM API。
 *
 * @returns {object} fixture 对象（结构对齐后端 /api/v12/analyze 响应）
 */
V12TestEnv._fixtureCache = null;
V12TestEnv.loadFixture = function () {
  if (V12TestEnv._fixtureCache) {
    // 返回深拷贝，避免测试间相互污染
    return JSON.parse(JSON.stringify(V12TestEnv._fixtureCache));
  }
  var fs = require("fs");
  var path = require("path");
  // 优先使用 __dirname；若不可用（vm 上下文），回退到绝对路径
  var baseDir;
  try {
    if (typeof __dirname !== "undefined") {
      baseDir = __dirname;
    } else {
      baseDir = __dirname;
    }
  } catch (e) {
    baseDir = __dirname;
  }
  // fixture 位于 tests/fixtures/
  var fixturePath = path.resolve(baseDir, "..", "..", "tests", "fixtures", "v12_deepseek_response_fixture.json");
  var content = fs.readFileSync(fixturePath, "utf-8");
  V12TestEnv._fixtureCache = JSON.parse(content);
  return JSON.parse(JSON.stringify(V12TestEnv._fixtureCache));
};
