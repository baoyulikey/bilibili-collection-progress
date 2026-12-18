import { describe, expect, it } from 'vitest';

import { createProgress, emptyStats } from '../../src/core/progress';
import { createSite } from '../../src/core/site';
import type { ProgressModel } from '../../src/types';
import { attachVideo, buildPage, createDom, type VideoProps } from '../support/page';

const DURATIONS = [255, 210, 195, 240, 180, 170];

/** 建一个带 <video> 的页面，返回注入好环境的进度计算器 */
function setup(videoProps: VideoProps = {}) {
  const html = buildPage({
    mode: 'season',
    currentIndex: 0,
    durations: DURATIONS.map((duration) => ({ duration }))
  });
  const dom = createDom(html);
  attachVideo(dom.window.document, videoProps);

  const site = createSite({
    doc: dom.window.document,
    win: dom.window as unknown as Window,
    loc: dom.window.location
  });

  return { dom, progress: createProgress(site) };
}

function model(index: number, reversed = false): ProgressModel {
  return {
    episodes: DURATIONS.map((duration) => ({ cid: 0, duration, title: '' })),
    currentIndex: index,
    title: '测试合集',
    key: 'test',
    source: 'state',
    reversed
  };
}

describe('compute', () => {
  it('首集看了一半，进度 = 本集已看 / 总时长', () => {
    const { progress } = setup({ duration: 200, currentTime: 150, playbackRate: 1.5 });
    const stats = progress.compute(model(0));

    expect(stats.total).toBe(1250);
    // 列表时长 255 与媒体时长 200 差得多，按比例换算：255 * (150/200)
    expect(stats.watchedInCurrent).toBe(191.25);
    expect(stats.watched).toBe(191.25);
    expect(Number(stats.percent.toFixed(2))).toBe(15.3);
    expect(stats.remain).toBe(1058.75);
    expect(stats.rate).toBe(1.5);
    expect(stats.index).toBe(0);
    expect(stats.count).toBe(6);
  });

  it('直接跳到第 3 集，前面的集按完整时长计入', () => {
    const { progress } = setup({ duration: 200, currentTime: 100 });
    const stats = progress.compute(model(2));

    expect(stats.watched).toBe(255 + 210 + 97.5); // 195 * (100/200)
    expect(Number(stats.percent.toFixed(1))).toBe(45);
  });

  it('没有 <video> 时退化成「前面集数之和」', () => {
    const { progress, dom } = setup({});
    dom.window.document.querySelectorAll('video').forEach((video: HTMLVideoElement) => video.remove());

    const stats = progress.compute(model(2));
    expect(stats.watchedInCurrent).toBe(0);
    expect(stats.watched).toBe(465);
    expect(stats.rate).toBe(1);
  });

  it('媒体时长与列表时长接近时不做换算', () => {
    const { progress } = setup({ duration: 195.5, currentTime: 100 });
    const stats = progress.compute(model(2));

    // 差值在容差内，直接用 currentTime
    expect(stats.watchedInCurrent).toBe(100);
  });

  it('当前集进度不会超过本集时长，也不会为负', () => {
    const { progress } = setup({ duration: 200, currentTime: 9999 });
    const stats = progress.compute(model(0));
    expect(stats.watchedInCurrent).toBe(255);
    expect(stats.watched).toBe(255);
    expect(stats.remain).toBe(1250 - 255);
  });

  it('最后一集播完，进度 100% 且剩余 0', () => {
    const { progress } = setup({ duration: 170, currentTime: 170 });
    const stats = progress.compute(model(5));
    expect(stats.percent).toBe(100);
    expect(stats.remain).toBe(0);
  });

  it('模型为空时返回全零快照，不抛错', () => {
    const { progress } = setup({});
    const stats = progress.compute(null);

    expect(stats.total).toBe(0);
    expect(stats.percent).toBe(0);
    expect(stats.count).toBe(0);
    expect(stats.rate).toBe(1);
    expect(emptyStats().count).toBe(0);
  });
});

describe('倒序合集', () => {
  it('数组最后一个才是第 1 集，进度从 0 开始', () => {
    const { progress } = setup({ duration: 170, currentTime: 85, playbackRate: 1 });
    // 数组是倒着排的（最新在最前），当前播的是数组第 6 个 = 时间上的第 1 集
    const stats = progress.compute(model(5, true));

    expect(stats.reversed).toBe(true);
    expect(stats.index).toBe(0);
    expect(stats.watchedInCurrent).toBe(85);
    expect(stats.watched).toBe(85);
    expect(Number(stats.percent.toFixed(1))).toBe(6.8);
    expect(stats.remain).toBe(1250 - 85);
  });

  it('中间的集，前面那些集按时间顺序累加', () => {
    const { progress } = setup({ duration: 195, currentTime: 65 });
    const stats = progress.compute(model(2, true));

    // 数组下标 2（195s）在倒序里是第 4 集，前面是 170 + 180 + 240 = 590
    expect(stats.index).toBe(3);
    expect(stats.watched).toBe(590 + 65);
    expect(stats.currentDuration).toBe(195);
  });

  it('倒序的最后一集（数组第一个）看完是 100%', () => {
    const { progress } = setup({ duration: 255, currentTime: 255 });
    const stats = progress.compute(model(0, true));

    expect(stats.index).toBe(5);
    expect(stats.percent).toBe(100);
    expect(stats.remain).toBe(0);
  });
});
