// Run frontend rules tests in Node.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const baseDir = path.resolve(__dirname, '..', 'js');
const testDir = __dirname;

const context = {
  console: console,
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
  undefined: undefined,
  NaN: NaN,
  Infinity: Infinity,
};
vm.createContext(context);

const files = [
  path.join(baseDir, 'knowledge_base.js'),
  path.join(baseDir, 'rules.js'),
  path.join(baseDir, 'analyzer.js'),
  path.join(baseDir, 'exporter.js'),
  path.join(testDir, 'test_cases.js'),
];

for (const f of files) {
  const code = fs.readFileSync(f, 'utf8');
  try {
    vm.runInContext(code, context, { filename: f });
  } catch (e) {
    console.error('Error loading', f, ':', e.message);
    process.exit(1);
  }
}

const TEST_CASES = context.TEST_CASES;
console.log('Total test cases:', TEST_CASES.length);

let pass = 0, fail = 0, manual = 0;
for (let i = 0; i < TEST_CASES.length; i++) {
  const tc = TEST_CASES[i];
  if (tc.type === 'manual') {
    manual++;
    console.log('[' + (i+1) + '] MANUAL: ' + tc.name);
    continue;
  }
  try {
    const result = tc.fn();
    if (result && result.pass) {
      pass++;
      console.log('[' + (i+1) + '] PASS: ' + tc.name);
    } else {
      fail++;
      const detail = (result && result.detail) ? result.detail : '未知错误';
      console.log('[' + (i+1) + '] FAIL: ' + tc.name + ' - ' + detail);
    }
  } catch (e) {
    fail++;
    console.log('[' + (i+1) + '] FAIL: ' + tc.name + ' - Exception: ' + e.message);
  }
}

console.log('\n=== Summary ===');
console.log('Pass:', pass);
console.log('Fail:', fail);
console.log('Manual:', manual);
console.log('Total:', pass + fail + manual);

if (fail > 0) process.exit(1);
