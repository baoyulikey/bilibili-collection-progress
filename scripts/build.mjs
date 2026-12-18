#!/usr/bin/env node
/**
 * 构建脚本。
 *
 * 产物（都提交进仓库，别人 clone 下来不装依赖也能直接用）：
 *   extension/content.js                      —— 扩展用（与 manifest.json、icons 同一目录，
 *                                                整个 extension/ 就是「加载已解压」要选的那个文件夹）
 *   dist/bilibili-collection-progress.user.js —— 油猴用（同一份代码 + metadata 头）
 *   dist/*.readable.js                        —— 未压缩版，只想读代码时看这份
 *
 * 为什么还要有一份 readable：
 *   Vue 运行时内联进来之后，压缩产物里有一大段框架代码，读起来毫无意义。
 *   把业务代码单独留一份不压缩的，既守住了「打开就能读懂」的初衷，
 *   又不会让用户装一个 140KB 的未压缩脚本。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_DIR = path.join(ROOT, '.build');

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const manifest = readJson('extension/manifest.json');
const pkg = readJson('package.json');

/** 油猴头：@grant none 是硬要求（不申请任何权限、不发任何网络请求） */
function userscriptHeader(target) {
  return `// ==UserScript==
// @name         ${manifest.name}
// @name:zh-CN   ${manifest.name}
// @namespace    ${pkg.name}
// @version      ${manifest.version}
// @description  ${manifest.description}
// @author       ${pkg.author}
// @homepageURL  ${pkg.homepage}
// @supportURL   ${pkg.homepage}/issues
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*!
 * ${manifest.name} —— ${target}
 * ${manifest.description}
 * 版本 ${manifest.version}
 *
 * 本文件由 scripts/build.mjs 从 src/ 自动生成，请勿直接编辑。
 * 源码结构与设计说明见 README.md / docs/ARCHITECTURE.md
 */
`;
}

async function bundle(minify, label) {
  const outDir = path.join(BUILD_DIR, label);

  await build({
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'warn',
    build: {
      minify,
      outDir,
      emptyOutDir: true,
      lib: {
        entry: path.join(ROOT, 'src/entry.ts'),
        name: 'BilibiliCollectionProgress',
        formats: ['iife'],
        fileName: () => 'content.js'
      }
    }
  });

  return fs.readFileSync(path.join(outDir, 'content.js'), 'utf8');
}

function write(relPath, content) {
  const full = path.join(ROOT, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');

  const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
  console.log(`  ✓ ${relPath.padEnd(48)} ${kb} KB`);
}

async function main() {
  console.log(`构建 ${manifest.name} v${manifest.version}`);

  const min = await bundle(true, 'min');
  const readable = await bundle(false, 'readable');

  write('extension/content.js', min);
  write('dist/bilibili-collection-progress.user.js', userscriptHeader('油猴 / Tampermonkey') + min);
  write('dist/bilibili-collection-progress.readable.js', userscriptHeader('油猴 / 可读版') + readable);

  // 只清构建自己产生的两个子目录：.build 里还放着预览页 / 截图等，整目录删太粗，
  // 而且在部分环境里「删除失败」不该让一次成功的构建报错。
  for (const temp of ['min', 'readable']) {
    try {
      fs.rmSync(path.join(BUILD_DIR, temp), { recursive: true, force: true });
    } catch {
      /* 清不掉就算了，下次 emptyOutDir 会覆盖 */
    }
  }
  console.log(`  版本：${manifest.version}（零权限、零网络请求）`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
