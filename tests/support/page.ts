/**
 * 测试脚手架：生成一个「迷你 B 站视频页」。
 *
 * 不提交真实页面 HTML（体积大、而且是人家的页面），
 * 而是按已知结构造一份等价的最小 DOM + 内联状态，
 * 结构对应关系见 docs/ARCHITECTURE.md「页面结构依赖」一节。
 */

import { JSDOM } from 'jsdom';

export const BVID = 'BV1test00001';
export const SEASON_ID = 900001;

export interface EpisodeSpec {
  duration: number;
  title?: string;
}

export interface PageOptions {
  /** season = 合集（ugc_season），pages = 多 P */
  mode?: 'season' | 'pages';
  durations: EpisodeSpec[];
  currentIndex?: number;
  /** false 用来测 DOM 兜底 */
  withState?: boolean;
  url?: string;
}

export interface VideoProps {
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  ended?: boolean;
  playbackRate?: number;
}

interface BuiltEpisode {
  cid: number;
  duration: number;
  title: string;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 造一份 __INITIAL_STATE__，字段与真实页面一致（只保留本项目用到的） */
function buildState(mode: 'season' | 'pages', episodes: BuiltEpisode[], currentIndex: number): unknown {
  const current = episodes[currentIndex] as BuiltEpisode;

  const videoData: Record<string, unknown> = {
    bvid: BVID,
    cid: current.cid,
    videos: episodes.length,
    title: '测试用合集'
  };

  if (mode === 'season') {
    videoData.ugc_season = {
      id: SEASON_ID,
      title: '测试用合集',
      sections: [{
        episodes: episodes.map((ep) => ({
          cid: ep.cid,
          title: ep.title,
          arc: { duration: ep.duration, title: ep.title }
        }))
      }]
    };
  } else {
    videoData.pages = episodes.map((ep) => ({
      cid: ep.cid,
      part: ep.title,
      duration: ep.duration
    }));
  }

  return { cid: current.cid, p: currentIndex + 1, videoData };
}

function buildList(episodes: BuiltEpisode[], currentIndex: number): string {
  const items = episodes.map((ep) => `
        <div class="video-pod__item">
          <div class="simple-base-item">
            <div class="name">${ep.title}</div>
            <div class="stat-item duration">${formatDuration(ep.duration)}</div>
          </div>
        </div>`).join('');

  return `
    <div class="video-pod">
      <div class="video-pod__header">
        <div class="header-top">
          <div class="left">
            <span class="title">视频选集</span>
            <span class="amt">（${currentIndex + 1}/${episodes.length}）</span>
          </div>
        </div>
      </div>
      <div class="video-pod__body">
        <div class="video-pod__list section">${items}
        </div>
      </div>
    </div>`;
}

export function buildPage(options: PageOptions): string {
  const mode = options.mode ?? 'season';
  const currentIndex = options.currentIndex ?? 0;
  const withState = options.withState !== false;

  const episodes: BuiltEpisode[] = options.durations.map((item, i) => ({
    cid: 100000 + i,
    duration: item.duration,
    title: item.title ?? `第 ${i + 1} 集`
  }));

  const state = buildState(mode, episodes, currentIndex);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>测试页</title></head>
<body>
  <div id="bilibili-player"></div>
  ${buildList(episodes, currentIndex)}
  ${withState ? `<script>window.__INITIAL_STATE__ = ${JSON.stringify(state)};(function(){})();</script>` : ''}
</body>
</html>`;
}

/** 建 jsdom（runScripts: outside-only，脚本由测试自己注入） */
export function createDom(html: string, url?: string): JSDOM {
  return new JSDOM(html, {
    url: url ?? `https://www.bilibili.com/video/${BVID}/`,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
}

/** jsdom 里 <video> 的 duration 默认是 NaN，必须自己定义 */
export function attachVideo(document: Document, props: VideoProps = {}): HTMLVideoElement {
  const values = {
    duration: 200,
    currentTime: 0,
    paused: false,
    ended: false,
    playbackRate: 1,
    ...props
  };

  const video = document.createElement('video');
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(video, key, { value, writable: true, configurable: true });
  }

  const player = document.querySelector('#bilibili-player') || document.body;
  player.appendChild(video);
  return video;
}

export { formatDuration };
