/**
 * ResearchFlow v1.2 集成测试运行器（Node.js）
 *
 * 加载所有生产前端 JS 文件到 vm 上下文，然后运行 V12_TEST_CASES。
 * 支持同步和异步（Promise-based）测试用例。
 *
 * 用法：node run_v12_integration_tests.js
 */

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const baseDir = path.resolve(__dirname, '..', 'js');
const testDir = __dirname;

// ============================================================
// 1. 最小 DOM mock
// ============================================================

function createMockElement(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    style: {},
    className: '',
    textContent: '',
    innerHTML: '',
    value: '',
    checked: false,
    disabled: false,
    children: [],
    attributes: {},
    classList: {
      _classes: [],
      add: function (c) { this._classes.push(c); },
      remove: function (c) {
        const i = this._classes.indexOf(c);
        if (i >= 0) this._classes.splice(i, 1);
      },
      toggle: function (c) {
        const i = this._classes.indexOf(c);
        if (i >= 0) this._classes.splice(i, 1);
        else this._classes.push(c);
      },
      contains: function (c) { return this._classes.indexOf(c) >= 0; }
    },
    setAttribute: function (k, v) { this.attributes[k] = v; },
    getAttribute: function (k) { return this.attributes[k] || null; },
    appendChild: function (child) { this.children.push(child); return child; },
    removeChild: function (child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      return child;
    },
    addEventListener: function () {},
    removeEventListener: function () {},
    querySelectorAll: function () { return []; },
    querySelector: function () { return null; }
  };
  return el;
}

const domElements = {};

const documentMock = {
  getElementById: function (id) {
    return domElements[id] || null;
  },
  createElement: createMockElement,
  createTextNode: function (text) { return { textContent: text }; },
  querySelectorAll: function () { return []; },
  querySelector: function () { return null; },
  addEventListener: function () {}
};

const windowMock = {
  scrollTo: function () {},
  addEventListener: function () {}
};

// ============================================================
// 2. vm 上下文
// ============================================================

const context = {
  console: console,
  document: documentMock,
  window: windowMock,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  setInterval: setInterval,
  clearInterval: clearInterval,
  Date: Date,
  JSON: JSON,
  Math: Math,
  Array: Array,
  Object: Object,
  String: String,
  Number: Number,
  Boolean: Boolean,
  RegExp: RegExp,
  Error: Error,
  TypeError: TypeError,
  Promise: Promise,
  ArrayBuffer: ArrayBuffer,
  Uint8Array: Uint8Array,
  Blob: function () { return {}; },
  FileReader: function () {
    return {
      readAsText: function () {},
      readAsArrayBuffer: function () {},
      onload: null,
      onerror: null
    };
  },
  URL: {
    createObjectURL: function () { return 'blob:mock'; },
    revokeObjectURL: function () {}
  },
  fetch: function () {
    return Promise.reject(new Error('fetch not configured — call V12TestEnv.setFetch first'));
  },
  require: require,
  __dirname: __dirname,
  __filename: __filename,
  module: module,
  exports: exports,
  process: process,
  isNaN: isNaN,
  isFinite: isFinite,
  parseInt: parseInt,
  parseFloat: parseFloat,
  encodeURIComponent: encodeURIComponent,
  decodeURIComponent: decodeURIComponent,
  encodeURI: encodeURI,
  decodeURI: decodeURI,
  undefined: undefined,
  NaN: NaN,
  Infinity: Infinity
};

// 让 global / window / globalThis 都指向 context，使 V12TestEnv.setFetch 生效
context.global = context;
context.globalThis = context;
// window 需要保留 scrollTo/addEventListener，同时也能访问 fetch 等
context.window = Object.assign({}, windowMock, {
  fetch: function () { return context.fetch.apply(null, arguments); },
  FileReader: context.FileReader,
  URL: context.URL,
  Blob: context.Blob,
  setTimeout: setTimeout,
  document: documentMock
});

vm.createContext(context);

// 让 domElements 可被测试通过 V12TestEnv.setDocumentById 访问
// （测试文件中 V12TestEnv._domElements 直接操作同一对象）
context.V12TestEnv = context.V12TestEnv || {};
// 注意：测试文件会重新定义 V12TestEnv，所以这里不需要预先设置

// ============================================================
// 3. 加载生产 JS 文件
// ============================================================

const productionFiles = [
  path.join(baseDir, 'document_importer.js'),
  path.join(baseDir, 'ai_panel.js'),
  path.join(baseDir, 'chunk_confirm_dialog.js'),
  path.join(baseDir, 'explanation_renderer.js'),
  path.join(baseDir, 'exporter.js'),
  path.join(baseDir, 'app.js')
];

console.log('=== Loading production JS files ===');
for (const f of productionFiles) {
  const code = fs.readFileSync(f, 'utf8');
  try {
    vm.runInContext(code, context, { filename: f });
    console.log('  OK: ' + path.basename(f));
  } catch (e) {
    console.error('  FAIL: ' + path.basename(f) + ' — ' + e.message);
    console.error(e.stack);
    process.exit(1);
  }
}

// ============================================================
// 4. 加载测试文件
// ============================================================

const testFile = path.join(testDir, 'test_v12_integration.js');
console.log('\n=== Loading test file ===');
const testCode = fs.readFileSync(testFile, 'utf8');
try {
  vm.runInContext(testCode, context, { filename: testFile });
  console.log('  OK: test_v12_integration.js');
} catch (e) {
  console.error('  FAIL: test_v12_integration.js — ' + e.message);
  console.error(e.stack);
  process.exit(1);
}

// ============================================================
// 5. 运行测试
// ============================================================

const V12_TEST_CASES = context.V12_TEST_CASES;
const V12TestEnv = context.V12TestEnv;

if (!V12_TEST_CASES || V12_TEST_CASES.length === 0) {
  console.error('No V12_TEST_CASES found');
  process.exit(1);
}

console.log('\n=== Running v1.2 integration tests ===');
console.log('Total test cases:', V12_TEST_CASES.length);

let pass = 0, fail = 0;
const failures = [];

async function runTests() {
  for (let i = 0; i < V12_TEST_CASES.length; i++) {
    const tc = V12_TEST_CASES[i];

    // 每个测试前重置环境
    if (V12TestEnv && V12TestEnv.resetAll) {
      V12TestEnv.resetAll();
    }

    try {
      const result = tc.fn();

      // 支持 Promise 返回值
      if (result && typeof result.then === 'function') {
        const resolved = await result;
        if (resolved && resolved.pass) {
          pass++;
          console.log('[' + (i + 1) + '] PASS: ' + tc.name);
        } else {
          fail++;
          const detail = (resolved && resolved.detail) ? resolved.detail : '未知错误';
          console.log('[' + (i + 1) + '] FAIL: ' + tc.name + ' — ' + detail);
          failures.push({ name: tc.name, detail: detail });
        }
      } else if (result && result.pass) {
        pass++;
        console.log('[' + (i + 1) + '] PASS: ' + tc.name);
      } else {
        fail++;
        const detail = (result && result.detail) ? result.detail : '未知错误';
        console.log('[' + (i + 1) + '] FAIL: ' + tc.name + ' — ' + detail);
        failures.push({ name: tc.name, detail: detail });
      }
    } catch (e) {
      fail++;
      console.log('[' + (i + 1) + '] FAIL: ' + tc.name + ' — Exception: ' + e.message);
      failures.push({ name: tc.name, detail: 'Exception: ' + e.message });
    }
  }

  console.log('\n=== Summary ===');
  console.log('Pass:', pass);
  console.log('Fail:', fail);
  console.log('Total:', pass + fail);

  if (fail > 0) {
    console.log('\n=== Failures ===');
    for (const f of failures) {
      console.log('  - ' + f.name + ': ' + f.detail);
    }
    process.exit(1);
  } else {
    console.log('\nAll v1.2 integration tests passed.');
  }
}

runTests().catch(function (err) {
  console.error('Test runner error:', err);
  process.exit(1);
});
