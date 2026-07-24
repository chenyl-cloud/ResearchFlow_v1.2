/**
 * ResearchFlow 文档导入模块（v1.2 生产版）
 *
 * 支持 PDF/DOCX/TXT/MD 文件导入和直接粘贴文本。
 * PDF/DOCX 以原始二进制发送到后端解析端点，不使用 FormData。
 * TXT/MD 在浏览器 FileReader 读取后发送文本到 /api/parse/text。
 * 所有解析均调用真实后端，不使用 Mock 回退。
 *
 * 全局对象：DocumentImporter
 */

var DocumentImporter = DocumentImporter || {};

DocumentImporter._MAX_PDF_SIZE = 15 * 1024 * 1024;
DocumentImporter._MAX_DOCX_SIZE = 10 * 1024 * 1024;
DocumentImporter._MAX_TXT_SIZE = 2 * 1024 * 1024;
DocumentImporter._MAX_PASTE_LENGTH = 200000;

DocumentImporter.currentFile = null;
DocumentImporter.currentFileData = null;
DocumentImporter.currentFileText = null;
DocumentImporter.parsedDocument = null;
DocumentImporter.preprocessInput = null;
DocumentImporter.importType = null;

DocumentImporter._els = {};

DocumentImporter.init = function () {
  DocumentImporter._els.dropZone = document.getElementById("dropZone");
  DocumentImporter._els.fileInput = document.getElementById("fileInput");
  DocumentImporter._els.browseFileBtn = document.getElementById("browseFileBtn");
  DocumentImporter._els.pasteInput = document.getElementById("pasteInput");
  DocumentImporter._els.pasteCharCount = document.getElementById("pasteCharCount");
  DocumentImporter._els.fileInfo = document.getElementById("fileInfo");
  DocumentImporter._els.importStatus = document.getElementById("importStatus");
  DocumentImporter._els.toStep3Btn = document.getElementById("toStep3Btn");

  DocumentImporter._bindEvents();
};

DocumentImporter._bindEvents = function () {
  if (DocumentImporter._els.browseFileBtn) {
    DocumentImporter._els.browseFileBtn.addEventListener("click", function () {
      if (DocumentImporter._els.fileInput) {
        DocumentImporter._els.fileInput.value = "";
        DocumentImporter._els.fileInput.click();
      }
    });
  }

  if (DocumentImporter._els.fileInput) {
    DocumentImporter._els.fileInput.addEventListener("change", function (evt) {
      var file = evt.target.files && evt.target.files[0];
      if (file) {
        DocumentImporter._handleFile(file);
      }
    });
  }

  if (DocumentImporter._els.dropZone) {
    DocumentImporter._els.dropZone.addEventListener("dragover", function (evt) {
      evt.preventDefault();
      evt.stopPropagation();
      DocumentImporter._els.dropZone.classList.add("drag-over");
    });

    DocumentImporter._els.dropZone.addEventListener("dragleave", function (evt) {
      evt.preventDefault();
      evt.stopPropagation();
      DocumentImporter._els.dropZone.classList.remove("drag-over");
    });

    DocumentImporter._els.dropZone.addEventListener("drop", function (evt) {
      evt.preventDefault();
      evt.stopPropagation();
      DocumentImporter._els.dropZone.classList.remove("drag-over");
      var file = evt.dataTransfer && evt.dataTransfer.files && evt.dataTransfer.files[0];
      if (file) {
        DocumentImporter._handleFile(file);
      }
    });
  }

  if (DocumentImporter._els.pasteInput) {
    DocumentImporter._els.pasteInput.addEventListener("input", DocumentImporter._updatePasteCharCount);
  }

  var importTabs = document.querySelectorAll(".import-tab");
  for (var i = 0; i < importTabs.length; i++) {
    importTabs[i].addEventListener("click", function (evt) {
      var tabName = evt.target.getAttribute("data-import-tab");
      DocumentImporter._switchImportTab(tabName);
    });
  }

  DocumentImporter._updatePasteCharCount();
};

DocumentImporter._switchImportTab = function (tabName) {
  var tabs = document.querySelectorAll(".import-tab");
  for (var i = 0; i < tabs.length; i++) {
    var tab = tabs[i];
    var name = tab.getAttribute("data-import-tab");
    if (name === tabName) {
      tab.classList.add("active");
    } else {
      tab.classList.remove("active");
    }
  }

  var contents = document.querySelectorAll(".import-tab-content");
  for (var j = 0; j < contents.length; j++) {
    var content = contents[j];
    var id = content.id;
    if (id === "importTab-" + tabName) {
      content.style.display = "";
    } else {
      content.style.display = "none";
    }
  }
};

DocumentImporter._updatePasteCharCount = function () {
  if (!DocumentImporter._els.pasteInput || !DocumentImporter._els.pasteCharCount) return;
  var len = DocumentImporter._els.pasteInput.value.length;
  DocumentImporter._els.pasteCharCount.textContent = "字符数：" + len;

  if (len > 0 && len <= DocumentImporter._MAX_PASTE_LENGTH) {
    DocumentImporter.importType = "paste";
    DocumentImporter.currentFile = null;
    DocumentImporter.currentFileText = DocumentImporter._els.pasteInput.value;
    DocumentImporter._enableNextStep(true);
  } else {
    DocumentImporter._enableNextStep(false);
  }
};

DocumentImporter._handleFile = function (file) {
  var fileName = file.name || "";
  var ext = fileName.split(".").pop().toLowerCase();

  var sizeLimit = 0;
  if (ext === "pdf") {
    sizeLimit = DocumentImporter._MAX_PDF_SIZE;
  } else if (ext === "docx") {
    sizeLimit = DocumentImporter._MAX_DOCX_SIZE;
  } else if (ext === "txt" || ext === "md") {
    sizeLimit = DocumentImporter._MAX_TXT_SIZE;
  } else {
    DocumentImporter._setImportStatus("不支持的文件格式：." + ext + "。支持 PDF、DOCX、TXT、Markdown。", "error");
    return;
  }

  if (file.size > sizeLimit) {
    var sizeMB = (file.size / (1024 * 1024)).toFixed(2);
    var limitMB = (sizeLimit / (1024 * 1024)).toFixed(0);
    DocumentImporter._setImportStatus("文件过大（" + sizeMB + " MB），" + ext.toUpperCase() + " 最大支持 " + limitMB + " MB", "error");
    return;
  }

  DocumentImporter.currentFile = file;
  DocumentImporter.importType = ext;
  DocumentImporter._showFileInfo(file);
  DocumentImporter._setImportStatus("文件已选择：" + fileName, "success");

  if (ext === "txt" || ext === "md") {
    DocumentImporter._readTextFile(file);
  } else {
    DocumentImporter._readBinaryFile(file);
  }
};

DocumentImporter._readTextFile = function (file) {
  DocumentImporter._setImportStatus("正在读取文件...", "info");
  var reader = new FileReader();

  reader.onload = function (e) {
    var text = e.target.result;
    if (typeof text !== "string") {
      DocumentImporter._setImportStatus("文件内容无法读取为文本", "error");
      return;
    }
    DocumentImporter.currentFileText = text;
    DocumentImporter.currentFileData = null;
    DocumentImporter._setImportStatus("文件读取成功（" + text.length + " 字符）", "success");
    DocumentImporter._enableNextStep(true);
  };

  reader.onerror = function () {
    DocumentImporter._setImportStatus("文件读取失败", "error");
    DocumentImporter._enableNextStep(false);
  };

  reader.readAsText(file, "UTF-8");
};

DocumentImporter._readBinaryFile = function (file) {
  DocumentImporter._setImportStatus("正在读取文件...", "info");
  var reader = new FileReader();

  reader.onload = function (e) {
    var arrayBuffer = e.target.result;
    if (!arrayBuffer) {
      DocumentImporter._setImportStatus("文件读取失败", "error");
      return;
    }
    DocumentImporter.currentFileData = arrayBuffer;
    DocumentImporter.currentFileText = null;
    DocumentImporter._setImportStatus("文件读取成功（" + (file.size / 1024).toFixed(1) + " KB）", "success");
    DocumentImporter._enableNextStep(true);
  };

  reader.onerror = function () {
    DocumentImporter._setImportStatus("文件读取失败", "error");
    DocumentImporter._enableNextStep(false);
  };

  reader.readAsArrayBuffer(file);
};

DocumentImporter._showFileInfo = function (file) {
  if (!DocumentImporter._els.fileInfo) return;
  DocumentImporter._els.fileInfo.style.display = "";
  DocumentImporter._els.fileInfo.textContent = "";

  var infoText = "文件名：" + (file.name || "—") +
    "　大小：" + (file.size / 1024).toFixed(1) + " KB" +
    "　类型：" + (file.type || "未知");
  DocumentImporter._els.fileInfo.textContent = infoText;
};

DocumentImporter._setImportStatus = function (message, type) {
  if (!DocumentImporter._els.importStatus) return;
  DocumentImporter._els.importStatus.textContent = message;
  DocumentImporter._els.importStatus.className = "import-status";
  if (type) {
    DocumentImporter._els.importStatus.classList.add("status-" + type);
  }
};

DocumentImporter._enableNextStep = function (enabled) {
  if (DocumentImporter._els.toStep3Btn) {
    DocumentImporter._els.toStep3Btn.disabled = !enabled;
  }
};

DocumentImporter.parseDocument = function (callback) {
  if (!DocumentImporter.importType) {
    if (callback) callback({ error: "未选择导入方式" }, null);
    return;
  }

  DocumentImporter._setImportStatus("正在解析文档...", "info");

  var ext = DocumentImporter.importType;

  if (ext === "paste" || ext === "txt" || ext === "md") {
    DocumentImporter._parseText(callback);
  } else if (ext === "pdf") {
    DocumentImporter._parsePdf(callback);
  } else if (ext === "docx") {
    DocumentImporter._parseDocx(callback);
  } else {
    if (callback) callback({ error: "不支持的文件类型" }, null);
  }
};

DocumentImporter._parseText = function (callback) {
  var text = DocumentImporter.currentFileText || "";
  var filename = DocumentImporter.currentFile ? DocumentImporter.currentFile.name : "粘贴文本.txt";
  var sourceType = DocumentImporter.importType === "paste" ? "paste" : DocumentImporter.importType;

  fetch("/api/parse/text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: text, filename: filename, source_type: sourceType })
  })
    .then(function (res) {
      return DocumentImporter._handleHttpResponse(res, callback);
    })
    .then(function (data) {
      if (data && data.status === "ok") {
        DocumentImporter.parsedDocument = null;
        DocumentImporter.preprocessInput = {
          source_type: sourceType,
          filename: filename,
          text: text
        };
        DocumentImporter._setImportStatus("解析完成（" + (data.total_chars || text.length) + " 字符）", "success");
        if (callback) callback(null, data);
      } else {
        var errMsg = (data && data.message) ? data.message : "解析失败";
        DocumentImporter._setImportStatus("解析失败：" + errMsg, "error");
        if (callback) callback({ error: errMsg }, null);
      }
    })
    .catch(function (err) {
      var msg = DocumentImporter._formatNetworkError(err);
      DocumentImporter._setImportStatus("解析请求失败：" + msg, "error");
      if (callback) callback({ error: msg }, null);
    });
};

DocumentImporter._parsePdf = function (callback) {
  if (!DocumentImporter.currentFileData) {
    if (callback) callback({ error: "文件数据不存在" }, null);
    return;
  }

  var filename = DocumentImporter.currentFile ? DocumentImporter.currentFile.name : "未命名.pdf";

  fetch("/api/parse/pdf?filename=" + encodeURIComponent(filename), {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: DocumentImporter.currentFileData
  })
    .then(function (res) {
      return DocumentImporter._handleHttpResponse(res, callback);
    })
    .then(function (data) {
      if (data && data.status === "ok") {
        DocumentImporter.parsedDocument = null;
        DocumentImporter.preprocessInput = {
          source_type: "pdf",
          filename: filename,
          pages: data.pages || []
        };
        var qualityInfo = data.extraction_quality || "good";
        DocumentImporter._setImportStatus("解析完成（" + data.total_pages + " 页，" + data.total_chars + " 字符，质量：" + qualityInfo + "）", "success");
        if (callback) callback(null, data);
      } else {
        var errMsg = (data && data.message) ? data.message : "解析失败";
        DocumentImporter._setImportStatus("解析失败：" + errMsg, "error");
        if (callback) callback({ error: errMsg }, null);
      }
    })
    .catch(function (err) {
      var msg = DocumentImporter._formatNetworkError(err);
      DocumentImporter._setImportStatus("解析请求失败：" + msg, "error");
      if (callback) callback({ error: msg }, null);
    });
};

DocumentImporter._parseDocx = function (callback) {
  if (!DocumentImporter.currentFileData) {
    if (callback) callback({ error: "文件数据不存在" }, null);
    return;
  }

  var filename = DocumentImporter.currentFile ? DocumentImporter.currentFile.name : "未命名.docx";

  fetch("/api/parse/docx?filename=" + encodeURIComponent(filename), {
    method: "POST",
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
    body: DocumentImporter.currentFileData
  })
    .then(function (res) {
      return DocumentImporter._handleHttpResponse(res, callback);
    })
    .then(function (data) {
      if (data && data.status === "ok") {
        DocumentImporter.parsedDocument = null;
        DocumentImporter.preprocessInput = {
          source_type: "docx",
          filename: filename,
          blocks: data.blocks || []
        };
        DocumentImporter._setImportStatus("解析完成（" + data.total_blocks + " 块，" + data.total_chars + " 字符）", "success");
        if (callback) callback(null, data);
      } else {
        var errMsg = (data && data.message) ? data.message : "解析失败";
        DocumentImporter._setImportStatus("解析失败：" + errMsg, "error");
        if (callback) callback({ error: errMsg }, null);
      }
    })
    .catch(function (err) {
      var msg = DocumentImporter._formatNetworkError(err);
      DocumentImporter._setImportStatus("解析请求失败：" + msg, "error");
      if (callback) callback({ error: msg }, null);
    });
};

DocumentImporter._handleHttpResponse = function (res, callback) {
  if (res.status === 413) {
    return Promise.resolve({ status: "error", message: "文件或文本超过大小限制" });
  }
  if (res.status === 415) {
    return Promise.resolve({ status: "error", message: "Content-Type 不正确" });
  }
  if (res.status >= 500) {
    return res.json().catch(function () {
      return { status: "error", message: "服务器内部错误" };
    });
  }
  return res.json();
};

DocumentImporter._formatNetworkError = function (err) {
  if (err && err.message) {
    var msg = err.message;
    if (msg.indexOf("Failed to fetch") >= 0 || msg.indexOf("NetworkError") >= 0) {
      return "无法连接到后端服务（请确认本地后端已启动）";
    }
    return msg;
  }
  return String(err || "未知错误");
};

DocumentImporter.clear = function () {
  DocumentImporter.currentFile = null;
  DocumentImporter.currentFileData = null;
  DocumentImporter.currentFileText = null;
  DocumentImporter.parsedDocument = null;
  DocumentImporter.preprocessInput = null;
  DocumentImporter.importType = null;

  if (DocumentImporter._els.fileInput) {
    DocumentImporter._els.fileInput.value = "";
  }
  if (DocumentImporter._els.pasteInput) {
    DocumentImporter._els.pasteInput.value = "";
  }
  if (DocumentImporter._els.fileInfo) {
    DocumentImporter._els.fileInfo.style.display = "none";
    DocumentImporter._els.fileInfo.textContent = "";
  }
  if (DocumentImporter._els.importStatus) {
    DocumentImporter._els.importStatus.textContent = "";
    DocumentImporter._els.importStatus.className = "import-status";
  }
  if (DocumentImporter._els.pasteCharCount) {
    DocumentImporter._els.pasteCharCount.textContent = "字符数：0";
  }
  DocumentImporter._enableNextStep(false);
};

DocumentImporter.getFullText = function () {
  if (!DocumentImporter.preprocessInput) return "";

  var input = DocumentImporter.preprocessInput;
  if (input.pages && input.pages.length > 0) {
    var texts = [];
    for (var i = 0; i < input.pages.length; i++) {
      texts.push(input.pages[i].text || "");
    }
    return texts.join("\n\n");
  } else if (input.blocks && input.blocks.length > 0) {
    var blockTexts = [];
    for (var j = 0; j < input.blocks.length; j++) {
      blockTexts.push(input.blocks[j].text || "");
    }
    return blockTexts.join("\n\n");
  }
  return input.text || "";
};

DocumentImporter.getPreprocessInput = function () {
  return DocumentImporter.preprocessInput;
};

DocumentImporter.getParsedDocument = function () {
  return DocumentImporter.parsedDocument;
};

DocumentImporter.setParsedDocument = function (doc) {
  DocumentImporter.parsedDocument = doc;
};

DocumentImporter.getEvidenceById = function (evidenceId) {
  if (!DocumentImporter.parsedDocument || !evidenceId) return { valid: false };

  var doc = DocumentImporter.parsedDocument;
  var evidence = doc.evidence || [];

  for (var i = 0; i < evidence.length; i++) {
    if (evidence[i].evidence_id === evidenceId) {
      var ev = evidence[i];
      var result = {
        valid: true,
        evidence_id: evidenceId,
        text: ev.text || "",
        page_num: ev.page_num || null,
        paragraph_id: ev.paragraph_id || null,
        section_id: ev.section_id || null
      };
      return result;
    }
  }

  return { valid: false };
};
