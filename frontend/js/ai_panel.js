/**
 * ResearchFlow AI 面板交互逻辑（v1.2 简化版）
 *
 * 管理 Provider 选择、API Key 管理、模型配置。
 * 所有动态文本均使用 textContent / createElement，绝不使用 innerHTML 拼接用户内容。
 * API Key 仅通过 fetch 发送至本地后端内存，不使用 localStorage/sessionStorage/IndexedDB/Cookie。
 * 发送至后端后立即清空输入框，不在前端持久化任何敏感信息。
 * 所有 AI 操作均由用户主动点击按钮触发，不自动发送任何请求。
 *
 * 全局对象：AIPanel
 * 编码：UTF-8
 */

var AIPanel = AIPanel || {};

// =========================================================================
// AIPanel 状态
// =========================================================================

/** @type {string} 当前 Provider：deepseek | glm */
AIPanel.currentProvider = "deepseek";

/** @type {string} 当前模型名称 */
AIPanel.currentModel = "";

/** @type {boolean} Key 是否已设置 */
AIPanel.hasKey = false;

/** @type {object} DOM 元素引用 */
AIPanel._els = {};

// =========================================================================
// 1. AIPanel.init — 初始化：获取 DOM 元素、绑定事件
// =========================================================================

AIPanel.init = function () {
  AIPanel._els.providerRadios = document.querySelectorAll('input[name="provider"]');
  AIPanel._els.modelInput = document.getElementById("modelInput");
  AIPanel._els.apiKeyInput = document.getElementById("apiKeyInput");
  AIPanel._els.setKeyBtn = document.getElementById("setKeyBtn");
  AIPanel._els.clearKeyBtn = document.getElementById("clearKeyBtn");
  AIPanel._els.testConnBtn = document.getElementById("testConnBtn");
  AIPanel._els.keyStatus = document.getElementById("keyStatus");
  AIPanel._els.toStep2Btn = document.getElementById("toStep2Btn");
  AIPanel._els.glmKeyHint = document.getElementById("glmKeyHint");

  AIPanel._bindEvents();
  AIPanel._setDefaultModel();
  AIPanel._refreshKeyStatus();
  AIPanel._updateProviderHint();
};

// =========================================================================
// 2. 事件绑定
// =========================================================================

AIPanel._bindEvents = function () {
  for (var i = 0; i < AIPanel._els.providerRadios.length; i++) {
    AIPanel._els.providerRadios[i].addEventListener("change", function (evt) {
      AIPanel.currentProvider = evt.target.value;
      AIPanel._setDefaultModel();
      AIPanel._refreshKeyStatus();
      AIPanel._updateProviderHint();
    });
  }

  if (AIPanel._els.modelInput) {
    AIPanel._els.modelInput.addEventListener("input", function () {
      AIPanel.currentModel = AIPanel._els.modelInput.value.trim();
    });
  }

  if (AIPanel._els.setKeyBtn) {
    AIPanel._els.setKeyBtn.addEventListener("click", AIPanel._setKey);
  }

  if (AIPanel._els.clearKeyBtn) {
    AIPanel._els.clearKeyBtn.addEventListener("click", AIPanel._clearKey);
  }

  if (AIPanel._els.testConnBtn) {
    AIPanel._els.testConnBtn.addEventListener("click", AIPanel._testConnection);
  }
};

// =========================================================================
// 3. 默认模型设置
// =========================================================================

AIPanel._setDefaultModel = function () {
  if (AIPanel.currentProvider === "deepseek") {
    AIPanel.currentModel = "deepseek-v4-flash";
  } else if (AIPanel.currentProvider === "glm") {
    AIPanel.currentModel = "glm-4.7-flash";
  }

  if (AIPanel._els.modelInput) {
    AIPanel._els.modelInput.value = AIPanel.currentModel;
  }
};

/**
 * 根据当前 Provider 显示/隐藏对应提示。
 */
AIPanel._updateProviderHint = function () {
  if (AIPanel._els.glmKeyHint) {
    AIPanel._els.glmKeyHint.style.display =
      AIPanel.currentProvider === "glm" ? "" : "none";
  }
};

// =========================================================================
// 4. 状态显示辅助函数
// =========================================================================

/**
 * 设置 Key 状态显示。
 * @param {string} message
 * @param {string} cssClass - status-success | status-error | status-warning | status-info
 */
AIPanel._setStatus = function (message, cssClass) {
  if (!AIPanel._els.keyStatus) return;
  AIPanel._els.keyStatus.style.display = "";
  AIPanel._els.keyStatus.className = "key-status " + (cssClass || "");
  AIPanel._els.keyStatus.textContent = (message != null) ? message : "";
};

/**
 * 更新下一步按钮状态。
 */
AIPanel._updateNextButton = function () {
  if (!AIPanel._els.toStep2Btn) return;
  AIPanel._els.toStep2Btn.disabled = !AIPanel.hasKey;
};

// =========================================================================
// 5. API Key 管理（设置 / 清除 / 测试连接 / 查询状态）
// =========================================================================

/**
 * 设置 API Key：将 Key 发送至后端内存，立即清空输入框。
 */
AIPanel._setKey = function () {
  if (!AIPanel.currentProvider) {
    AIPanel._setStatus("请先选择 AI 提供商", "status-warning");
    return;
  }

  var apiKey = AIPanel._els.apiKeyInput.value;
  if (!apiKey || !apiKey.trim()) {
    AIPanel._setStatus("请输入 API Key", "status-warning");
    return;
  }

  AIPanel._setStatus("正在设置 Key...", "status-info");

  fetch("/api/keys/" + encodeURIComponent(AIPanel.currentProvider), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey: apiKey.trim() })
  })
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(function (data) {
      AIPanel._els.apiKeyInput.value = "";
      if (data && data.status === "ok") {
        AIPanel.hasKey = true;
        AIPanel._setStatus("Key 设置成功（仅保存在后端内存）", "status-success");
        AIPanel._updateNextButton();
      } else {
        AIPanel._setStatus("Key 设置失败：" + ((data && data.message) ? data.message : "未知错误"), "status-error");
      }
    })
    .catch(function (err) {
      AIPanel._els.apiKeyInput.value = "";
      AIPanel._setStatus("设置 Key 失败：" + (err.message || err) + "（请确认本地后端已启动）", "status-error");
    });
};

/**
 * 清除 API Key：通知后端删除内存中的 Key。
 */
AIPanel._clearKey = function () {
  if (!AIPanel.currentProvider) {
    AIPanel._setStatus("请先选择 AI 提供商", "status-warning");
    return;
  }

  AIPanel._setStatus("正在清除 Key...", "status-info");

  fetch("/api/keys/" + encodeURIComponent(AIPanel.currentProvider), {
    method: "DELETE"
  })
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(function (data) {
      AIPanel._els.apiKeyInput.value = "";
      if (data && data.status === "ok") {
        AIPanel.hasKey = false;
        AIPanel._setStatus("Key 已清除", "status-success");
        AIPanel._updateNextButton();
      } else {
        AIPanel._setStatus("清除 Key 失败：" + ((data && data.message) ? data.message : "未知错误"), "status-error");
      }
    })
    .catch(function (err) {
      AIPanel._setStatus("清除 Key 失败：" + (err.message || err) + "（请确认本地后端已启动）", "status-error");
    });
};

/**
 * 公共方法：清除当前 Provider 的 Key（供其他模块调用）。
 */
AIPanel.clearKey = function () {
  AIPanel._clearKey();
};

/**
 * 根据 error_type 返回中文错误类型描述。
 * @param {string} errorType
 * @returns {string}
 */
AIPanel._formatErrorType = function (errorType) {
  var typeMap = {
    rate_limited: "请求频率受限",
    rate_limit: "请求频率受限",
    timeout: "请求超时",
    auth_failed: "Key 无效",
    insufficient_balance: "余额不足",
    permission_denied: "无模型权限"
  };
  return typeMap[errorType] || "";
};

/**
 * 从响应数据中提取最合适的错误消息。
 * 优先级：data.message > data.detail.message > data.error.message > fallback
 * @param {object} data
 * @param {string} fallback
 * @returns {string}
 */
AIPanel._extractErrorMessage = function (data, fallback) {
  if (!data) return fallback;
  if (typeof data.message === "string" && data.message) return data.message;
  if (data.detail && typeof data.detail.message === "string" && data.detail.message) {
    return data.detail.message;
  }
  if (data.error && typeof data.error.message === "string" && data.error.message) {
    return data.error.message;
  }
  return fallback;
};

/**
 * 测试连接：向后端发送测试请求，验证 Key 和模型可用性。
 * - 点击后立即禁用按钮，防止连续点击触发限流
 * - HTTP 非 2xx 时也读取 JSON 响应
 * - 显示后端返回的真实错误信息
 * - 不自动重试、不自动切换 Provider、不清除 Key
 */
AIPanel._testConnection = function () {
  if (!AIPanel.currentProvider) {
    AIPanel._setStatus("请先选择 AI 提供商", "status-warning");
    return;
  }

  var model = AIPanel._els.modelInput.value.trim();
  if (!model) {
    AIPanel._setStatus("请输入模型名称", "status-warning");
    return;
  }

  // 防止连续点击
  var btn = AIPanel._els.testConnBtn;
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;

  AIPanel._setStatus("正在测试连接...", "status-info");

  fetch("/api/providers/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: AIPanel.currentProvider,
      model: model
    })
  })
    .then(function (res) {
      // HTTP 非 2xx 时也读取 JSON 响应
      return res.json().then(function (data) {
        if (res.ok && data && data.status === "ok") {
          AIPanel.hasKey = true;
          AIPanel._setStatus(
            "连接测试成功（" + (data.provider || AIPanel.currentProvider) + "）",
            "status-success"
          );
          AIPanel._updateNextButton();
        } else {
          AIPanel.hasKey = false;
          var msg = AIPanel._extractErrorMessage(data, "连接测试失败");
          var typeLabel = AIPanel._formatErrorType(data && data.error_type);
          var fullMsg = typeLabel ? "[" + typeLabel + "] " + msg : msg;
          AIPanel._setStatus(fullMsg, "status-error");
          AIPanel._updateNextButton();
        }
      }).catch(function () {
        // JSON 解析失败，显示 HTTP 状态
        AIPanel.hasKey = false;
        AIPanel._setStatus("连接测试失败：HTTP " + res.status, "status-error");
        AIPanel._updateNextButton();
      });
    })
    .catch(function (err) {
      AIPanel.hasKey = false;
      AIPanel._setStatus("连接测试失败：" + (err.message || err), "status-error");
      AIPanel._updateNextButton();
    })
    .finally(function () {
      if (btn) btn.disabled = false;
    });
};

/**
 * 查询后端 Key 状态（不返回 Key 本身，仅返回是否已设置）。
 */
AIPanel._refreshKeyStatus = function () {
  if (!AIPanel.currentProvider) return;

  fetch("/api/keys/" + encodeURIComponent(AIPanel.currentProvider) + "/status", {
    method: "GET"
  })
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(function (data) {
      if (data && data.hasKey) {
        AIPanel.hasKey = true;
        AIPanel._setStatus("Key 状态：已设置（" + (data.provider || AIPanel.currentProvider) + "）", "status-success");
      } else {
        AIPanel.hasKey = false;
        AIPanel._setStatus("Key 状态：未设置", "status-warning");
      }
      AIPanel._updateNextButton();
    })
    .catch(function (err) {
      AIPanel.hasKey = false;
      AIPanel._setStatus("无法查询 Key 状态：" + (err.message || err) + "（请确认本地后端已启动）", "status-error");
      AIPanel._updateNextButton();
    });
};

// =========================================================================
// 6. 公共方法：获取当前配置
// =========================================================================

/**
 * 获取当前 Provider。
 * @returns {string}
 */
AIPanel.getProvider = function () {
  return AIPanel.currentProvider;
};

/**
 * 获取当前模型名称。
 * @returns {string}
 */
AIPanel.getModel = function () {
  return AIPanel.currentModel || "";
};

// =========================================================================
// v1.1 兼容存根（保持向后兼容性，v1.2 功能移至 document_importer.js / exporter.js）
// =========================================================================

/** @type {number} v1.1 兼容：最大文件大小（2 MB）*/
AIPanel._MAX_FILE_SIZE = 2 * 1024 * 1024;

/**
 * v1.1 兼容：文件选择触发（v1.2 请使用 DocumentImporter）。
 */
AIPanel._triggerFileInput = function () {
  var input = document.getElementById("fileInput");
  if (input) input.click();
};

/**
 * v1.1 兼容：文件选中处理（v1.2 请使用 DocumentImporter）。
 * 支持 .txt 和 .md 格式，使用 FileReader 读取。
 */
AIPanel._onFileSelected = function (evt) {
  var files = evt.target && evt.target.files;
  if (!files || files.length === 0) return;
  var file = files[0];
  var name = file.name.toLowerCase();
  if (name.indexOf(".txt") < 0 && name.indexOf(".md") < 0) {
    return;
  }
  if (file.size > AIPanel._MAX_FILE_SIZE) {
    return;
  }
  var reader = new FileReader();
  reader.onload = function (e) {
    var text = e.target && e.target.result;
    if (text && typeof App !== "undefined" && App.importText) {
      App.importText(text, file.name);
    }
  };
  reader.readAsText(file, "UTF-8");
};

/**
 * v1.1 兼容：JSON 导出下载（v1.2 请使用 Exporter.downloadV12Json）。
 */
AIPanel._downloadJson = function (data, filename) {
  var jsonStr = JSON.stringify(data, null, 2);
  var blob = new Blob([jsonStr], { type: "application/json" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = filename || "researchflow_result.json";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
