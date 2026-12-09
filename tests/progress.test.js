'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBCP } = require('./support/load');
const page = require('./support/page');

/** 建一个带 <video> 的页面，返回注入好 document 的命名空间 */
function setup(videoProps) {
  const html = page.buildPage({
    mode: 'season',
    currentIndex: 0,
    durations: [{ duration: 255 }, { duration: 210 }, { duration: 195 }, { duration: 240 }, { duration: 180 }, { duration: 170 }]
  });
  const dom = page.createDom(html);
  page.attachVideo(dom.window.document, videoProps);

  return {
    dom,
    bcp: loadBCP({
      window: dom.window,
      document: dom.window.document,
      location: dom.window.location
    })
  };
}

function model(index) {
  return {
    episodes: [
      { duration: 255 }, { duration: 210 }, { duration: 195 },
      { duration: 240 }, { duration: 180 }, { duration: 170 }
    ],
    currentIndex: index
  };
}

test('compute：首集看了一半，进度 = 本集已看 / 总时长', () => {
  const { bcp } = setup({ duration: 200, currentTime: 150, playbackRate: 1.5 });
  const stats = bcp.progress.compute(model(0));

  assert.equal(stats.total, 1250);
  // 列表时长 255 与媒体时长 200 差得多，按比例换算：255 * (150/200)
  assert.equal(stats.watchedInCurrent, 191.25);
  assert.equal(stats.watched, 191.25);
  assert.equal(Number(stats.percent.toFixed(2)), 15.3);
  assert.equal(stats.remain, 1058.75);
  assert.equal(stats.rate, 1.5);
  assert.equal(stats.index, 0);
  assert.equal(stats.count, 6);
});

test('compute：直接跳到第 3 集，前面的集按完整时长计入', () => {
  const { bcp } = setup({ duration: 200, currentTime: 100 });
  const stats = bcp.progress.compute(model(2));

  assert.equal(stats.watched, 255 + 210 + 97.5); // 195 * (100/200)
  assert.equal(Number(stats.percent.toFixed(1)), 45);
});

test('compute：没有 <video> 时退化成「前面集数之和」', () => {
  const { bcp, dom } = setup({});
  dom.window.document.querySelectorAll('video').forEach((v) => v.remove());

  const stats = bcp.progress.compute(model(2));
  assert.equal(stats.watchedInCurrent, 0);
  assert.equal(stats.watched, 465);
  assert.equal(stats.rate, 1);
});

test('compute：媒体时长与列表时长接近时不做换算', () => {
  const { bcp } = setup({ duration: 195.5, currentTime: 100 });
  const stats = bcp.progress.compute(model(2));

  // 差值在容差内，直接用 currentTime
  assert.equal(stats.watchedInCurrent, 100);
});

test('compute：当前集进度不会超过本集时长，也不会为负', () => {
  const { bcp } = setup({ duration: 200, currentTime: 9999 });
  const stats = bcp.progress.compute(model(0));
  assert.equal(stats.watchedInCurrent, 255);
  assert.equal(stats.watched, 255);
  assert.equal(stats.remain, 1250 - 255);
});

test('compute：最后一集播完，进度 100% 且剩余 0', () => {
  const { bcp } = setup({ duration: 170, currentTime: 170 });
  const stats = bcp.progress.compute(model(5));
  assert.equal(stats.percent, 100);
  assert.equal(stats.remain, 0);
});

test('compute：模型为空时返回全零快照，不抛错', () => {
  const { bcp } = setup({});
  const stats = bcp.progress.compute(null);

  assert.equal(stats.total, 0);
  assert.equal(stats.percent, 0);
  assert.equal(stats.count, 0);
  assert.equal(stats.rate, 1);
});

/* ---------------- 倒序合集 ---------------- */

test('compute：倒序合集里数组最后一个才是第 1 集，进度从 0 开始', () => {
  const { bcp } = setup({ duration: 170, currentTime: 85, playbackRate: 1 });
  // 数组是倒着排的（最新在最前），当前播的是数组第 6 个 = 时间上的第 1 集
  const stats = bcp.progress.compute({ ...model(5), reversed: true });

  assert.equal(stats.reversed, true);
  assert.equal(stats.index, 0, '显示的集数要按时间顺序');
  assert.equal(stats.watchedInCurrent, 85);
  assert.equal(stats.watched, 85, '前面没有别的集了');
  assert.equal(Number(stats.percent.toFixed(1)), 6.8);
  assert.equal(stats.remain, 1250 - 85);
});

test('compute：倒序合集中间的集，前面那些集按时间顺序累加', () => {
  const { bcp } = setup({ duration: 195, currentTime: 65 });
  const stats = bcp.progress.compute({ ...model(2), reversed: true });

  // 数组下标 2（195s）在倒序里是第 4 集，前面是 170 + 180 + 240 = 590
  assert.equal(stats.index, 3);
  assert.equal(stats.watched, 590 + 65);
  assert.equal(stats.currentDuration, 195);
});

test('compute：倒序的最后一集（数组第一个）看完是 100%', () => {
  const { bcp } = setup({ duration: 255, currentTime: 255 });
  const stats = bcp.progress.compute({ ...model(0), reversed: true });

  assert.equal(stats.index, 5);
  assert.equal(stats.percent, 100);
  assert.equal(stats.remain, 0);
});
