import { describe, expect, it } from 'vitest';

import { createCollect } from '../../src/core/collect';
import { createSite } from '../../src/core/site';
import type { Rect } from '../../src/types';
import { buildPage, createDom } from '../support/page';

/* ---------------- 构造状态（字段名与 B 站一致） ---------------- */

function seasonState(durations: number[], currentIndex: number): Record<string, unknown> {
  const episodes = durations.map((duration, i) => ({
    cid: 1000 + i,
    title: `第 ${i + 1} 集`,
    arc: { duration, title: `第 ${i + 1} 集` }
  }));
  const current = episodes[currentIndex] as { cid: number };

  return {
    cid: current.cid,
    p: currentIndex + 1,
    videoData: {
      bvid: 'BV1test00001',
      cid: current.cid,
      ugc_season: { id: 42, title: '合集', sections: [{ episodes }] }
    }
  };
}

function pagesState(durations: number[], currentIndex: number): Record<string, unknown> {
  const pages = durations.map((duration, i) => ({ cid: 2000 + i, part: `P${i + 1}`, duration }));
  const current = pages[currentIndex] as { cid: number };

  return {
    cid: current.cid,
    p: currentIndex + 1,
    videoData: { bvid: 'BV1test00001', cid: current.cid, title: '测试用视频', pages }
  };
}

/* ---------------- 假环境 ---------------- */

const fakeWindow = (innerHeight = 900) => ({ innerHeight } as unknown as Window);

const fakeLocation = (search = '', pathname = '/video/BV1test00001/') =>
  ({ search, pathname, href: `https://www.bilibili.com${pathname}${search}` } as unknown as Location);

const fakeDocument = (impl: Record<string, unknown>) => impl as unknown as Document;

function fakeEl(rect: Rect): Element {
  return { getBoundingClientRect: () => rect } as unknown as Element;
}

const rectOf = (left: number, top: number, width: number, height: number): Rect =>
  ({ left, top, width, height, right: left + width, bottom: top + height } as unknown as Rect);

/* ---------------- parseStateText ---------------- */

describe('parseStateText', () => {
  const site = createSite();

  it('能从脚本文本里截出 JSON', () => {
    expect(site.parseStateText('window.__INITIAL_STATE__ = {"a":1};(function(){})();')).toEqual({ a: 1 });
  });

  it('字符串里的花括号不会打乱配对', () => {
    const text = 'window.__INITIAL_STATE__ = {"title":"有 } 和 { 的标题","n":2};(function(){})();';
    expect(site.parseStateText(text)).toEqual({ title: '有 } 和 { 的标题', n: 2 });
  });

  it('裸 undefined 能被兜底修成 null', () => {
    const text = 'window.__INITIAL_STATE__ = {"a":undefined,"b":1};(function(){})();';
    expect(site.parseStateText(text)).toEqual({ a: null, b: 1 });
  });

  it('没有 __INITIAL_STATE__ 时返回 null', () => {
    expect(site.parseStateText('console.log(1)')).toBeNull();
    expect(site.parseStateText(null)).toBeNull();
  });
});

/* ---------------- fromState ---------------- */

describe('fromState', () => {
  it('合集按 sections 摊平，当前集用 cid 精确匹配', () => {
    const site = createSite();
    const model = site.fromState(seasonState([255, 210, 195, 240, 180, 170], 2));

    expect(model).not.toBeNull();
    expect(model?.episodes.length).toBe(6);
    expect(model?.currentIndex).toBe(2);
    expect(model?.source).toBe('state');
    expect(model?.title).toBe('合集');
    expect(model?.key).toBe('season:42');
    expect(model?.episodes.reduce((sum, ep) => sum + ep.duration, 0)).toBe(1250);
  });

  it('多 P 按 cid 匹配，匹配不到时用 ?p= 兜底', () => {
    const durations = [105, 133, 140, 150, 120, 160, 130, 136];
    const state = pagesState(durations, 0);
    // 把根级 cid 抹掉，模拟「页面状态里当前集未知，只能靠 URL」的情况
    delete state.cid;
    delete (state.videoData as Record<string, unknown>).cid;
    state.p = undefined;

    const site = createSite({ loc: fakeLocation('?p=5') });
    const model = site.fromState(state);

    expect(model?.currentIndex).toBe(4);
    expect(model?.key).toBe('pages:BV1test00001');
  });

  it('多 P 有 ?p= 时以地址栏为准（SPA 切 P 后全局 cid 还是旧的）', () => {
    const site = createSite({ loc: fakeLocation('?p=3') });
    const model = site.fromState(pagesState([107, 429, 279, 130], 0));

    expect(model?.currentIndex).toBe(2);
  });

  it('状态属于另一条视频（SPA 切走后全局状态还是旧的）时直接返回 null', () => {
    const site = createSite({ loc: fakeLocation('', '/video/BV1other0001/') });

    expect(site.fromState(pagesState([107, 429], 0))).toBeNull();
    expect(site.fromState(seasonState([255, 210], 0))).toBeNull();
  });

  it('多 P 视频同时挂在 UP 合集里时，以视频自己的分 P 为准', () => {
    // 真实案例（BV1Zn4y1X7AZ）：25 P 的 Docker 课，同时属于 46 集的「AI应用&智能体」合集。
    // 看的是这门课，就该按 25 P 算；按外层合集算会把 46 个不同课程加在一起（1000 多小时）。
    const state = pagesState([107, 429, 279, 130, 240], 0);
    const episodes = Array.from({ length: 46 }, (_, i) => ({
      cid: 5000 + i,
      title: `第 ${i + 1} 课`,
      arc: { duration: 3600 }
    }));
    (state.videoData as Record<string, unknown>).ugc_season = { id: 999, sections: [{ episodes }] };

    const site = createSite();
    const model = site.fromState(state);

    expect(model?.key).toBe('pages:BV1test00001');
    // 多 P 时标题是这条视频自己的名字，不是外层合集（用户只关心眼前这一栏）
    expect(model?.title).toBe('测试用视频');
    expect(model?.episodes.length).toBe(5);
    expect(model?.currentIndex).toBe(0);
    expect(model?.episodes[1]?.title).toBe('P2');
  });

  it('单 P 视频在外层合集里时，仍按合集算', () => {
    const state = seasonState([255, 210, 195], 1);
    // 真实页面里 videoData.pages 也常在，但只有当前这 1 项
    (state.videoData as Record<string, unknown>).pages = [
      { cid: 1001, page: 1, part: '正片', duration: 210 }
    ];

    const site = createSite();
    const model = site.fromState(state);

    expect(model?.key).toBe('season:42');
    expect(model?.episodes.length).toBe(3);
    expect(model?.currentIndex).toBe(1);
  });

  it('多分区合集只算当前视频所在的分区，标题用分区名', () => {
    // 真实案例 BV1psUBznEnY：「爆笑回顾」9 个分区共 160 集，
    // 当前视频在「恐龙战队」分区（17 集），卡片就该按这 17 集算，而不是整个 160 集。
    const section = (id: number, title: string, base: number, count: number) => ({
      id,
      title,
      episodes: Array.from({ length: count }, (_, i) => ({
        cid: base + i,
        bvid: `BV${id}000000${i}`,
        title: `${title}${i + 1}`,
        arc: { duration: 600 + i }
      }))
    });
    const state = {
      bvid: 'BV200000002',
      cid: 2002,
      p: 1,
      videoData: {
        bvid: 'BV200000002',
        cid: 2002,
        title: '恐龙战队3',
        pages: [{ cid: 2002, part: '恐龙战队3', duration: 602 }],
        ugc_season: {
          id: 3382726,
          title: '爆笑回顾',
          sections: [
            section(100, '游戏王', 1000, 4),
            section(200, '恐龙战队', 2000, 5),
            section(300, '虹猫蓝兔系列', 3000, 3)
          ]
        }
      }
    };

    const site = createSite({ loc: fakeLocation('', '/video/BV200000002/') });
    const model = site.fromState(state);

    expect(model).not.toBeNull();
    expect(model?.title).toBe('恐龙战队');
    expect(model?.key).toBe('season:3382726:200');
    expect(model?.episodes.length).toBe(5);
    expect(model?.episodes.map((ep) => ep.duration)).toEqual([600, 601, 602, 603, 604]);
    expect(model?.currentIndex).toBe(2);
  });

  it('时长缺失过半就判为不可靠，交给 DOM 兜底', () => {
    const site = createSite();
    expect(site.fromState(seasonState([255, 0, 0, 0, 0, 170], 0))).toBeNull();
  });

  it('只有一集不算合集', () => {
    const site = createSite();
    expect(site.fromState(seasonState([255], 0))).toBeNull();
  });

  it('没有 videoData 直接返回 null', () => {
    const site = createSite();
    expect(site.fromState({})).toBeNull();
    expect(site.fromState(null)).toBeNull();
  });
});

/* ---------------- readState ---------------- */

describe('readState', () => {
  it('状态脚本被页面删掉后，仍能从 window.__INITIAL_STATE__ 读到', () => {
    // 真实案例：B 站启动后会把巨大的内联状态脚本从 DOM 里删掉，但全局对象还在。
    const state = pagesState([107, 429, 279, 130], 0);
    const site = createSite({
      doc: fakeDocument({ getElementsByTagName: () => [] }),
      win: { innerHeight: 900, __INITIAL_STATE__: state } as unknown as Window,
      loc: fakeLocation('?p=1')
    });

    const raw = site.readState();
    expect(raw).not.toBeNull();
    const model = site.fromState(raw);
    expect(model?.key).toBe('pages:BV1test00001');
    expect(model?.episodes.length).toBe(4);
  });

  it('没有全局对象时，退回扫 <script> 文本', () => {
    const state = seasonState([255, 210, 195], 1);
    const dom = createDom(
      `<html><body><script>window.__INITIAL_STATE__=${JSON.stringify(state)};</script></body></html>`
    );
    const site = createSite({
      doc: dom.window.document,
      win: dom.window as unknown as Window,
      loc: fakeLocation()
    });

    expect(site.readState()).not.toBeNull();
  });

  it('全局状态属于旧视频时忽略它，继续从脚本里找当前视频的状态', () => {
    const fresh = pagesState([107, 429, 279, 130], 0);
    fresh.bvid = 'BV1fresh0002';
    (fresh.videoData as Record<string, unknown>).bvid = 'BV1fresh0002';

    const dom = createDom(
      `<html><body><script>window.__INITIAL_STATE__=${JSON.stringify(fresh)};</script></body></html>`
    );
    const site = createSite({
      doc: dom.window.document,
      win: { innerHeight: 900, __INITIAL_STATE__: pagesState([107, 429], 0) } as unknown as Window,
      loc: fakeLocation('', '/video/BV1fresh0002/')
    });

    const raw = site.readState();
    expect(raw).not.toBeNull();
    expect(site.fromState(raw)?.key).toBe('pages:BV1fresh0002');
  });

  it('只有旧视频的全局状态时返回 null（交给 DOM 兜底）', () => {
    const site = createSite({
      doc: fakeDocument({ getElementsByTagName: () => [] }),
      win: { innerHeight: 900, __INITIAL_STATE__: pagesState([107, 429], 0) } as unknown as Window,
      loc: fakeLocation('', '/video/BV1new000002/')
    });

    expect(site.readState()).toBeNull();
  });
});

/* ---------------- fromDom / resolve ---------------- */

describe('fromDom', () => {
  const pageOptions = {
    mode: 'season' as const,
    currentIndex: 2,
    withState: false,
    durations: [255, 210, 195, 240].map((duration) => ({ duration }))
  };

  it('没有页面状态时，从选集列表读取', () => {
    const html = buildPage(pageOptions);
    const dom = createDom(html);
    const site = createSite({
      doc: dom.window.document,
      win: dom.window as unknown as Window,
      loc: dom.window.location
    });

    const model = site.fromDom();
    expect(model?.source).toBe('dom');
    expect(model?.title).toBe('视频选集');
    expect(model?.episodes.length).toBe(4);
    expect(model?.currentIndex).toBe(2);
    expect(model?.episodes.map((ep) => ep.duration)).toEqual([255, 210, 195, 240]);
  });

  it('状态可用时优先用状态（信息更全）', () => {
    const html = buildPage({ ...pageOptions, withState: true });
    const dom = createDom(html);
    const site = createSite({
      doc: dom.window.document,
      win: dom.window as unknown as Window,
      loc: dom.window.location
    });

    expect(createCollect(site).resolve()?.source).toBe('state');
  });

  it('当前视频挂在合集里且带分 P 时，DOM 兜底读它自己的分 P，而不是外层合集', () => {
    // 真实结构：合集面板里当前视频那一项（data-key = 当前 bvid）下挂着它自己的分 P 列表，
    // 当前所在的那一讲带 active 类。
    const sub = (title: string, duration: string, active: boolean): string => `
      <div class="simple-base-item page-item${active ? ' active' : ''} sub">
        <div class="title"><div class="title-txt">${title}</div></div>
        <div class="stats"><span class="stat-item duration">${duration}</span></div>
      </div>`;
    const item = (key: string, title: string, inner: string): string => `
      <div class="pod-item video-pod__item simple" data-key="${key}">
        <div class="simple-base-item head"><div class="title-txt">${title}</div></div>
        ${inner}
      </div>`;

    const html = `<html><body>
      <div class="video-pod"><div class="video-pod__list section">
        ${item('BV1other0001', '别的课程', '<span class="stat-item duration">10:00</span>')}
        ${item(
          'BV1Zn4y1X7AZ',
          'Docker教程',
          `<div class="multi-p"><div class="page-list simple">
            ${sub('01.课程简介-Docker', '01:47', false)}
            ${sub('02. 基础 - Docker架构与容器化', '07:09', true)}
            ${sub('03. 基础 - 购买云服务器', '04:39', false)}
          </div></div>`
        )}
      </div></div>
    </body></html>`;

    const dom = createDom(html, 'https://www.bilibili.com/video/BV1Zn4y1X7AZ/');
    const site = createSite({
      doc: dom.window.document,
      win: dom.window as unknown as Window,
      loc: dom.window.location
    });

    const model = site.fromDom();
    expect(model?.source).toBe('dom');
    // 标题取当前这一栏的名字（视频标题），不是合集头部的名字
    expect(model?.title).toBe('Docker教程');
    expect(model?.key).toBe('dom:pages:BV1Zn4y1X7AZ');
    expect(model?.episodes.length).toBe(3);
    expect(model?.episodes.map((ep) => ep.duration)).toEqual([107, 429, 279]);
    expect(model?.currentIndex).toBe(1);
    expect(model?.episodes[1]?.title).toContain('Docker架构');
  });

  it('多分区合集：从当前分区标签读标题，并按 active 项定位当前集', () => {
    const item = (title: string, duration: string, active: boolean): string => `
      <div class="pod-item video-pod__item simple">
        <div class="single-p"><div class="simple-base-item${active ? ' active' : ''} normal">
          <div class="title"><div class="title-txt">${title}</div></div>
          <div class="stats"><div class="stat-item duration">${duration}</div></div>
        </div></div>
      </div>`;

    const html = `<html><body>
      <div class="video-pod">
        <div class="video-pod__header"><div class="header-top"><div class="left">
          <a class="title">爆笑回顾</a><div class="amt">（160/160）</div>
        </div></div></div>
        <div class="pod-slide video-pod__slide">
          <div class="slide-item" data-slide-value="100" title="游戏王">游戏王</div>
          <div class="slide-item active" data-slide-value="200" title="恐龙战队">恐龙战队</div>
        </div>
        <div class="video-pod__body"><div class="video-pod__list section">
          ${item('恐龙战队1', '10:00', false)}
          ${item('恐龙战队2', '11:41', true)}
          ${item('恐龙战队3', '10:02', false)}
        </div></div>
      </div>
    </body></html>`;

    const dom = createDom(html, 'https://www.bilibili.com/video/BV200000002/');
    const site = createSite({
      doc: dom.window.document,
      win: dom.window as unknown as Window,
      loc: dom.window.location
    });

    const model = site.fromDom();
    expect(model?.source).toBe('dom');
    expect(model?.title).toBe('恐龙战队');
    expect(model?.key).toBe('dom:season:200');
    expect(model?.episodes.length).toBe(3);
    expect(model?.episodes.map((ep) => ep.duration)).toEqual([600, 701, 602]);
    // 头部的（160/160）是合集总集数，不能当成当前集；当前集看列表里的 active
    expect(model?.currentIndex).toBe(1);
  });
});

/* ---------------- panelRect ---------------- */

describe('panelRect', () => {
  it('跳过隐藏的重复节点，取可见的主面板', () => {
    const hidden = fakeEl(rectOf(0, 0, 0, 0));
    const panel = fakeEl(rectOf(1000, 100, 400, 500));

    const site = createSite({
      doc: fakeDocument({
        getElementsByTagName: () => [],
        querySelector: () => hidden,
        querySelectorAll: (selector: string) => (selector === '.video-pod' ? [hidden, panel] : [])
      }),
      win: fakeWindow()
    });

    expect(site.panelRect()).toEqual({ left: 1000, top: 100, right: 1400, bottom: 600 });
  });

  it('多个可见候选时取面积最大的（嵌套容器里那个才是真面板）', () => {
    const inner = fakeEl(rectOf(1010, 180, 380, 300));
    const outer = fakeEl(rectOf(1000, 100, 400, 500));

    const site = createSite({
      doc: fakeDocument({
        getElementsByTagName: () => [],
        querySelector: () => inner,
        querySelectorAll: () => [inner, outer]
      }),
      win: fakeWindow()
    });

    expect(site.panelRect()).toEqual({ left: 1000, top: 100, right: 1400, bottom: 600 });
  });

  it('全部不可见 / 面板在视口外时返回 null', () => {
    const offscreen = fakeEl(rectOf(0, 2000, 400, 500));
    const tiny = fakeEl(rectOf(1000, 100, 20, 20));

    const site = createSite({
      doc: fakeDocument({
        getElementsByTagName: () => [],
        querySelector: () => null,
        querySelectorAll: () => [tiny, offscreen]
      }),
      win: fakeWindow()
    });

    expect(site.panelRect()).toBeNull();
  });
});
