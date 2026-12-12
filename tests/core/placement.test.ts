/**
 * 浮层落点：卡片不能压住选集列表，也不能压住播放器。
 * 这里只测几何，不碰 DOM。
 */

import { describe, expect, it } from 'vitest';

import { intersectArea, overlaps, place } from '../../src/core/placement';
import type { Box, Obstacle, Size } from '../../src/types';

// 1366×768 的真实量测数据
const VIEWPORT: Size = { width: 1366, height: 768 };
const CARD = { width: 252, height: 200 };
// 收起态：只折叠内容区，宽度不变，高度只剩标题栏
const FOLDED = { width: 252, height: 38 };

const PANEL: Obstacle = { left: 932, top: 327, right: 1282, bottom: 666, weight: 4 };
const PLAYER: Obstacle = { left: 0, top: 64, right: 1366, bottom: 704, weight: 1 };

const rectOf = (box: { left: number; top: number; width: number; height: number }) => ({
  left: box.left,
  top: box.top,
  right: box.left + box.width,
  bottom: box.top + box.height
});

const overlapsAny = (
  box: { left: number; top: number; width: number; height: number },
  obstacles: Obstacle[]
) => obstacles.some((obstacle) => overlaps(rectOf(box), obstacle));

describe('place', () => {
  it('没有障碍物时不动', () => {
    const box: Box = { left: 30, top: 30, width: CARD.width, height: CARD.height };
    expect(place(box, [], VIEWPORT)).toBeNull();
    expect(place(box, null, VIEWPORT)).toBeNull();
  });

  it('当前位置本来就干净时不动（避免每个 tick 微调）', () => {
    const box: Box = { left: 40, top: 240, width: CARD.width, height: CARD.height };
    expect(place(box, [PANEL], VIEWPORT)).toBeNull();

    const clean: Box = { left: 1366 - FOLDED.width - 8, top: 768 - FOLDED.height - 8, ...FOLDED };
    expect(place(clean, [PLAYER, PANEL], VIEWPORT)).toBeNull();
  });

  it('压在选集列表上时挪开，且挪完真的不相交', () => {
    // 默认右下角落点，正好压在面板上
    const box: Box = { left: 1106, top: 560, width: CARD.width, height: CARD.height };
    const next = place(box, [PANEL], VIEWPORT);

    expect(next).not.toBeNull();
    expect(overlapsAny({ ...(next as { left: number; top: number }), ...CARD }, [PANEL])).toBe(false);
    // 面板左侧是最自然的候选
    expect((next as { left: number }).left + CARD.width).toBeLessThanOrEqual(PANEL.left);
  });

  it('收起后的标题栏（同宽、只矮一点）也不会压在面板右下角', () => {
    const tallPanel: Obstacle = { left: 932, top: 327, right: 1282, bottom: 760, weight: 4 };
    const box: Box = { left: 1366 - FOLDED.width - 8, top: 768 - FOLDED.height - 8, ...FOLDED };

    const next = place(box, [tallPanel], VIEWPORT);
    expect(next).not.toBeNull();
    expect(overlapsAny({ ...(next as { left: number; top: number }), ...FOLDED }, [tallPanel])).toBe(false);
  });

  it('宁可压到播放器一点，也不压选集列表', () => {
    const box: Box = { left: 1106, top: 560, width: CARD.width, height: CARD.height };
    const next = place(box, [PLAYER, PANEL], VIEWPORT);

    expect(next).not.toBeNull();
    expect(overlapsAny({ ...(next as { left: number; top: number }), ...CARD }, [PANEL])).toBe(false);
  });

  it('结果不会跑出视口', () => {
    const box: Box = { left: 1094, top: 500, width: CARD.width, height: CARD.height };
    const next = place(box, [PANEL, PLAYER], VIEWPORT);

    expect(next).not.toBeNull();
    const point = next as { left: number; top: number };
    expect(point.left).toBeGreaterThanOrEqual(0);
    expect(point.left + CARD.width).toBeLessThanOrEqual(VIEWPORT.width);
    expect(point.top).toBeGreaterThanOrEqual(0);
    expect(point.top + CARD.height).toBeLessThanOrEqual(VIEWPORT.height);
  });

  it('窗口比卡片还小时不报错', () => {
    const tiny: Size = { width: 200, height: 120 };
    const box: Box = { left: 0, top: 0, width: CARD.width, height: CARD.height };
    const next = place(box, [{ left: 0, top: 0, right: 200, bottom: 120, weight: 4 }], tiny);

    expect(next === null || (next.left >= 0 && next.top >= 0)).toBe(true);
  });

  it('尺寸为 0（还没布局）时不做任何事', () => {
    expect(place({ left: 0, top: 0, width: 0, height: 0 }, [PANEL], VIEWPORT)).toBeNull();
    expect(place(null, [PANEL], VIEWPORT)).toBeNull();
  });
});

describe('intersectArea / overlaps', () => {
  it('贴边不算相交', () => {
    const a = { left: 0, top: 0, right: 100, bottom: 100 };
    const b = { left: 100, top: 0, right: 200, bottom: 100 };

    expect(overlaps(a, b)).toBe(false);
    expect(intersectArea(a, b)).toBe(0);
    expect(overlaps(a, { left: 90, top: 0, right: 200, bottom: 100 })).toBe(true);
    expect(intersectArea(a, { left: 90, top: 50, right: 200, bottom: 200 })).toBe(500);
  });
});
