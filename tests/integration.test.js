/**
 * 端到端测试：跑构建产物 content.js（不是 src），
 * 在 jsdom 里加载迷你视频页，断言界面上真正显示出来的数字。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const page = require('./support/page');

const BUNDLE = path.join(__dirname, '..', 'content.js');

function loadBundle() {
  if (!fs.existsSync(BUNDLE)) {
    throw new Error('content.js 不存在，先执行 npm run build');
  }
  return fs.readFileSync(BUNDLE, 'utf8');
}

const SEASON_DURATIONS = [
  { duration: 255 }, { duration: 210 }, { duration: 195 },
  { duration: 240 }, { duration: 180 }, { duration: 170 }
];

const MULTI_DURATIONS = [
  { duration: 105 }, { duration: 133 }, { duration: 140 }, { duration: 150 },
  { duration: 120 }, { duration: 160 }, { duration: 130 }, { duration: 136 }
];

async function runPage(options) {
  const html = page.buildPage(options);
  const dom = page.createDom(html, options.url);
  page.attachVideo(dom.window.document, options.video);
  dom.window.eval(loadBundle());

  await new Promise((resolve) => setTimeout(resolve, 1200));

  const host = dom.window.document.getElementById('bcp-host');
  if (!host || !host.shadowRoot) {
    dom.window.close();
    return { mounted: false };
  }

  const text = (id) => {
    const node = host.shadowRoot.getElementById(id);
    return node ? node.textContent : null;
  };

  const result = {
    mounted: true,
    percent: text('pct'),
    summary: text('sub'),
    episode: text('ep'),
    current: text('cur'),
    // 总时长与已观看已并入 summaryText，这里读的是「是否还残留独立成行」
    total: text('total'),
    watched: text('watched'),
    remain: text('rem'),
    needLabel: text('need-label'),
    need: text('need'),
    // 'none' = 这一行被整行收起（1x 倍速时与「剩余时长」重复）
    needRowDisplay: host.shadowRoot.getElementById('need-row').style.display,
    cardDisplay: host.shadowRoot.getElementById('card').style.display,
    pillDisplay: host.shadowRoot.getElementById('pill').style.display,
    pillText: text('pill-pct')
  };

  // 脚本里有 setInterval 主循环，关掉 jsdom 才会让测试进程退出
  dom.window.close();
  return result;
}

test('合集页：首集看一半，面板数字正确', async () => {
  const result = await runPage({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150, playbackRate: 1.5 }
  });

  assert.equal(result.mounted, true);
  assert.equal(result.percent, '15.3');
  assert.equal(result.summary, '已看 03:11 / 共 20:50');
  assert.equal(result.total, null);
  assert.equal(result.watched, null);
  assert.equal(result.episode, '1 / 6 集');
  assert.equal(result.current, '03:11 / 04:15');
  // 剩余 1058.75s 按 1.5x 折算 ≈ 706s = 11:46
  assert.equal(result.remain, '17:39');
  assert.equal(result.need, '11:46');
  assert.equal(result.needLabel, '按 1.5x 预计');
  // 非 1x 时这一行必须显示
  assert.notEqual(result.needRowDisplay, 'none');
});

test('多 P 页：集数与总时长按 pages 计算', async () => {
  const result = await runPage({
    mode: 'pages',
    currentIndex: 0,
    durations: MULTI_DURATIONS,
    video: { duration: 105, currentTime: 79, playbackRate: 1 }
  });

  assert.equal(result.mounted, true);
  assert.equal(result.summary, '已看 01:19 / 共 17:54');
  assert.equal(result.episode, '1 / 8 集');
  assert.equal(result.percent, '7.36');
  // 1x 倍速下「预计还需」等于「剩余时长」，整行收起
  assert.equal(result.needRowDisplay, 'none');
});

test('没有页面状态时，靠 DOM 兜底也能渲染', async () => {
  const result = await runPage({
    mode: 'season',
    currentIndex: 1,
    durations: SEASON_DURATIONS,
    withState: false,
    video: { duration: 210, currentTime: 105 }
  });

  assert.equal(result.mounted, true);
  assert.equal(result.episode, '2 / 6 集');
  assert.equal(result.summary, '已看 06:00 / 共 20:50');
});

test('重复注入只渲染一份（扩展版与油猴版共存保护）', async () => {
  const html = page.buildPage({ mode: 'season', currentIndex: 0, durations: SEASON_DURATIONS });
  const dom = page.createDom(html);
  page.attachVideo(dom.window.document, { duration: 200, currentTime: 150 });

  const bundle = loadBundle();
  dom.window.eval(bundle);
  dom.window.eval(bundle);
  await new Promise((resolve) => setTimeout(resolve, 900));

  assert.equal(dom.window.document.querySelectorAll('#bcp-host').length, 1);
  dom.window.close();
});

/**
 * 关闭 / 恢复：× 关掉整张卡片，右下角留一枚小胶囊，点它回来。
 * 这一段是用户明确要求的行为：原来的「− 收起成小条」他觉得没用，换成真正的关闭。
 */
test('点右上角 × 关闭后只剩一枚小胶囊，点胶囊恢复', async () => {
  const html = page.buildPage({ mode: 'season', currentIndex: 0, durations: SEASON_DURATIONS });
  const dom = page.createDom(html);
  page.attachVideo(dom.window.document, { duration: 200, currentTime: 150 });
  dom.window.eval(loadBundle());
  await new Promise((resolve) => setTimeout(resolve, 1000));

  const host = dom.window.document.getElementById('bcp-host');
  const sr = host.shadowRoot;
  const card = sr.getElementById('card');
  const pill = sr.getElementById('pill');

  // 初始：卡片在、胶囊不在
  assert.notEqual(card.style.display, 'none');
  assert.equal(pill.style.display, 'none');

  sr.getElementById('close').click();
  assert.equal(card.style.display, 'none', '关闭后整张卡片必须消失');
  assert.equal(pill.style.display, 'inline-flex', '关闭后必须留下恢复入口');
  assert.equal(sr.getElementById('pill-pct').textContent, '15.3%', '胶囊上仍要显示百分比');
  assert.equal(dom.window.localStorage.getItem('bcp.hidden'), '1', '关闭状态要记住，刷新后也不冒出来');

  pill.click();
  assert.notEqual(card.style.display, 'none', '点胶囊后卡片回来');
  assert.equal(pill.style.display, 'none', '恢复后胶囊自己收起');
  assert.equal(dom.window.localStorage.getItem('bcp.hidden'), '0');

  dom.window.close();
});

/**
 * 这个项目只该「加一个浮层」，不该动 B 站自己的节点。
 * 早期版本会往选集标题里插一个百分比徽标，代价是可能干扰选集点击 —— 现在整段去掉了，
 * 这条测试就是防止它被悄悄加回来。
 */
test('注入后不改动页面原有 DOM，浮层自身不拦截点击', async () => {
  const html = page.buildPage({ mode: 'season', currentIndex: 0, durations: SEASON_DURATIONS });
  const dom = page.createDom(html);
  page.attachVideo(dom.window.document, { duration: 200, currentTime: 150 });

  const panel = dom.window.document.querySelector('.video-pod');
  const before = panel.outerHTML;

  dom.window.eval(loadBundle());
  await new Promise((resolve) => setTimeout(resolve, 900));

  const after = dom.window.document.querySelector('.video-pod').outerHTML;
  assert.equal(after, before, '选集面板的 DOM 必须一字未动');
  assert.equal(dom.window.document.querySelectorAll('.bcp-chip').length, 0);

  const host = dom.window.document.getElementById('bcp-host');
  assert.equal(host.style.pointerEvents, 'none', '宿主容器必须对点击透明');
  assert.equal(host.style.position, 'fixed');

  dom.window.close();
});
