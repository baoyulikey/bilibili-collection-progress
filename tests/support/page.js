/**
 * 测试脚手架：生成一个「迷你 B 站视频页」。
 *
 * 不提交真实页面 HTML（体积大、而且是人家的页面），
 * 而是按已知结构造一份等价的最小 DOM + 内联状态，
 * 结构对应关系见 docs/ARCHITECTURE.md「页面结构依赖」一节。
 */
'use strict';

const { JSDOM } = require('jsdom');

const BVID = 'BV1test00001';
const SEASON_ID = 900001;

function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 造一份 __INITIAL_STATE__，字段与真实页面一致（只保留本项目用到的） */
function buildState(options) {
  const { mode, episodes, currentIndex } = options;
  const current = episodes[currentIndex];

  const videoData = {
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

  return {
    cid: current.cid,
    p: currentIndex + 1,
    videoData
  };
}

function buildList(episodes, currentIndex) {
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

/**
 * @param {object} options
 * @param {'season'|'pages'} options.mode
 * @param {Array<{duration:number,title:string}>} options.durations 每集时长（秒）与标题
 * @param {number} [options.currentIndex=0]
 * @param {boolean} [options.withState=true] 是否写入内联状态（false 用来测 DOM 兜底）
 */
function buildPage(options) {
  const mode = options.mode || 'season';
  const currentIndex = options.currentIndex || 0;
  const withState = options.withState !== false;

  const episodes = options.durations.map((item, i) => ({
    cid: 100000 + i,
    duration: item.duration,
    title: item.title || `第 ${i + 1} 集`
  }));

  const state = buildState({ mode, episodes, currentIndex });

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

/** 建 jsdom，并挂一个可控的 <video>（jsdom 里 duration 默认是 NaN，必须自己定义） */
function createDom(html, url) {
  const dom = new JSDOM(html, {
    url: url || `https://www.bilibili.com/video/${BVID}/`,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });

  return dom;
}

function attachVideo(document, props = {}) {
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

module.exports = {
  BVID,
  SEASON_ID,
  buildPage,
  createDom,
  attachVideo,
  formatDuration
};
