import { describe, expect, it } from 'vitest';

import { parseDuration } from '../../src/core/duration';
import type { ProgressStats } from '../../src/types';
import { emptyViewModel, toViewModel } from '../../src/ui/view-model';

const stats: ProgressStats = {
  total: 1250,
  watched: 191.25,
  remain: 1058.75,
  percent: 15.3,
  currentDuration: 255,
  watchedInCurrent: 191.25,
  rate: 1.5,
  index: 0,
  count: 6,
  reversed: false
};

describe('toViewModel', () => {
  it('主数字与进度条宽度', () => {
    const vm = toViewModel(stats);
    expect(vm.percentText).toBe('15.3%');
    expect(vm.percentNumber).toBe('15.3');
    expect(vm.fillWidth).toBe('15.30%');
    expect(vm.percent).toBe(15.3);
  });

  it('几行明细文案', () => {
    const vm = toViewModel(stats);
    expect(vm.summaryText).toBe('已看 03:11 / 共 20:50');
    expect(vm.episodeText).toBe('1 / 6 集');
    expect(vm.currentText).toBe('03:11 / 04:15');
    expect(vm.totalText).toBe('20:50');
    expect(vm.watchedText).toBe('03:11');
    expect(vm.remainText).toBe('17:39');
    // 已观看 + 剩余 = 总时长，三行能对上账
    expect(parseDuration(vm.watchedText) + parseDuration(vm.remainText)).toBe(parseDuration(vm.totalText));
  });

  it('本集剩余是内容口径，不折算', () => {
    const vm = toViewModel(stats);
    // 255 - 191.25 = 63.75s，1.5x 下也应该显示 01:04，而不是折算后的 00:43
    expect(vm.episodeRemainText).toBe('01:04');

    const normal = toViewModel({ ...stats, rate: 1 });
    expect(normal.episodeRemainText).toBe('01:04');
  });

  it('非 1x 时两行「按 x 预计」按倍速折算', () => {
    const vm = toViewModel(stats);

    // 本集 63.75s ÷ 1.5 ≈ 43s
    expect(vm.episodePredictText).toBe('00:43');
    // 合集 1058.75s ÷ 1.5 ≈ 706s = 11:46
    expect(vm.collectionPredictText).toBe('11:46');

    expect(vm.episodePredictLabel).toBe('本集剩余按 1.5x 预计');
    expect(vm.collectionPredictLabel).toBe('合集剩余按 1.5x 预计');
    expect(vm.showPredict).toBe(true);
  });

  it('倍速行任何情况都显示，1x 写成 1.0x', () => {
    expect(toViewModel(stats).rateText).toBe('1.5x');
    expect(toViewModel({ ...stats, rate: 1 }).rateText).toBe('1.0x');
    expect(toViewModel({ ...stats, rate: 2 }).rateText).toBe('2.0x');
    expect(toViewModel({ ...stats, rate: 1.25 }).rateText).toBe('1.25x');
  });

  it('1x 时两行「预计」收起，但倍速行保留', () => {
    const normal = toViewModel({ ...stats, rate: 1 });

    expect(normal.showPredict).toBe(false);
    // 数值仍然算得出来（方便排查），只是界面不展示
    expect(normal.episodePredictText).toBe('01:04');
    expect(normal.collectionPredictText).toBe('17:39');
    expect(normal.rateText).toBe('1.0x');
  });

  it('本集剩余不会算成负数（时长缺失 / 进度越界）', () => {
    const missing = toViewModel({ ...stats, currentDuration: 0, watchedInCurrent: 0 });
    expect(missing.episodeRemainText).toBe('00:00');
    expect(missing.episodePredictText).toBe('00:00');

    const crazy = toViewModel({ ...stats, currentDuration: 100, watchedInCurrent: 180 });
    expect(crazy.episodeRemainText).toBe('00:00');
  });

  it('倍速异常值不产生 Infinity / NaN', () => {
    const rates = [0, -2, Number.NaN, undefined as unknown as number];

    for (const rate of rates) {
      const vm = toViewModel({ ...stats, rate });
      expect(vm.collectionPredictText).toMatch(/^\d{1,2}:\d{2}(:\d{2})?$/);
      expect(vm.rateText).toMatch(/^\d+(\.\d+)?x$/);
    }
  });

  it('进度为 0 时也能正常出文案', () => {
    const vm = toViewModel({
      total: 600, watched: 0, remain: 600, percent: 0,
      currentDuration: 100, watchedInCurrent: 0, rate: 1, index: 0, count: 6, reversed: false
    });
    expect(vm.percentText).toBe('0.0%');
    expect(vm.summaryText).toBe('已看 00:00 / 共 10:00');
    expect(vm.episodeText).toBe('1 / 6 集');
    expect(vm.episodeRemainText).toBe('01:40');
  });

  it('越界百分比被夹到 0~100', () => {
    const vm = toViewModel({ ...stats, percent: 140 });
    expect(vm.fillWidth).toBe('100.00%');
    expect(vm.percentText).toBe('100.0%');
  });

  it('卡片标题用当前这一栏的名字，拿不到才退回默认文案', () => {
    expect(toViewModel(stats, 'Docker教程').title).toBe('Docker教程');
    expect(toViewModel(stats, '  Docker教程  ').title).toBe('Docker教程');
    expect(toViewModel(stats).title).toBe('合集总进度');
    expect(toViewModel(stats, '   ').title).toBe('合集总进度');
  });

  it('正序 / 倒序按钮文案跟着口径走', () => {
    expect(toViewModel(stats).orderText).toBe('正序');
    expect(toViewModel(stats).reversed).toBe(false);

    const reversed = toViewModel({ ...stats, reversed: true });
    expect(reversed.orderText).toBe('倒序');
    expect(reversed.reversed).toBe(true);
  });
});

describe('emptyViewModel', () => {
  it('占位文案与旧版静态模板一致', () => {
    const vm = emptyViewModel();
    expect(vm.title).toBe('合集总进度');
    expect(vm.percentText).toBe('0.0%');
    expect(vm.episodeText).toBe('-');
    expect(vm.rateText).toBe('-');
    expect(vm.showPredict).toBe(false);
    expect(vm.orderText).toBe('正序');
  });
});
