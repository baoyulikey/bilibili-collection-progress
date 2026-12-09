/**
 * 测试脚手架：把 src/ 的模块加载进一个隔离作用域。
 *
 * 模块约定用共享命名空间 __BCP__，所以这里用 Function 构造器注入
 * __BCP__ / window / document / location 四个自由变量，
 * 既能跑纯逻辑单测（不建 DOM），也能挂到 jsdom 上跑。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const modules = require('../../scripts/modules');

const ROOT = path.join(__dirname, '..', '..');

const stubs = {
  window: {
    localStorage: { getItem: () => null, setItem: () => { } },
    innerWidth: 1600,
    innerHeight: 900
  },
  document: {
    getElementsByTagName: () => [],
    querySelector: () => null,
    querySelectorAll: () => [],
    readyState: 'complete'
  },
  location: {
    href: 'https://www.bilibili.com/video/BV1xx411c7mD',
    search: '',
    pathname: '/video/BV1xx411c7mD'
  }
};

/**
 * @param {{window?:object, document?:object, location?:object}} [env]
 * @returns 完整的 __BCP__ 命名空间（util / duration / collect / progress / presenter / ...）
 */
function loadBCP(env = {}) {
  const code = modules
    .map((mod) => fs.readFileSync(path.join(ROOT, mod.file), 'utf8'))
    .join('\n');

  const factory = new Function('__BCP__', 'window', 'document', 'location',
    code + '\nreturn __BCP__;');

  return factory(
    {},
    env.window || stubs.window,
    env.document || stubs.document,
    env.location || stubs.location
  );
}

module.exports = { loadBCP, ROOT };
