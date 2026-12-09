/**
 * 浮层落点：卡片压在选集面板上时要挪开，否则用户点选集点不动。
 * 这里只测几何，不碰 DOM。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBCP } = require('./support/load');

const { placement } = loadBCP();

// 1366×768 的真实量测数据：卡片 252×248 停在右下角，选集面板在 x 932~1282、y 327~666
const VIEWPORT_1366 = { width: 1366, height: 768 };
const PANEL_1366 = { left: 932, top: 327, right: 1282, bottom: 666 };

test('avoid：没有相交就不动', () => {
  const box = { left: 30, top: 30, width: 252, height: 248 };
  assert.equal(placement.avoid(box, PANEL_1366, VIEWPORT_1366), null);
});

test('avoid：压在面板上时挪到面板左侧，竖直与面板顶部对齐', () => {
  const box = { left: 1094, top: 500, width: 252, height: 248 };
  const next = placement.avoid(box, PANEL_1366, VIEWPORT_1366);

  assert.ok(next, '应当返回新落点');
  assert.equal(next.left, PANEL_1366.left - box.width - placement.EDGE);
  assert.equal(next.top, PANEL_1366.top);

  // 挪完必须真的不再相交
  const rect = { left: next.left, top: next.top, right: next.left + box.width, bottom: next.top + box.height };
  assert.equal(placement.overlaps(rect, PANEL_1366), false);
});

test('avoid：左边放不下就退到面板上方', () => {
  // 面板几乎贴左边缘，左侧没有 252px 的余地
  const panel = { left: 60, top: 300, right: 400, bottom: 600 };
  const box = { left: 100, top: 420, width: 252, height: 248 };
  const next = placement.avoid(box, panel, VIEWPORT_1366);

  assert.ok(next);
  assert.ok(next.top + box.height <= panel.top, `top=${next.top} 应在面板上方`);
  const rect = { left: next.left, top: next.top, right: next.left + box.width, bottom: next.top + box.height };
  assert.equal(placement.overlaps(rect, panel), false);
});

test('avoid：结果不会跑出视口', () => {
  const box = { left: 1000, top: 600, width: 252, height: 248 };
  const next = placement.avoid(box, PANEL_1366, VIEWPORT_1366);

  assert.ok(next);
  assert.ok(next.left >= 0 && next.left + box.width <= VIEWPORT_1366.width, `left=${next.left}`);
  assert.ok(next.top >= 0 && next.top + box.height <= VIEWPORT_1366.height, `top=${next.top}`);
});

test('avoid：尺寸为 0（还没布局）时不做任何事', () => {
  const box = { left: 1094, top: 500, width: 0, height: 0 };
  assert.equal(placement.avoid(box, PANEL_1366, VIEWPORT_1366), null);
  assert.equal(placement.avoid(null, PANEL_1366, VIEWPORT_1366), null);
  assert.equal(placement.avoid({ left: 0, top: 0, width: 252, height: 248 }, null, VIEWPORT_1366), null);
});

test('overlaps：贴边不算相交（避免 0.5px 抖动导致来回挪）', () => {
  const a = { left: 0, top: 0, right: 100, bottom: 100 };
  const b = { left: 100, top: 0, right: 200, bottom: 100 };
  assert.equal(placement.overlaps(a, b), false);
  assert.equal(placement.overlaps(a, { left: 90, top: 0, right: 200, bottom: 100 }), true);
});
