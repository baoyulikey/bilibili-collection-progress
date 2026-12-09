/**
 * 浮层落点：卡片不能压住选集列表，也不能压住播放器。
 * 这里只测几何，不碰 DOM。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBCP } = require('./support/load');

const { placement } = loadBCP();

// 1366×768 的真实量测数据
const VIEWPORT = { width: 1366, height: 768 };
const CARD = { width: 252, height: 200 };
// 收起态：只折叠内容区，宽度不变，高度只剩标题栏
const FOLDED = { width: 252, height: 38 };

const PANEL = { left: 932, top: 327, right: 1282, bottom: 666, weight: 4 };
const PLAYER = { left: 0, top: 64, right: 1366, bottom: 704, weight: 1 };

const rectOf = (box) => ({
  left: box.left,
  top: box.top,
  right: box.left + box.width,
  bottom: box.top + box.height
});

const overlapsAny = (box, obstacles) =>
  obstacles.some((o) => placement.overlaps(rectOf(box), o));

test('place：没有障碍物时不动', () => {
  const box = { left: 30, top: 30, width: CARD.width, height: CARD.height };
  assert.equal(placement.place(box, [], VIEWPORT), null);
  assert.equal(placement.place(box, null, VIEWPORT), null);
});

test('place：当前位置本来就干净时不动（避免每个 tick 微调）', () => {
  const box = { left: 40, top: 240, width: CARD.width, height: CARD.height };
  assert.equal(placement.place(box, [PANEL], VIEWPORT), null);

  const clean = { left: 1366 - FOLDED.width - 8, top: 768 - FOLDED.height - 8, ...FOLDED };
  assert.equal(placement.place(clean, [PLAYER, PANEL], VIEWPORT), null);
});

test('place：压在选集列表上时挪开，且挪完真的不相交', () => {
  // 默认右下角落点，正好压在面板上
  const box = { left: 1106, top: 560, width: CARD.width, height: CARD.height };
  const next = placement.place(box, [PANEL], VIEWPORT);

  assert.ok(next, '应当返回新落点');
  assert.equal(overlapsAny({ ...next, ...CARD }, [PANEL]), false);
  // 面板左侧是最自然的候选
  assert.ok(next.left + CARD.width <= PANEL.left, `left=${next.left}`);
});

test('place：收起后的标题栏（同宽、只矮一点）也不会压在面板右下角', () => {
  const tallPanel = { left: 932, top: 327, right: 1282, bottom: 760, weight: 4 };
  const box = { left: 1366 - FOLDED.width - 8, top: 768 - FOLDED.height - 8, ...FOLDED };

  const next = placement.place(box, [tallPanel], VIEWPORT);
  assert.ok(next);
  assert.equal(overlapsAny({ ...next, ...FOLDED }, [tallPanel]), false);
});

test('place：宁可压到播放器一点，也不压选集列表', () => {
  const box = { left: 1106, top: 560, width: CARD.width, height: CARD.height };
  const next = placement.place(box, [PLAYER, PANEL], VIEWPORT);

  assert.ok(next);
  assert.equal(overlapsAny({ ...next, ...CARD }, [PANEL]), false, '选集列表必须能点');
});

test('place：结果不会跑出视口', () => {
  const box = { left: 1094, top: 500, width: CARD.width, height: CARD.height };
  const next = placement.place(box, [PANEL, PLAYER], VIEWPORT);

  assert.ok(next);
  assert.ok(next.left >= 0 && next.left + CARD.width <= VIEWPORT.width, `left=${next.left}`);
  assert.ok(next.top >= 0 && next.top + CARD.height <= VIEWPORT.height, `top=${next.top}`);
});

test('place：窗口比卡片还小时不报错', () => {
  const tiny = { width: 200, height: 120 };
  const box = { left: 0, top: 0, width: CARD.width, height: CARD.height };
  const next = placement.place(box, [{ left: 0, top: 0, right: 200, bottom: 120, weight: 4 }], tiny);

  assert.ok(next === null || (next.left >= 0 && next.top >= 0));
});

test('place：尺寸为 0（还没布局）时不做任何事', () => {
  assert.equal(placement.place({ left: 0, top: 0, width: 0, height: 0 }, [PANEL], VIEWPORT), null);
  assert.equal(placement.place(null, [PANEL], VIEWPORT), null);
});

test('intersectArea / overlaps：贴边不算相交', () => {
  const a = { left: 0, top: 0, right: 100, bottom: 100 };
  const b = { left: 100, top: 0, right: 200, bottom: 100 };
  assert.equal(placement.overlaps(a, b), false);
  assert.equal(placement.intersectArea(a, b), 0);
  assert.equal(placement.overlaps(a, { left: 90, top: 0, right: 200, bottom: 100 }), true);
  assert.equal(placement.intersectArea(a, { left: 90, top: 50, right: 200, bottom: 200 }), 500);
});
