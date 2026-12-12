'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBCP } = require('./support/load');

const { presenter, duration } = loadBCP();

const stats = {
  total: 1250,
  watched: 191.25,
  remain: 1058.75,
  percent: 15.3,
  currentDuration: 255,
  watchedInCurrent: 191.25,
  rate: 1.5,
  index: 0,
  count: 6
};

test('toViewModel：主数字与进度条宽度', () => {
  const vm = presenter.toViewModel(stats);
  assert.equal(vm.percentText, '15.3%');
  assert.equal(vm.fillWidth, '15.30%');
  assert.equal(vm.percent, 15.3);
});

test('toViewModel：几行明细文案', () => {
  const vm = presenter.toViewModel(stats);
  assert.equal(vm.summaryText, '已看 03:11 / 共 20:50');
  assert.equal(vm.episodeText, '1 / 6 集');
  assert.equal(vm.currentText, '03:11 / 04:15');
  assert.equal(vm.totalText, '20:50');
  assert.equal(vm.watchedText, '03:11');
  assert.equal(vm.remainText, '17:39');
  // 已观看 + 剩余 = 总时长，三行能对上账
  assert.equal(
    duration.parseDuration(vm.watchedText) + duration.parseDuration(vm.remainText),
    duration.parseDuration(vm.totalText)
  );
});

test('toViewModel：本集剩余是内容口径，不折算', () => {
  const vm = presenter.toViewModel(stats);
  // 255 - 191.25 = 63.75s，1.5x 下也应该显示 01:04，而不是折算后的 00:43
  assert.equal(vm.episodeRemainText, '01:04');

  const normal = presenter.toViewModel({ ...stats, rate: 1 });
  assert.equal(normal.episodeRemainText, '01:04', '1x 时与内容剩余相同');
});

test('toViewModel：非 1x 时两行「按 x 预计」按倍速折算', () => {
  const vm = presenter.toViewModel(stats);

  // 本集 63.75s ÷ 1.5 ≈ 43s
  assert.equal(vm.episodePredictText, '00:43');
  // 合集 1058.75s ÷ 1.5 ≈ 706s = 11:46
  assert.equal(vm.collectionPredictText, '11:46');

  assert.equal(vm.episodePredictLabel, '本集剩余按 1.5x 预计');
  assert.equal(vm.collectionPredictLabel, '合集剩余按 1.5x 预计');
  assert.equal(vm.showPredict, true);
});

test('toViewModel：倍速行任何情况都显示，1x 写成 1.0x', () => {
  assert.equal(presenter.toViewModel(stats).rateText, '1.5x');
  assert.equal(presenter.toViewModel({ ...stats, rate: 1 }).rateText, '1.0x');
  assert.equal(presenter.toViewModel({ ...stats, rate: 2 }).rateText, '2.0x');
  assert.equal(presenter.toViewModel({ ...stats, rate: 1.25 }).rateText, '1.25x');
});

test('toViewModel：1x 时两行「预计」收起，但倍速行保留', () => {
  const normal = presenter.toViewModel({ ...stats, rate: 1 });

  assert.equal(normal.showPredict, false);
  // 数值仍然算得出来（方便排查），只是界面不展示
  assert.equal(normal.episodePredictText, '01:04');
  assert.equal(normal.collectionPredictText, '17:39');
  assert.equal(normal.rateText, '1.0x');
});

test('toViewModel：本集剩余不会算成负数（时长缺失 / 进度越界）', () => {
  const missing = presenter.toViewModel({ ...stats, currentDuration: 0, watchedInCurrent: 0 });
  assert.equal(missing.episodeRemainText, '00:00');
  assert.equal(missing.episodePredictText, '00:00');

  const crazy = presenter.toViewModel({ ...stats, currentDuration: 100, watchedInCurrent: 180 });
  assert.equal(crazy.episodeRemainText, '00:00');
});

test('toViewModel：倍速异常值不产生 Infinity / NaN', () => {
  [0, -2, NaN, undefined].forEach((rate) => {
    const vm = presenter.toViewModel({ ...stats, rate });
    assert.match(vm.collectionPredictText, /^\d{1,2}:\d{2}(:\d{2})?$/, `rate=${rate} => ${vm.collectionPredictText}`);
    assert.match(vm.rateText, /^\d+(\.\d+)?x$/, `rate=${rate} => ${vm.rateText}`);
  });
});

test('toViewModel：进度为 0 时也能正常出文案', () => {
  const vm = presenter.toViewModel(
    { total: 600, watched: 0, remain: 600, percent: 0, currentDuration: 100, watchedInCurrent: 0, rate: 1, index: 0, count: 6 }
  );
  assert.equal(vm.percentText, '0.0%');
  assert.equal(vm.summaryText, '已看 00:00 / 共 10:00');
  assert.equal(vm.episodeText, '1 / 6 集');
  assert.equal(vm.episodeRemainText, '01:40');
});

test('toViewModel：越界百分比被夹到 0~100', () => {
  const vm = presenter.toViewModel({ ...stats, percent: 140 });
  assert.equal(vm.fillWidth, '100.00%');
  assert.equal(vm.percentText, '100.0%');
});

test('toViewModel：正序 / 倒序按钮文案跟着口径走', () => {
  assert.equal(presenter.toViewModel(stats).orderText, '正序');
  assert.equal(presenter.toViewModel(stats).reversed, false);

  const reversed = presenter.toViewModel({ ...stats, reversed: true });
  assert.equal(reversed.orderText, '倒序');
  assert.equal(reversed.reversed, true);
});
