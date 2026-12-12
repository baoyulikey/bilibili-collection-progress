/**
 * 生成一张「假 B 站页 + 内联产物」的本地 HTML，用来截图对拍。
 * 只给开发时自查用，不参与发布。
 *
 * 用法：
 *   node scripts/preview-page.mjs [输出.html] [倍速] [open]
 *
 * 页面结构照着真站摆：顶栏 / 左侧播放器 / 右侧选集面板 / 底部推荐位。
 * 卡片落点算法依赖这个布局（要避开播放器和选集面板），
 * 随便糊一个页面会看不出避让到底有没有生效。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const outPath = process.argv[2] || path.join(ROOT, '.build', 'preview.html');
const rate = Number(process.argv[3] || 1.5);
/** 传 open 就自动展开一次（截图用，否则卡片默认收起） */
const shouldOpen = process.argv[4] === 'open';

const EPISODES = [
  { duration: 420, title: '需求拆解' },
  { duration: 560, title: '清单与权限模型' },
  { duration: 495, title: '内容脚本与页面状态' },
  { duration: 610, title: '状态解析的坑' },
  { duration: 385, title: '进度口径怎么定' },
  { duration: 720, title: 'Shadow DOM 与样式隔离' },
  { duration: 505, title: '事件穿透与落点避让' },
  { duration: 432, title: '拖动与位置记忆' }
];

const CURRENT_INDEX = 2;
const CURRENT_TIME = 150;
const PLAYER_DURATION = 200;

const episodes = EPISODES.map((ep, i) => ({
  cid: 100000 + i,
  title: ep.title,
  arc: { duration: ep.duration, title: ep.title }
}));

const state = {
  cid: episodes[CURRENT_INDEX].cid,
  p: CURRENT_INDEX + 1,
  videoData: {
    bvid: 'BV1test00001',
    cid: episodes[CURRENT_INDEX].cid,
    ugc_season: { id: 900001, title: '测试用合集', sections: [{ episodes }] }
  }
};

const mmss = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

const items = EPISODES.map((ep, i) => `
        <div class="video-pod__item${i === CURRENT_INDEX ? ' active' : ''}">
          <span class="num">${i + 1}</span>
          <span class="name">${ep.title}</span>
          <span class="stat-item duration">${mmss(ep.duration)}</span>
        </div>`).join('');

const recommend = [1, 2, 3, 4].map((n) => `
      <div class="rec"><div class="rec-cover"></div><div class="rec-title">推荐视频 ${n}</div></div>`).join('');

const bundle = fs.readFileSync(path.join(ROOT, 'extension/content.js'), 'utf8');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>卡片预览</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #f1f2f3; color: #18191c;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
  .topbar { height: 56px; background: #fff; display: flex; align-items: center;
    gap: 16px; padding: 0 24px; border-bottom: 1px solid #e3e5e7; }
  .logo { width: 100px; height: 28px; border-radius: 6px; background: #00aeec; }
  .search { width: 400px; height: 32px; border-radius: 8px; background: #f1f2f3; }

  .page { display: flex; gap: 20px; padding: 20px 24px; align-items: flex-start; }
  .player { width: 900px; height: 506px; background: #101114; border-radius: 6px;
    display: flex; align-items: center; justify-content: center; color: #6b7079; font-size: 13px; }

  .video-pod { width: 400px; background: #fff; border: 1px solid #e3e5e7; border-radius: 6px; overflow: hidden; }
  .video-pod__header { padding: 12px 16px; border-bottom: 1px solid #e3e5e7; font-size: 13px; }
  .video-pod__header .amt { color: #9499a0; margin-left: 4px; }
  .video-pod__item { display: flex; align-items: center; gap: 8px; padding: 9px 16px;
    font-size: 12px; color: #61666d; border-bottom: 1px solid #f4f5f7; }
  .video-pod__item .num { width: 16px; color: #c9ced6; }
  .video-pod__item .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .video-pod__item .duration { color: #9499a0; }
  .video-pod__item.active { background: #e8f7fe; color: #00aeec; }
  .video-pod__item.active .num, .video-pod__item.active .duration { color: #00aeec; }

  .recs { display: flex; gap: 20px; padding: 0 24px 24px; }
  .rec { width: 258px; }
  .rec-cover { height: 145px; border-radius: 6px; background: #dcdfe3; }
  .rec-title { margin-top: 8px; font-size: 13px; color: #18191c; }
</style>
</head>
<body>
  <div class="topbar"><div class="logo"></div><div class="search"></div></div>

  <div class="page">
    <div id="bilibili-player" class="player">视频画面（占位 900 × 506）</div>

    <div class="video-pod">
      <div class="video-pod__header">
        <span class="title">视频选集</span><span class="amt">（${CURRENT_INDEX + 1}/${EPISODES.length}）</span>
      </div>
      <div class="video-pod__body"><div class="video-pod__list section">${items}
      </div></div>
    </div>
  </div>

  <div class="recs">${recommend}
  </div>

<script>window.__INITIAL_STATE__ = ${JSON.stringify(state)};</script>
<script>
  // 假播放器：这里塞一个 <video> 只是为了给脚本读时长 / 进度 / 倍速
  const video = document.createElement('video');
  Object.defineProperty(video, 'duration', { value: ${PLAYER_DURATION} });
  Object.defineProperty(video, 'currentTime', { value: ${CURRENT_TIME} });
  Object.defineProperty(video, 'playbackRate', { value: ${rate} });
  Object.defineProperty(video, 'paused', { value: false });
  Object.defineProperty(video, 'ended', { value: false });
  video.style.display = 'none';
  document.getElementById('bilibili-player').appendChild(video);
</script>
<script>${bundle}</script>
${shouldOpen ? `<script>
  // 截图用：等第一帧渲染完，点一下标题栏上的「+」把内容区展开
  setTimeout(() => {
    const sr = document.getElementById('bcp-host').shadowRoot;
    const fold = sr.getElementById('fold');
    if (fold) fold.click();
  }, 800);
</script>` : ''}
</body>
</html>`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');
console.log(`已生成 ${path.relative(ROOT, outPath)}（倍速 ${rate}${shouldOpen ? '，展开' : '，收起'}）`);
