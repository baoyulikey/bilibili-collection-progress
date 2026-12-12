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
    videoData: { bvid: 'BV1test00001', cid: current.cid, pages }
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
