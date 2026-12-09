#!/usr/bin/env node
/**
 * 零依赖构建脚本。
 *
 * 输入：src/ 下按 scripts/modules.js 顺序排列的模块
 * 输出：
 *   content.js                             —— 扩展用（和 manifest.json 同级，可直接「加载已解压」）
 *   dist/bilibili-collection-progress.user.js —— 油猴用（同一份逻辑 + metadata 头）
 *
 * 产物是「源码顺序拼接 + 一层外壳」，不做压缩、不混淆，
 * 这样别人点开 content.js 也能直接读懂 —— 对开源项目来说比短几 KB 重要。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const modules = require('./modules');

const ROOT = path.join(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
}

/** 外壳：运行环境守卫 + 共享命名空间 */
function prologue() {
  return `(function () {
  'use strict';

  /* 同一个页面只允许一个实例：扩展版与油猴版共用这段判断。
     用 DOM 属性做跨世界标记（扩展的隔离世界与页面共享同一棵 DOM）。 */
  if (window.__BCP_CS__) return;
  window.__BCP_CS__ = true;
  try {
    if (document.documentElement.getAttribute('data-bcp') === '1') return;
    document.documentElement.setAttribute('data-bcp', '1');
  } catch (e) { /* 极早期执行时 documentElement 可能还不可用，忽略 */ }

  var __BCP__ = {};
`;
}

/** 外壳收尾：交给 app 启动 */
function epilogue() {
  return `  __BCP__.app.start();
})();
`;
}

function banner(manifest, target) {
  return `/*!
 * ${manifest.name} —— ${target}
 * ${manifest.description}
 * 版本 ${manifest.version}
 *
 * 本文件由 scripts/build.js 从 src/ 自动生成，请勿直接编辑。
 * 源码结构与设计说明见 README.md / docs/ARCHITECTURE.md
 */
`;
}

/** 校验模块符合约定，避免拼出一个语法正确但运行时静默失败的产物 */
function assertModuleShape(relPath, source) {
  // 允许模块以注释开头（我们要求写模块说明），所以只看前 800 个字符里有没有入口
  const head = source.slice(0, 800);
  if (!head.includes('(function (BCP)')) {
    throw new Error(`${relPath}: 模块必须以 (function (BCP) { 开头`);
  }
  if (!/}\)\(\s*__BCP__\s*\);\s*$/.test(source.trimEnd())) {
    throw new Error(`${relPath}: 模块必须以 })(__BCP__); 结尾`);
  }
}

function buildBundle(manifest, target) {
  const parts = [banner(manifest, target), prologue()];

  for (const mod of modules) {
    const fullPath = path.join(ROOT, mod.file);
    const source = fs.readFileSync(fullPath, 'utf8');
    assertModuleShape(mod.file, source);

    parts.push(`\n  /* ===== ${mod.file} —— ${mod.desc} ===== */\n`);
    // 模块体已经在 IIFE 里，整体缩进两格只是为了让产物读起来有层次
    parts.push(source.trimEnd().replace(/^/gm, '  '));
    parts.push('\n');
  }

  parts.push(epilogue());
  return parts.join('');
}

function buildUserscriptHeader(manifest, meta) {
  return `// ==UserScript==
// @name         ${manifest.name}
// @name:zh-CN   ${manifest.name}
// @namespace    ${meta.namespace}
// @version      ${manifest.version}
// @description  ${manifest.description}
// @author       ${meta.author}
// @homepageURL  ${meta.homepage}
// @supportURL   ${meta.homepage}/issues
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

`;
}

function writeFile(relPath, content) {
  const fullPath = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
  console.log(`  ✓ ${relPath.padEnd(46)} ${kb} KB`);
}

function main() {
  const manifest = readJson('manifest.json');
  const pkg = readJson('package.json');

  const meta = {
    namespace: pkg.name,
    author: pkg.author,
    homepage: pkg.homepage
  };

  console.log(`构建 ${manifest.name} v${manifest.version}`);

  const code = buildBundle(manifest, 'Chrome / Edge 扩展');
  writeFile('content.js', code);
  writeFile('dist/bilibili-collection-progress.user.js',
    buildUserscriptHeader(manifest, meta) + code);
  writeFile('dist/content.js', code);

  // 顺手把油猴版的版本号也报一下，方便和 TM 面板对照
  console.log(`  模块数：${modules.length}，版本：${manifest.version}`);
}

main();
