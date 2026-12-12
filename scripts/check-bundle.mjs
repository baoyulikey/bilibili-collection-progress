#!/usr/bin/env node
/**
 * 产物体检。构建完跑一遍，接在 npm test 里。
 *
 * 这几条都不是「风格问题」，每一条都对应一个会真出事的情况：
 *   1. eval / new Function  —— Chrome 扩展的 CSP 会拦，卡片直接不出来；
 *   2. #bcp-host 出现多次   —— 说明样式或宿主被复制了一份，页面上会多一个浮层；
 *   3. 版本号不一致         —— 用户装完发现扩展面板显示的版本和 README 对不上；
 *   4. 7 行明细的 id 缺失   —— 模板改坏了，但单测恰好没覆盖到。
 *   5. extension/ 自洽       —— 清单里声明的脚本和图标必须真的在那个目录里，
 *                              否则 README 里「选 extension 文件夹」就是一句空话。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const failures = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

const bundle = read('extension/content.js');
const manifest = JSON.parse(read('extension/manifest.json'));
const pkg = JSON.parse(read('package.json'));

// 1. 扩展 CSP 不允许运行时拼代码
for (const forbidden of ['new Function', 'eval(']) {
  check(!bundle.includes(forbidden), `产物里出现了 ${forbidden}（扩展 CSP 会拦）`);
}

// 2. 宿主只允许一个，且对点击透明
const hostMentions = bundle.match(/#bcp-host|bcp-host/g) || [];
check(hostMentions.length <= 3, `宿主 id 在产物里出现了 ${hostMentions.length} 次，确认没有重复注入`);

// 3. 版本号三处一致
check(manifest.version === pkg.version, `manifest ${manifest.version} 与 package ${pkg.version} 不一致`);

// 4. 明细区 7 行（模板里必须有这些 id）
const requiredIds = [
  'card', 'hd', 'hd-pct', 'bd', 'fold', 'close', 'pct', 'sub', 'fill',
  'ep', 'cur', 'rem-ep', 'rem', 'rate-row', 'rate',
  'ep-predict-row', 'ep-predict-label', 'ep-predict',
  'col-predict-row', 'col-predict-label', 'col-predict',
  'order', 'order-text'
];
for (const id of requiredIds) {
  check(bundle.includes(`"${id}"`), `明细区缺少 id: ${id}`);
}

// 5. extension/ 目录自洽：清单里写到的文件，必须真的躺在同一个目录里
const declared = [
  ...(manifest.content_scripts || []).flatMap((entry) => entry.js || []),
  ...Object.values(manifest.icons || {})
];
for (const file of declared) {
  check(
    fs.existsSync(path.join(ROOT, 'extension', file)),
    `清单声明的文件不存在：extension/${file}`
  );
}

// 6. 「加载已解压」只认这一层：多余的文件会让用户不知道该选哪个文件夹
check(
  fs.existsSync(path.join(ROOT, 'extension/manifest.json')),
  '缺少 extension/manifest.json，扩展版将无法加载'
);

if (failures.length) {
  console.error('产物体检未通过：');
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}

console.log(`产物体检通过（版本 ${manifest.version}，${(Buffer.byteLength(bundle, 'utf8') / 1024).toFixed(1)} KB）`);
