'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBCP } = require('./support/load');

const { duration } = loadBCP();

test('parseDuration：各种页面文案都能抠出秒数', () => {
  assert.equal(duration.parseDuration('04:15'), 255);
  assert.equal(duration.parseDuration('1:02:03'), 3723);
  assert.equal(duration.parseDuration('时长 12:30'), 750);
  assert.equal(duration.parseDuration('00:07'), 7);
});

test('parseDuration：解析不到时返回 0，不返回 NaN', () => {
  assert.equal(duration.parseDuration(''), 0);
  assert.equal(duration.parseDuration(null), 0);
  assert.equal(duration.parseDuration('正在加载'), 0);
  assert.equal(duration.parseDuration('12'), 0);
});

test('formatDuration：一小时以内 mm:ss，超过一小时 h:mm:ss', () => {
  assert.equal(duration.formatDuration(0), '00:00');
  assert.equal(duration.formatDuration(75), '01:15');
  assert.equal(duration.formatDuration(1250), '20:50');
  assert.equal(duration.formatDuration(3723), '1:02:03');
});

test('formatDuration：负数和小数都收敛到合理值', () => {
  assert.equal(duration.formatDuration(-5), '00:00');
  assert.equal(duration.formatDuration(190.6), '03:11');
});

test('formatPercent：小于 10% 保留两位，避免显示成 0.0%', () => {
  assert.equal(duration.formatPercent(0), '0.0%');
  assert.equal(duration.formatPercent(0.03), '0.03%');
  assert.equal(duration.formatPercent(7.3312), '7.33%');
  assert.equal(duration.formatPercent(15.3), '15.3%');
  assert.equal(duration.formatPercent(100), '100.0%');
});

test('formatPercent：越界值被夹到 0~100', () => {
  assert.equal(duration.formatPercent(-3), '0.0%');
  assert.equal(duration.formatPercent(120), '100.0%');
});

test('formatDuration：跨小时与负值兜底', () => {
  assert.equal(duration.formatDuration(0), '00:00');
  assert.equal(duration.formatDuration(-5), '00:00');
  assert.equal(duration.formatDuration(3723), '1:02:03');
});
