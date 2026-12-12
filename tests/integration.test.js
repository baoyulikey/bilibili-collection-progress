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
    remEp: text('rem-ep'),
    rate: text('rate'),
    need: text('need'),
    // 'none' = 这一行被整行收起（1x 倍速时倍速与两行「预计」都没有增量信息）
    remEpRowDisplay: sr.getElementById('rem-ep-row').style.display,
    rateRowDisplay: sr.getElementById('rate-row').style.display,
    needRowDisplay: sr.getElementById('need-row').style.display,
    cardDisplay: sr.getElementById('card').style.display,
    // 默认收起 = 只折叠内容区，标题栏留着
    bodyDisplay: sr.getElementById('bd').style.display,
    hdPct: text('hd-pct')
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
  // 本集 255s 里已看 191.25s，剩 63.75s ÷ 1.5 ≈ 43s
  assert.equal(result.remEp, '00:43');
  assert.equal(result.rate, '1.5x');
  // 非 1x 时倍速行与两行「预计」都必须显示
  assert.notEqual(result.remEpRowDisplay, 'none');
  assert.notEqual(result.rateRowDisplay, 'none');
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
  // 1x 倍速下倍速行与两行「预计」都没有增量信息，三行一起收起 → 只剩 3 行
  assert.equal(result.remEpRowDisplay, 'none');
  assert.equal(result.rateRowDisplay, 'none');
  assert.equal(result.needRowDisplay, 'none');
  assert.equal(result.remain, '16:35');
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
 * 默认收起（1.7.0 起的新形态）：
 * 一进合集页就把 250×200 的卡片摊在视频上会挡住内容，但缩成一枚小胶囊又看不清也拖不动。
 * 所以默认只折叠**内容区**：宽度、标题栏、右侧按钮全都留着，收起后照样能拖、能看到百分比。
 */
test('默认收起：只折叠内容区，标题栏与宽度都保留', async () => {
  const { dom, sr } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150, playbackRate: 1.5 }
  });

  const card = sr.getElementById('card');
  const bd = sr.getElementById('bd');
  const hdPct = sr.getElementById('hd-pct');
  const fold = sr.getElementById('fold');

  assert.notEqual(card.style.display, 'none', '卡片本体要留着（只是内容收起来）');
  assert.equal(card.classList.contains('folded'), true);
  assert.equal(bd.style.display, 'none', '默认收起：内容区不可见');

  // 标题栏还在，而且上面就能看到进度、能拖动
  assert.ok(sr.getElementById('hd'), '标题栏必须保留，否则收起后就没法拖了');
  assert.notEqual(hdPct.style.display, 'none', '收起时标题栏要显示百分比');
  assert.equal(hdPct.textContent, '15.3%');
  assert.equal(fold.textContent, '+', '收起时按钮是「展开」');
  assert.equal(fold.getAttribute('aria-expanded'), 'false');

  // 宽度由 CSS 固定，收起不改变（不是变成小胶囊）
  assert.match(loadBundle(), /\.card\{[^}]*width:252px/);
  assert.doesNotMatch(loadBundle(), /\.pill\{/, '胶囊那一套已经删掉了');

  fold.click();
  assert.equal(card.classList.contains('folded'), false, '点 + 展开');
  assert.notEqual(bd.style.display, 'none', '内容区回来了');
  assert.equal(hdPct.style.display, 'none', '展开后百分比交给正文大字');
  assert.equal(fold.textContent, '\u2212', '展开后按钮是「收起」');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');

  fold.click();
  assert.equal(card.classList.contains('folded'), true, '点减号收回去');
  assert.equal(bd.style.display, 'none');

  dom.window.close();
});

/**
 * 点 ×：整块浮层消失，而且**本次页面不再复活**（用户：只有刷新页面它才可以重新出来）。
 * 主循环每 800ms 跑一次，很容易把藏起来的东西又画回来，所以这里等两个 tick 再断言。
 */
test('点 × 彻底关闭：主循环不会把它画回来，重新注入（刷新）才出现', async () => {
  const options = {
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150, playbackRate: 1.5 }
  };

  const { dom, host, sr } = await bootDom(options, 900);

  sr.getElementById('close').click();
  assert.equal(host.style.display, 'none', '点 × 后整块浮层消失');

  await new Promise((resolve) => setTimeout(resolve, 1800));
  assert.equal(host.style.display, 'none', '主循环跑了两个 tick 也不能让它自己回来');
  // 也不该写任何持久化：刷新页面必须能重新出现
  assert.equal(dom.window.localStorage.getItem('bcp.closed'), null);
  dom.window.close();

  // 重新注入一次 = 刷新页面，卡片应当照常出现
  const again = await bootDom(options, 900);
  assert.notEqual(again.host.style.display, 'none', '刷新后要重新出现');
  assert.notEqual(again.sr.getElementById('card').style.display, 'none');
  again.dom.window.close();
});

/**
 * 标题栏上的按钮必须点得动。
 *
 * 1.6.0 的减号「点了没反应」，根因是 pointerdown 在标题栏上做了 setPointerCapture：
 * 指针捕获后，后面的 click 被重定向到标题栏，按钮自己收不到。
 * 现在改成「按在 button 上就不开始拖动」，这条用例锁住它。
 */
test('按在标题栏按钮上不会开始拖动（减号 / 叉号都必须点得动）', async () => {
  const { dom, host, sr } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150 }
  });

  const fold = sr.getElementById('fold');
  const mouse = (type, init) => new dom.window.MouseEvent(type, { bubbles: true, ...init });

  fold.dispatchEvent(mouse('pointerdown', { button: 0, clientX: 1200, clientY: 700 }));
  dom.window.dispatchEvent(mouse('pointermove', { clientX: 400, clientY: 300 }));
  dom.window.dispatchEvent(mouse('pointerup', {}));
  assert.equal(host.style.left, '', '按在按钮上不该进入拖动（进入拖动会切到 left 定位）');

  fold.dispatchEvent(mouse('pointerdown', { button: 0, clientX: 1200, clientY: 700 }));
  fold.click();
  assert.equal(sr.getElementById('bd').style.display, '', '点减号/加号要真的展开');

  sr.getElementById('close').click();
  assert.equal(host.style.display, 'none', '点叉号要真的关掉');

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

  sr.getElementById('fold').click();           // 展开（标题栏上的按钮也不该冒泡）
  assert.equal(pageClicks, 1, '点标题栏按钮不能冒泡到页面');

  sr.getElementById('sub').click();            // 卡片正文
  sr.getElementById('pct').click();
  sr.getElementById('fill').click();
  sr.getElementById('hd').click();             // 收起状态下的标题栏（可拖区）
  assert.equal(pageClicks, 1, '点卡片正文 / 标题栏不能穿透到下面的推荐列表');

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

/**
 * 拖动松手后，位置必须归用户。
 *
 * 1.7.0 的 bug：松手时还会跑一次自动避让，用户把卡片放到播放器 / 选集面板上方，
 * 松手瞬间就被「扔」到候选角落（左下角或右下角）—— 看起来像瞬移、像闪现。
 * 现在改成：拖过 = 手动模式，只夹回视口，绝不再避让；后续 tick 也不动。
 */
test('拖动松手后位置归用户：不会被避让扔到角落，后续 tick 也不动', async () => {
  const { dom, host, sr } = await bootDom({
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150 }
  }, 900);

  const W = dom.window.innerWidth;
  const H = dom.window.innerHeight;
  const CARD_W = 252;
  const CARD_H = 40;

  // jsdom 里所有 getBoundingClientRect 都是 0，这里给出可控的矩形：
  // 播放器铺满大半个页面，保证「拖到中间」一定与障碍物相交（旧代码正是在这里触发避让）。
  const player = dom.window.document.getElementById('bilibili-player');
  player.getBoundingClientRect = () => ({
    left: 0, top: 60, width: W, height: H - 100,
    right: W, bottom: H - 40, x: 0, y: 60
  });

  // host 的矩形跟着内联样式走，拖动与断言才对得上
  host.getBoundingClientRect = () => {
    const left = parseFloat(host.style.left);
    const top = parseFloat(host.style.top);
    const l = Number.isFinite(left) ? left : W - 20 - CARD_W;   // 默认右下角锚点
    const t = Number.isFinite(top) ? top : H - 20 - CARD_H;
    return {
      left: l, top: t, width: CARD_W, height: CARD_H,
      right: l + CARD_W, bottom: t + CARD_H, x: l, y: t
    };
  };

  const hd = sr.getElementById('hd');
  const mouse = (type, init) => new dom.window.MouseEvent(type, { bubbles: true, ...init });

  // 从右下角把卡片拖到页面中间（左 352 / 上 288）
  const fromX = W - 20 - CARD_W + 30;
  const fromY = H - 20 - CARD_H + 12;
  hd.dispatchEvent(mouse('pointerdown', { button: 0, clientX: fromX, clientY: fromY }));
  dom.window.dispatchEvent(mouse('pointermove', { clientX: 382, clientY: 300 }));
  dom.window.dispatchEvent(mouse('pointerup', {}));

  assert.equal(host.style.left, '352px', '松手后要停在用户放下的位置');
  assert.equal(host.style.top, '288px', '不能被避让算法挪到角落');

  // 写入位置记忆（下次进来还原）
  assert.deepEqual(
    JSON.parse(dom.window.localStorage.getItem('bcp.pos')),
    { left: 352, top: 288 }
  );

  // 主循环每 800ms 会调一次 paint -> layout，手动模式下也不能再挪
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.equal(host.style.left, '352px', '后续 tick 不许再动');
  assert.equal(host.style.top, '288px');

  // 只是点一下标题栏（没拖动）也不许改变位置
  hd.dispatchEvent(mouse('pointerdown', { button: 0, clientX: 500, clientY: 300 }));
  dom.window.dispatchEvent(mouse('pointerup', { clientX: 501, clientY: 300 }));
  assert.equal(host.style.left, '352px');
  assert.equal(host.style.top, '288px');

  dom.window.close();
});
