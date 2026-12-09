/**
 * 端到端测试：跑构建产物 content.js（不是 src），
 * 在 jsdom 里加载迷你视频页，断言界面上真正显示出来的数字与交互。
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

/** 建页面 + 注入脚本，返回 dom 与 shadow root（调用方负责 window.close） */
async function bootDom(options, wait = 1000) {
  const html = page.buildPage(options);
  const dom = page.createDom(html, options.url);
  page.attachVideo(dom.window.document, options.video);
  dom.window.eval(loadBundle());

  await new Promise((resolve) => setTimeout(resolve, wait));

  const host = dom.window.document.getElementById('bcp-host');
  return { dom, host, sr: host && host.shadowRoot };
}

async function runPage(options) {
  const { dom, host, sr } = await bootDom(options, 1200);

  if (!host || !sr) {
    dom.window.close();
    return { mounted: false };
  }

  const text = (id) => {
    const node = sr.getElementById(id);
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
    needRowDisplay: sr.getElementById('need-row').style.display,
    cardDisplay: sr.getElementById('card').style.display,
    pillDisplay: sr.getElementById('pill').style.display,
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
 * 默认收起：一进合集页就把 250×200 的卡片摊在视频上，挡住的是内容本身。
 * 用户明确要求「默认收起，点开才用」，这里锁住这个行为。
 */
test('默认是收起状态，只留一枚小胶囊；点胶囊展开，点减号再收起', async () => {
  const { dom, sr } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150, playbackRate: 1.5 }
  });

  const card = sr.getElementById('card');
  const pill = sr.getElementById('pill');

  assert.equal(card.style.display, 'none', '进页面时卡片必须是收起的');
  assert.equal(pill.style.display, 'inline-flex', '收起时留下胶囊入口');
  assert.equal(sr.getElementById('pill-pct').textContent, '15.3%', '胶囊上要能看到进度');

  pill.click();
  assert.notEqual(card.style.display, 'none', '点胶囊后卡片展开');
  assert.equal(pill.style.display, 'none', '展开后胶囊自己收起');

  sr.getElementById('mini').click();
  assert.equal(card.style.display, 'none', '点减号收回去');
  assert.equal(pill.style.display, 'inline-flex');

  dom.window.close();
});

/**
 * 点卡片不能穿透：卡片是浮在推荐列表上面的独立元素，
 * 事件却会一路冒到 document，被 B 站的委托监听接住 ——
 * 表现就是「点一下卡片，页面跳到推荐视频」。
 */
test('点卡片内部不会把点击冒泡给页面', async () => {
  const { dom, sr } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150 }
  });

  let pageClicks = 0;
  dom.window.document.addEventListener('click', () => { pageClicks++; });

  // 先确认监听确实在工作：点一下选集条目，事件照常冒到 document
  dom.window.document.querySelector('.video-pod__item').click();
  assert.equal(pageClicks, 1, '页面上的监听应当收到普通点击');

  sr.getElementById('pill').click();          // 展开（胶囊自身也不该冒泡）
  assert.equal(pageClicks, 1, '点胶囊不能冒泡到页面');

  sr.getElementById('sub').click();            // 卡片正文
  sr.getElementById('pct').click();
  sr.getElementById('fill').click();
  assert.equal(pageClicks, 1, '点卡片正文不能穿透到下面的推荐列表');

  dom.window.close();
});

test('倒序合集：点按钮切换后集数与百分比按时间顺序重算', async () => {
  const { dom, sr } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 255, currentTime: 0, playbackRate: 1 }
  });

  const order = sr.getElementById('order');
  const ep = sr.getElementById('ep');

  assert.equal(order.textContent, '正序');
  assert.equal(ep.textContent, '1 / 6 集');
  assert.equal(sr.getElementById('pct').textContent, '0.0');

  order.click();                                // → 倒序
  assert.equal(order.textContent, '倒序');
  // 数组第一集在倒序合集里是最后一集；前面 5 集共 995s
  assert.equal(ep.textContent, '6 / 6 集');
  assert.equal(sr.getElementById('pct').textContent, '79.6');
  assert.ok(order.classList.contains('on'));

  // 选择要按合集的 key 记住（这个是 season:900001）
  assert.equal(dom.window.localStorage.getItem('bcp.order'), JSON.stringify({ 'season:900001': 1 }));

  order.click();                                // 切回正序
  assert.equal(order.textContent, '正序');
  assert.equal(ep.textContent, '1 / 6 集');
  assert.equal(dom.window.localStorage.getItem('bcp.order'), '{}');

  dom.window.close();
});

test('倒序选择按合集记忆：刷新后仍然生效', async () => {
  const options = {
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 255, currentTime: 0 }
  };

  const first = await bootDom(options);
  first.sr.getElementById('order').click();
  const saved = first.dom.window.localStorage.getItem('bcp.order');
  first.dom.window.close();

  const html = page.buildPage(options);
  const dom = page.createDom(html, options.url);
  // jsdom 实例之间不共享 storage，手动把上一次的选择塞进新页面
  dom.window.localStorage.setItem('bcp.order', saved);
  page.attachVideo(dom.window.document, options.video);
  dom.window.eval(loadBundle());
  await new Promise((resolve) => setTimeout(resolve, 1000));

  const sr = dom.window.document.getElementById('bcp-host').shadowRoot;
  assert.equal(sr.getElementById('order').textContent, '倒序');
  assert.equal(sr.getElementById('ep').textContent, '6 / 6 集');
  dom.window.close();
});

/**
 * 这个项目只该「加一个浮层」，不该动 B 站自己的节点。
 * 早期版本会往选集标题里插一个百分比徽标，代价是可能干扰选集点击 —— 现在整段去掉了，
 * 这条测试就是防止它被悄悄加回来。
 */
test('注入后不改动页面原有 DOM，宿主容器对点击透明', async () => {
  const { dom } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150 }
  }, 900);

  assert.equal(dom.window.document.querySelectorAll('.bcp-chip').length, 0);

  const host = dom.window.document.getElementById('bcp-host');
  assert.equal(host.style.pointerEvents, 'none', '宿主容器必须对点击透明');

  // 卡片本体必须是 auto：否则点击会穿透到下面的推荐列表
  assert.match(loadBundle(), /\.card\{[^}]*pointer-events:auto/);

  dom.window.close();
});
