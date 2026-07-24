/**
 * ResearchFlow 版本管理。
 * 用于确保浏览器加载最新脚本，不缓存旧版本。
 */
var ResearchFlowVersion = ResearchFlowVersion || {};

ResearchFlowVersion.VERSION = "1.2.0";
ResearchFlowVersion.BUILD_DATE = "2026-07-23";

// 版本参数，用于静态资源 URL
ResearchFlowVersion.FILE_SUFFIX = "?v=" + ResearchFlowVersion.VERSION;

/**
 * 获取带版本参数的脚本路径。
 * @param {string} filename - 脚本文件名（如 "app.js"）
 * @returns {string} - 带版本参数的路径（如 "js/app.js?v=1.2.0"）
 */
ResearchFlowVersion.getScriptPath = function (filename) {
  return "js/" + filename + ResearchFlowVersion.FILE_SUFFIX;
};