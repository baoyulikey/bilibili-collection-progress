'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBCP } = require('./support/load');
const page = require('./support/page');

/** 构造一份合集形态的状态（字段名与 B 站一致） */
function seasonState(durations, currentIndex) {
  const episodes = durations.map((duration, i) => ({
    cid: 1000 + i,
    title: `第 ${i + 1} 集`,
    arc: { duration, title: `第 ${i + 1} 集` }
  }));
  return {
    cid: episodes[currentIndex].cid,
    p: currentIndex + 1,
    videoData: {
      bvid: 'BV1test00001',
      cid: episodes[currentIndex].cid,
      ugc_season: { id: 42, title: '合集', sections: [{ episodes }] }
    }
  };
}

/** 构造一份多 P 形态的状态 */
function pagesState(durations, currentIndex) {
  const pages = durations.map((duration, i) => ({
    cid: 2000 + i,
    part: `P${i + 1}`,
    duration
  }));
  return {
    cid: pages[currentIndex].cid,
    p: currentIndex + 1,
    videoData: { bvid: 'BV1test00001', cid: pages[currentIndex].cid, pages }
  };
}

/* ------------------------------------------------------------------ */

test('parseStateText：能从脚本文本里截出 JSON', () => {
  const { site } = loadBCP();
  const state = site.parseStateText('window.__INITIAL_STATE__ = {"a":1};(function(){})();');
  assert.deepEqual(state, { a: 1 });
});

test('parseStateText：字符串里的花括号不会打乱配对', () => {
  const { site } = loadBCP();
  const text = 'window.__INITIAL_STATE__ = {"title":"有 } 和 { 的标题","n":2};(function(){})();';
  assert.deepEqual(site.parseStateText(text), { title: '有 } 和 { 的标题', n: 2 });
});

test('parseStateText：裸 undefined 能被兜底修成 null', () => {
  const { site } = loadBCP();
  const text = 'window.__INITIAL_STATE__ = {"a":undefined,"b":1};(function(){})();';
  assert.deepEqual(site.parseStateText(text), { a: null, b: 1 });
});

test('parseStateText：没有 __INITIAL_STATE__ 时返回 null', () => {
  const { site } = loadBCP();
  assert.equal(site.parseStateText('console.log(1)'), null);
});

/* ------------------------------------------------------------------ */

test('fromState：合集按 sections 摊平，当前集用 cid 精确匹配', () => {
  const { site } = loadBCP();
  const model = site.fromState(seasonState([255, 210, 195, 240, 180, 170], 2));

  assert.equal(model.episodes.length, 6);
  assert.equal(model.currentIndex, 2);
  assert.equal(model.source, 'state');
  assert.equal(model.key, 'season:42');
  assert.equal(model.episodes.reduce((sum, ep) => sum + ep.duration, 0), 1250);
});

test('fromState：多 P 按 cid 匹配，匹配不到时用 ?p= 兜底', () => {
  const durations = [105, 133, 140, 150, 120, 160, 130, 136];
  const state = pagesState(durations, 0);
  // 把根级 cid 抹掉，模拟「页面状态里当前集未知，只能靠 URL」的情况
  delete state.cid;
  delete state.videoData.cid;
  state.p = undefined;

  const { site } = loadBCP({
    location: { href: 'https://www.bilibili.com/video/BV1test00001/?p=5', search: '?p=5', pathname: '/video/BV1test00001/' }
  });

  const model = site.fromState(state);
  assert.equal(model.currentIndex, 4);
  assert.equal(model.key, 'pages:BV1test00001');
});

test('fromState：时长缺失过半就判为不可靠，交给 DOM 兜底', () => {
  const { site } = loadBCP();
  const model = site.fromState(seasonState([255, 0, 0, 0, 0, 170], 0));
  assert.equal(model, null);
});

test('fromState：只有一集不算合集', () => {
  const { site } = loadBCP();
  assert.equal(site.fromState(seasonState([255], 0)), null);
});

test('fromState：没有 videoData 直接返回 null', () => {
  const { site } = loadBCP();
  assert.equal(site.fromState({}), null);
  assert.equal(site.fromState(null), null);
});

/* ------------------------------------------------------------------ */

test('fromDom：没有页面状态时，从选集列表读取', () => {
  const html = page.buildPage({
    mode: 'season',
    currentIndex: 2,
    withState: false,
    durations: [{ duration: 255 }, { duration: 210 }, { duration: 195 }, { duration: 240 }]
  });
  const dom = page.createDom(html);
  const { site } = loadBCP({
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location
  });

  const model = site.fromDom();
  assert.equal(model.source, 'dom');
  assert.equal(model.episodes.length, 4);
  assert.equal(model.currentIndex, 2);
  assert.deepEqual(model.episodes.map((ep) => ep.duration), [255, 210, 195, 240]);
});

test('resolve：状态可用时优先用状态（信息更全）', () => {
  const html = page.buildPage({
    mode: 'season',
    currentIndex: 0,
    durations: [{ duration: 255 }, { duration: 210 }, { duration: 195 }, { duration: 240 }]
  });
  const dom = page.createDom(html);
  const { collect } = loadBCP({
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location
  });

  assert.equal(collect.resolve().source, 'state');
});

/* ------------------------------------------------------------------ *
 * panelRect：悬浮卡片避让要用的面板矩形
 * ------------------------------------------------------------------ */

/** 假元素：只需要 getBoundingClientRect */
function fakeEl(rect) {
  return { getBoundingClientRect: () => rect };
}

function rectOf(left, top, width, height) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}

/**
 * 页面里同一个选择器命中多个节点是常态（B 站同时保留隐藏的旧布局 / 移动端结构）。
 * 老实现用 querySelector 只取第一个，一旦那个是隐藏的，避让就悄悄失效 ——
 * 卡片照样压在选集面板上，表现就是「选集点不动」。
 */
test('panelRect：跳过隐藏的重复节点，取可见的主面板', () => {
  const hidden = fakeEl(rectOf(0, 0, 0, 0));
  const panel = fakeEl(rectOf(1000, 100, 400, 500));

  const { collect } = loadBCP({
    document: {
      getElementsByTagName: () => [],
      querySelector: () => hidden,
      querySelectorAll: (sel) => (sel === '.video-pod' ? [hidden, panel] : []),
      readyState: 'complete'
    }
  });

  assert.deepEqual(collect.panelRect(),
    { left: 1000, top: 100, right: 1400, bottom: 600 });
});

test('panelRect：多个可见候选时取面积最大的（嵌套容器里那个才是真面板）', () => {
  const inner = fakeEl(rectOf(1010, 180, 380, 300));
  const outer = fakeEl(rectOf(1000, 100, 400, 500));

  const { collect } = loadBCP({
    document: {
      getElementsByTagName: () => [],
      querySelector: () => inner,
      querySelectorAll: () => [inner, outer],
      readyState: 'complete'
    }
  });

  assert.deepEqual(collect.panelRect(),
    { left: 1000, top: 100, right: 1400, bottom: 600 });
});

test('panelRect：全部不可见 / 面板在视口外时返回 null', () => {
  const offscreen = fakeEl(rectOf(0, 2000, 400, 500));
  const tiny = fakeEl(rectOf(1000, 100, 20, 20));

  const { collect } = loadBCP({
    document: {
      getElementsByTagName: () => [],
      querySelector: () => null,
      querySelectorAll: () => [tiny, offscreen],
      readyState: 'complete'
    }
  });

  assert.equal(collect.panelRect(), null);
});
