/**
 * 端到端测试：跑**构建产物** content.js（不是 src），
 * 在 jsdom 里加载迷你视频页，断言界面上真正显示出来的数字与交互。
 *
 * 为什么这层不能省：
 *   「点卡片穿透推荐列表」「按按钮变成拖动」「松手被避让扔到角落」这三类问题，
 *   只有整页 + 真实事件 + 真实构建产物才测得出来，组件级测试看不见。
 */

import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JSDOM } from 'jsdom';

import { attachVideo, buildPage, createDom, type PageOptions, type VideoProps } from '../support/page';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BUNDLE = path.join(ROOT, 'extension/content.js');

function loadBundle(): string {
  if (!fs.existsSync(BUNDLE)) throw new Error('extension/content.js 不存在，先执行 npm run build');
  return fs.readFileSync(BUNDLE, 'utf8');
}

/**
 * Vue 的 DOM 更新是异步的（微任务）。
 * 点完按钮立刻断言会读到上一帧的内容，所以每次点击后让出一次宏任务。
 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const SEASON_DURATIONS = [
  { duration: 255 }, { duration: 210 }, { duration: 195 },
  { duration: 240 }, { duration: 180 }, { duration: 170 }
];

const MULTI_DURATIONS = [
  { duration: 105 }, { duration: 133 }, { duration: 140 }, { duration: 150 },
  { duration: 120 }, { duration: 160 }, { duration: 130 }, { duration: 136 }
];

interface BootOptions extends PageOptions {
  video?: VideoProps;
}

interface Booted {
  dom: JSDOM;
  host: HTMLElement;
  sr: ShadowRoot;
}

/** 建页面 + 注入产物，返回 dom 与 shadow root */
async function bootDom(options: BootOptions, wait = 1000): Promise<Booted> {
  const dom = createDom(buildPage(options), options.url);
  attachVideo(dom.window.document, options.video);
  dom.window.eval(loadBundle());

  await new Promise((resolve) => setTimeout(resolve, wait));

  const host = dom.window.document.getElementById('bcp-host');
  const sr = host?.shadowRoot;

  if (!host || !sr) {
    dom.window.close();
    throw new Error('卡片没有挂载（bcp-host / shadowRoot 缺失）');
  }

  return { dom, host, sr };
}

const text = (sr: ShadowRoot, id: string): string | null => sr.getElementById(id)?.textContent ?? null;

const opened: JSDOM[] = [];
afterEach(() => {
  while (opened.length) opened.pop()?.window.close();
});

describe('端到端：数据渲染', () => {
  it('合集页：首集看一半，面板数字正确', async () => {
    const { dom, host, sr } = await bootDom({
      mode: 'season',
      currentIndex: 0,
      durations: SEASON_DURATIONS,
      video: { duration: 200, currentTime: 150, playbackRate: 1.5 }
    });
    opened.push(dom);

    expect(host.isConnected).toBe(true);
    expect(text(sr, 'ttl')).toBe('测试用合集');
    expect(text(sr, 'pct')).toBe('15.3');
    expect(text(sr, 'sub')).toBe('已看 03:11 / 共 20:50');
    expect(sr.getElementById('total')).toBeNull();
    expect(sr.getElementById('watched')).toBeNull();
    expect(text(sr, 'ep')).toBe('1 / 6 集');
    expect(text(sr, 'cur')).toBe('03:11 / 04:15');
    // 剩余 1058.75s = 17:39（内容口径）
    expect(text(sr, 'rem')).toBe('17:39');
    // 内容口径：本集 255s 里已看 191.25s，还剩 63.75s
    expect(text(sr, 'rem-ep')).toBe('01:04');
    // 折算口径：63.75s ÷ 1.5 ≈ 43s
    expect(text(sr, 'ep-predict')).toBe('00:43');
    expect(text(sr, 'col-predict')).toBe('11:46');
    expect(text(sr, 'ep-predict-label')).toBe('本集剩余按 1.5x 预计');
    expect(text(sr, 'col-predict-label')).toBe('合集剩余按 1.5x 预计');
    expect(text(sr, 'rate')).toBe('1.5x');
    // 非 1x 时倍速行和两行「预计」一起标蓝
    expect(sr.getElementById('rate-row')?.classList.contains('predict')).toBe(true);
    expect(sr.getElementById('ep-predict-row')?.style.display).not.toBe('none');
    expect(sr.getElementById('col-predict-row')?.style.display).not.toBe('none');
  });

  it('多 P 页：集数与总时长按 pages 计算', async () => {
    const { dom, sr } = await bootDom({
      mode: 'pages',
      currentIndex: 0,
      durations: MULTI_DURATIONS,
      video: { duration: 105, currentTime: 79, playbackRate: 1 }
    });
    opened.push(dom);

    expect(text(sr, 'ttl')).toBe('测试用视频');
    expect(text(sr, 'sub')).toBe('已看 01:19 / 共 17:54');
    expect(text(sr, 'ep')).toBe('1 / 8 集');
    expect(text(sr, 'pct')).toBe('7.36');
    // 1x 倍速下两行「预计」与内容剩余完全同值，两行一起收起
    expect(sr.getElementById('ep-predict-row')?.style.display).toBe('none');
    expect(sr.getElementById('col-predict-row')?.style.display).toBe('none');
    // 但倍速行永远显示，1x 写成 1.0x
    expect(text(sr, 'rate')).toBe('1.0x');
    expect(sr.getElementById('rate-row')?.classList.contains('predict')).toBe(false);
    expect(text(sr, 'rem-ep')).toBe('00:26');
    expect(text(sr, 'rem')).toBe('16:35');
  });

  it('没有页面状态时，靠 DOM 兜底也能渲染', async () => {
    const { dom, sr } = await bootDom({
      mode: 'season',
      currentIndex: 1,
      durations: SEASON_DURATIONS,
      withState: false,
      video: { duration: 210, currentTime: 105 }
    });
    opened.push(dom);

    expect(text(sr, 'ep')).toBe('2 / 6 集');
    expect(text(sr, 'sub')).toBe('已看 06:00 / 共 20:50');
  });

  it('重复注入只渲染一份（扩展版与油猴版共存保护）', async () => {
    const dom = createDom(buildPage({ mode: 'season', currentIndex: 0, durations: SEASON_DURATIONS }));
    opened.push(dom);
    attachVideo(dom.window.document, { duration: 200, currentTime: 150 });

    const bundle = loadBundle();
    dom.window.eval(bundle);
    dom.window.eval(bundle);
    await new Promise((resolve) => setTimeout(resolve, 900));

    expect(dom.window.document.querySelectorAll('#bcp-host').length).toBe(1);
  });
});

describe('端到端：SPA 切换视频', () => {
  it('切到另一个合集后，卡片标题跟着更新（不会停在旧视频）', async () => {
    const { dom, sr } = await bootDom({
      mode: 'pages',
      currentIndex: 0,
      durations: MULTI_DURATIONS.slice(0, 4),
      video: { duration: 105, currentTime: 30, playbackRate: 1 }
    }, 900);
    opened.push(dom);

    expect(text(sr, 'ttl')).toBe('测试用视频');

    // 模拟 B 站换集：地址栏先变，DOM 过一会儿才渲染出新合集
    dom.window.history.pushState({}, '', '/video/BV1new0000002/');
    await new Promise((resolve) => setTimeout(resolve, 900));

    const doc = dom.window.document;
    (doc.querySelector('.video-pod__header .title') as HTMLElement).textContent = '2024最新 Git';
    (doc.querySelector('.video-pod__header .amt') as HTMLElement).textContent = '（1/5）';
    (doc.querySelector('.video-pod__list') as HTMLElement).innerHTML = [
      'Git 入门', 'Git 分支', 'Git 合并', 'Git 远程', 'Git 冲突'
    ].map((title) => `
      <div class="video-pod__item">
        <div class="simple-base-item">
          <div class="name">${title}</div>
          <div class="stat-item duration">10:00</div>
        </div>
      </div>`).join('');

    await new Promise((resolve) => setTimeout(resolve, 1800));

    expect(text(sr, 'ttl')).toBe('2024最新 Git');
    expect(text(sr, 'ep')).toBe('1 / 5 集');
  });
});

describe('端到端：展开 / 收起 / 关闭', () => {
  const options: BootOptions = {
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150, playbackRate: 1.5 }
  };

  it('默认收起：只折叠内容区，标题栏与宽度都保留', async () => {
    const { dom, sr } = await bootDom(options);
    opened.push(dom);

    const card = sr.getElementById('card') as HTMLElement;
    const bd = sr.getElementById('bd') as HTMLElement;
    const hdPct = sr.getElementById('hd-pct') as HTMLElement;
    const fold = sr.getElementById('fold') as HTMLButtonElement;

    expect(card.style.display).not.toBe('none');
    expect(card.classList.contains('folded')).toBe(true);
    expect(bd.style.display).toBe('none');

    // 标题栏还在，而且上面就能看到进度、能拖动
    expect(sr.getElementById('hd')).not.toBeNull();
    expect(hdPct.style.display).not.toBe('none');
    expect(hdPct.textContent).toBe('15.3%');
    expect(fold.textContent).toBe('+');
    expect(fold.getAttribute('aria-expanded')).toBe('false');

    // 宽度由 CSS 固定，收起不改变（不是变成小胶囊）
    expect(loadBundle()).toMatch(/\.card\{[^}]*width:252px/);
    expect(loadBundle()).not.toMatch(/\.pill\{/);

    fold.click();
    await flush();
    expect(card.classList.contains('folded')).toBe(false);
    expect(bd.style.display).not.toBe('none');
    expect(hdPct.style.display).toBe('none');
    expect(fold.textContent).toBe('\u2212');
    expect(fold.getAttribute('aria-expanded')).toBe('true');

    fold.click();
    await flush();
    expect(card.classList.contains('folded')).toBe(true);
    expect(bd.style.display).toBe('none');
  });

  it('点 × 彻底关闭：主循环不会把它画回来，重新注入（刷新）才出现', async () => {
    const first = await bootDom(options, 900);
    opened.push(first.dom);

    ;(first.sr.getElementById('close') as HTMLButtonElement).click();
    expect(first.host.style.display).toBe('none');

    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(first.host.style.display).toBe('none');
    // 也不该写任何持久化：刷新页面必须能重新出现
    expect(first.dom.window.localStorage.getItem('bcp.closed')).toBeNull();

    // 重新注入一次 = 刷新页面，卡片应当照常出现
    const again = await bootDom(options, 900);
    opened.push(again.dom);
    expect(again.host.style.display).not.toBe('none');
    expect((again.sr.getElementById('card') as HTMLElement).style.display).not.toBe('none');
  });
});

describe('端到端：交互不打扰页面', () => {
  const options: BootOptions = {
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 200, currentTime: 150 }
  };

  it('按在标题栏按钮上不会开始拖动（减号 / 叉号都必须点得动）', async () => {
    const { dom, host, sr } = await bootDom(options);
    opened.push(dom);

    const fold = sr.getElementById('fold') as HTMLElement;
    const mouse = (type: string, init: MouseEventInit) =>
      new dom.window.MouseEvent(type, { bubbles: true, ...init });

    fold.dispatchEvent(mouse('pointerdown', { button: 0, clientX: 1200, clientY: 700 }));
    dom.window.dispatchEvent(mouse('pointermove', { clientX: 400, clientY: 300 }));
    dom.window.dispatchEvent(mouse('pointerup', {}));
    expect(host.style.left).toBe('');

    fold.dispatchEvent(mouse('pointerdown', { button: 0, clientX: 1200, clientY: 700 }));
    fold.click();
    await flush();
    expect((sr.getElementById('bd') as HTMLElement).style.display).toBe('');

    (sr.getElementById('close') as HTMLButtonElement).click();
    expect(host.style.display).toBe('none');
  });

  it('点卡片内部不会把点击冒泡给页面', async () => {
    const { dom, sr } = await bootDom(options);
    opened.push(dom);

    let pageClicks = 0;
    dom.window.document.addEventListener('click', () => { pageClicks += 1; });

    // 先确认监听确实在工作：点一下选集条目，事件照常冒到 document
    (dom.window.document.querySelector('.video-pod__item') as HTMLElement).click();
    expect(pageClicks).toBe(1);

    // 展开（标题栏上的按钮也不该冒泡）
    (sr.getElementById('fold') as HTMLButtonElement).click();
    await flush();
    expect(pageClicks).toBe(1);

    (sr.getElementById('sub') as HTMLElement).click();
    (sr.getElementById('pct') as HTMLElement).click();
    (sr.getElementById('fill') as HTMLElement).click();
    (sr.getElementById('hd') as HTMLElement).click();
    expect(pageClicks).toBe(1);
  });

  it('注入后不改动页面原有 DOM，宿主容器对点击透明', async () => {
    const { dom, host } = await bootDom(options, 900);
    opened.push(dom);

    expect(dom.window.document.querySelectorAll('.bcp-chip').length).toBe(0);
    expect(host.style.pointerEvents).toBe('none');
    // 卡片本体必须是 auto：否则点击会穿透到下面的推荐列表
    expect(loadBundle()).toMatch(/\.card\{[^}]*pointer-events:auto/);
  });
});

describe('端到端：顺序切换', () => {
  const options: BootOptions = {
    mode: 'season',
    currentIndex: 0,
    durations: SEASON_DURATIONS,
    video: { duration: 255, currentTime: 0, playbackRate: 1 }
  };

  it('倒序合集：点按钮切换后集数与百分比按时间顺序重算', async () => {
    const { dom, sr } = await bootDom(options);
    opened.push(dom);

    const order = sr.getElementById('order') as HTMLElement;
    const ep = sr.getElementById('ep') as HTMLElement;

    // 按钮左侧有个双向箭头图标，提示「这里可以切换」。
    // 这条专门防一类静默回归：若整块覆盖按钮内容，图标会被抹掉，而文字断言照样通过。
    expect(order.querySelector('svg.ico')).not.toBeNull();
    expect(text(sr, 'order-text')).toBe('正序');

    expect(order.textContent).toBe('正序');
    expect(ep.textContent).toBe('1 / 6 集');
    expect(text(sr, 'pct')).toBe('0.0');

    order.click();                                  // → 倒序
    await flush();
    expect(order.textContent).toBe('倒序');
    expect(text(sr, 'order-text')).toBe('倒序');
    expect(order.querySelector('svg.ico')).not.toBeNull();
    // 数组第一集在倒序合集里是最后一集；前面 5 集共 995s
    expect(ep.textContent).toBe('6 / 6 集');
    expect(text(sr, 'pct')).toBe('79.6');
    expect(order.classList.contains('on')).toBe(true);

    // 选择要按合集的 key 记住（这个是 season:900001）
    expect(dom.window.localStorage.getItem('bcp.order')).toBe(JSON.stringify({ 'season:900001': 1 }));

    order.click();                                  // 切回正序
    await flush();
    expect(order.textContent).toBe('正序');
    expect(ep.textContent).toBe('1 / 6 集');
    expect(dom.window.localStorage.getItem('bcp.order')).toBe('{}');
  });

  it('倒序选择按合集记忆：刷新后仍然生效', async () => {
    const first = await bootDom(options);
    opened.push(first.dom);
    (first.sr.getElementById('order') as HTMLButtonElement).click();
    await flush();
    const saved = first.dom.window.localStorage.getItem('bcp.order');

    // jsdom 实例之间不共享 storage，手动把上一次的选择塞进新页面
    const dom = createDom(buildPage(options), options.url);
    opened.push(dom);
    dom.window.localStorage.setItem('bcp.order', saved as string);
    attachVideo(dom.window.document, options.video);
    dom.window.eval(loadBundle());
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const sr = dom.window.document.getElementById('bcp-host')?.shadowRoot as ShadowRoot;
    expect((sr.getElementById('order') as HTMLElement).textContent).toBe('倒序');
    expect((sr.getElementById('ep') as HTMLElement).textContent).toBe('6 / 6 集');
  });
});

describe('端到端：拖动', () => {
  it('拖动松手后位置归用户：不会被避让扔到角落，后续 tick 也不动', async () => {
    const { dom, host, sr } = await bootDom({
      mode: 'season',
      currentIndex: 0,
      durations: SEASON_DURATIONS,
      video: { duration: 200, currentTime: 150 }
    }, 900);
    opened.push(dom);

    const W = dom.window.innerWidth;
    const H = dom.window.innerHeight;
    const CARD_W = 252;
    const CARD_H = 40;

    // jsdom 里所有 getBoundingClientRect 都是 0，这里给出可控的矩形：
    // 播放器铺满大半个页面，保证「拖到中间」一定与障碍物相交（旧代码正是在这里触发避让）。
    const player = dom.window.document.getElementById('bilibili-player') as HTMLElement;
    player.getBoundingClientRect = () => ({
      left: 0, top: 60, width: W, height: H - 100,
      right: W, bottom: H - 40, x: 0, y: 60, toJSON: () => ({})
    } as DOMRect);

    // host 的矩形跟着内联样式走，拖动与断言才对得上
    host.getBoundingClientRect = () => {
      const left = parseFloat(host.style.left);
      const top = parseFloat(host.style.top);
      const l = Number.isFinite(left) ? left : W - 20 - CARD_W;   // 默认右下角锚点
      const t = Number.isFinite(top) ? top : H - 20 - CARD_H;
      return {
        left: l, top: t, width: CARD_W, height: CARD_H,
        right: l + CARD_W, bottom: t + CARD_H, x: l, y: t, toJSON: () => ({})
      } as DOMRect;
    };

    const hd = sr.getElementById('hd') as HTMLElement;
    const mouse = (type: string, init: MouseEventInit) =>
      new dom.window.MouseEvent(type, { bubbles: true, ...init });

    // 从右下角把卡片拖到页面中间（左 352 / 上 288）
    const fromX = W - 20 - CARD_W + 30;
    const fromY = H - 20 - CARD_H + 12;
    hd.dispatchEvent(mouse('pointerdown', { button: 0, clientX: fromX, clientY: fromY }));
    dom.window.dispatchEvent(mouse('pointermove', { clientX: 382, clientY: 300 }));
    dom.window.dispatchEvent(mouse('pointerup', {}));

    expect(host.style.left).toBe('352px');
    expect(host.style.top).toBe('288px');

    // 写入位置记忆（下次进来还原）
    expect(JSON.parse(dom.window.localStorage.getItem('bcp.pos') as string)).toEqual({ left: 352, top: 288 });

    // 主循环每 800ms 会调一次 paint -> layout，手动模式下也不能再挪
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(host.style.left).toBe('352px');
    expect(host.style.top).toBe('288px');

    // 只是点一下标题栏（没拖动）也不许改变位置
    hd.dispatchEvent(mouse('pointerdown', { button: 0, clientX: 500, clientY: 300 }));
    dom.window.dispatchEvent(mouse('pointerup', { clientX: 501, clientY: 300 }));
    expect(host.style.left).toBe('352px');
    expect(host.style.top).toBe('288px');
  });
});

/**
 * 展开之后卡片变高，落点必须重算 —— 否则它会压在播放器上。
 *
 * 说明：这条断言的是「展开后的最终位置」，它锁住结果，但抓不到「量尺寸的时机偏早」这类
 * 纯时序问题 —— jsdom 里没有真实布局，只要再多跑一次布局就自愈了。
 * 那次时序问题（rAF 在无头浏览器里不产帧，导致展开后再也不布局）是靠真浏览器截图发现的，
 * 修法见 usePlacement.schedule() 的注释：改用 nextTick，语义是「这批 DOM 更新做完之后」。
 */
describe('端到端：展开后重新落点', () => {
  it('展开后卡片离开播放器（不再压住视频）', async () => {
    const { dom, host, sr } = await bootDom({
      mode: 'season',
      currentIndex: 0,
      durations: SEASON_DURATIONS,
      video: { duration: 255, currentTime: 0 }
    }, 900);
    opened.push(dom);

    const W = dom.window.innerWidth;
    const H = dom.window.innerHeight;
    const CARD_W = 252;

    // 播放器占右半边：先看卡片默认落在右下角，展开时就会压上去
    const player = dom.window.document.getElementById('bilibili-player') as HTMLElement;
    player.getBoundingClientRect = () => ({
      left: 683, top: 0, width: 683, height: 600,
      right: W, bottom: 600, x: 683, y: 0, toJSON: () => ({})
    } as DOMRect);

    const bd = sr.getElementById('bd') as HTMLElement;
    host.getBoundingClientRect = () => {
      const folded = bd.style.display === 'none';
      const height = folded ? 40 : 294;
      const left = parseFloat(host.style.left);
      const top = parseFloat(host.style.top);
      const l = Number.isFinite(left) ? left : W - 20 - CARD_W;
      const t = Number.isFinite(top) ? top : H - 20 - height;
      return {
        left: l, top: t, width: CARD_W, height,
        right: l + CARD_W, bottom: t + height, x: l, y: t, toJSON: () => ({})
      } as DOMRect;
    };

    // 展开：高度 40 -> 294，右下角锚点会把卡片顶到播放器上，必须被挪开
    (sr.getElementById('fold') as HTMLButtonElement).click();
    await flush();

    const rect = host.getBoundingClientRect();
    const overlapsPlayer = rect.left < W && rect.right > 683 && rect.top < 600 && rect.bottom > 0;
    expect(overlapsPlayer).toBe(false);
    expect(host.style.left).toBe('8px');
  });
});

/**
 * 明细区行数：1x 是 5 行（当前集数 / 本集进度 / 本集剩余 / 合集剩余 / 当前倍速），
 * 非 1x 再加两行「按 x 预计」共 7 行。
 *
 * 这条是为了防一类低级但很丑的错：把「当前集数 / 本集进度」写了两遍，
 * 界面会冒出两套同名行、第二套还全是 '-'（重复 id 时按 id 只能命中第一个）。
 */
describe('端到端：明细区结构', () => {
  const visibleRows = (sr: ShadowRoot): Element[] =>
    Array.from(sr.querySelectorAll('.bd > .row')).filter((node) => (node as HTMLElement).style.display !== 'none');

  it('1x 显示 5 行，非 1x 显示 7 行，且没有重复标签', async () => {
    const normal = await bootDom({
      mode: 'season',
      currentIndex: 0,
      durations: SEASON_DURATIONS,
      video: { duration: 255, currentTime: 0, playbackRate: 1 }
    }, 900);
    opened.push(normal.dom);

    const normalRows = visibleRows(normal.sr);
    expect(normalRows.length).toBe(5);
    expect(normalRows.map((row) => row.querySelector('span')?.textContent))
      .toEqual(['当前集数', '本集进度', '本集剩余时长', '合集剩余时长', '当前倍速']);

    const fast = await bootDom({
      mode: 'season',
      currentIndex: 0,
      durations: SEASON_DURATIONS,
      video: { duration: 255, currentTime: 0, playbackRate: 1.5 }
    }, 900);
    opened.push(fast.dom);

    const fastRows = visibleRows(fast.sr);
    expect(fastRows.length).toBe(7);
    expect(fastRows.map((row) => row.querySelector('span')?.textContent))
      .toEqual([
        '当前集数', '本集进度', '本集剩余时长', '合集剩余时长', '当前倍速',
        '本集剩余按 1.5x 预计', '合集剩余按 1.5x 预计'
      ]);
  });
});
