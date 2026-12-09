/**
 * 站点适配层 —— 全项目唯一「认识 B 站」的地方。
 *
 * 为什么单独一层：
 *   1. B 站改版（换类名、换状态字段）时只改这个文件，UI 层与计算层一行都不用动；
 *   2. 这里所有读取都被 try/catch 包住，结构对不上就返回 null —— 表现是「卡片不显示」，
 *      绝不抛错、绝不修改页面上的任何节点；
 *   3. 输出的是与站点无关的通用结构，上层不需要知道 B 站长什么样。
 *
 * 对外只输出三种通用数据：
 *   model = { episodes: [{ cid, duration, title }], currentIndex, key, source }
 *   rect  = { left, top, right, bottom }
 *   media = { currentTime, duration, rate }
 *
 * 想适配新版 B 站 / 换个同结构的站点：只改下面「页面结构知识」这一段。
 */
(function (BCP) {
  'use strict';

  var num = BCP.util.num;
  var clamp = BCP.util.clamp;
  var parseDuration = BCP.duration.parseDuration;

  /* ================================================================== *
   * 页面结构知识（唯一需要跟着 B 站改的地方）
   * ================================================================== */

  /** 页面内联状态：<script>window.__INITIAL_STATE__ = {...}</script> */
  var STATE_KEY = '__INITIAL_STATE__';

  /** 状态里的字段路径 */
  var FIELD = {
    root: 'videoData',
    season: 'ugc_season',
    sections: 'sections',
    episodes: 'episodes',
    arc: 'arc',
    pages: 'pages'
  };

  /** 选集标题里的「（3/25）」计数节点 */
  var AMOUNT_SELECTOR = '.amt';

  /**
   * 选集列表的已知结构，按优先级尝试。
   * items = 每一集，header = 含「当前/总数」的头部。
   */
  var DOM_GROUPS = [
    { items: '.video-pod__list .video-pod__item', header: '.video-pod__header' },
    { items: '.video-pod__list > li', header: '.video-pod__header' },
    { items: '.video-section-list .video-section-list-item', header: '.video-section-list' },
    { items: '.list-box .video-item', header: '.list-box' },
    { items: '.cur-list .video-item', header: '.cur-list' }
  ];

  /** 选集面板容器（给卡片避让用），顺序 = 优先级 */
  var PANEL_SELECTORS = ['.video-pod', '.video-section-list', '.list-box', '.cur-list'];

  /** 主播放器容器：页面里可能还有预览、弹窗、广告等其它 <video> */
  var PLAYER_SELECTOR = '#bilibili-player';

  /** 夜间模式的类名（站点可能加在 body 或 html 上） */
  var DARK_CLASSES = ['dark'];

  /** 判定阈值 */
  var LIMITS = {
    minEpisodes: 2,        // 少于两集不算合集
    maxEpisodes: 500,      // 解析异常时防止拿到上万条
    durationCoverage: 0.5, // 时长缺失超过一半就认为数据不可靠
    maxTitleLength: 80,
    minPanelWidth: 80,     // 小于这个尺寸的容器不算「展开着的面板」
    minPanelHeight: 40,
    minPlayerWidth: 240,   // 小于这个尺寸的不算主播放器（预览窗、广告位）
    minPlayerHeight: 120,
    darkLuminance: 0.45    // 背景亮度低于这个值当夜间模式
  };

  /* ================================================================== *
   * A. 数据源一：页面内联状态
   * ================================================================== */

  /**
   * 从 text 的 from 位置开始，找到第一个完整的 JSON 对象字面量。
   * 用花括号配对扫描（跳过字符串里的括号和转义），这样即使后面还跟着别的代码也能截准。
   */
  function extractFirstObject(text, from) {
    var start = text.indexOf('{', from);
    if (start < 0) return null;

    var depth = 0;
    var inString = false;
    var escaped = false;
    var quote = '';

    for (var i = start; i < text.length; i++) {
      var ch = text.charAt(i);

      if (inString) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === quote) inString = false;
        continue;
      }

      if (ch === '"' || ch === "'") { inString = true; quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
    return null;
  }

  /**
   * 解析一段包含 __INITIAL_STATE__ 的脚本文本。
   * B 站偶尔会写入裸 undefined（不是合法 JSON），这里先原样解析，失败再把 `:undefined` 修成 null。
   */
  function parseStateText(text) {
    if (!text) return null;

    var at = text.indexOf(STATE_KEY);
    if (at < 0) return null;

    var eq = text.indexOf('=', at);
    if (eq < 0) return null;

    var raw = extractFirstObject(text, eq);
    if (!raw) return null;

    try { return JSON.parse(raw); } catch (e) { /* 继续兜底 */ }
    try { return JSON.parse(raw.replace(/([:,\[])\s*undefined/g, '$1null')); } catch (e) { /* 放弃 */ }
    return null;
  }

  /** 扫一遍页面脚本，找第一个能解析且带视频数据的状态对象 */
  function readState() {
    try {
      var scripts = document.getElementsByTagName('script');
      for (var i = 0; i < scripts.length; i++) {
        var text = scripts[i].textContent;
        if (!text || text.indexOf(STATE_KEY) < 0) continue;

        var state = parseStateText(text);
        if (state && state[FIELD.root]) return state;
      }
    } catch (e) { /* 页面结构异常：当作没有状态，交给 DOM 兜底 */ }
    return null;
  }

  /** 合集 / 多 P 的 episodes 摊平成统一数组 */
  function readSeason(state, video) {
    var season = video[FIELD.season];
    if (!season || !season[FIELD.sections] || !season[FIELD.sections].length) return null;

    var episodes = [];
    var sections = season[FIELD.sections];

    for (var s = 0; s < sections.length; s++) {
      var list = sections[s] && sections[s][FIELD.episodes];
      if (!list || !list.length) continue;

      for (var e = 0; e < list.length; e++) {
        var item = list[e] || {};
        var arc = item[FIELD.arc] || {};
        episodes.push({
          cid: num(item.cid),
          duration: num(arc.duration) || num(item.duration) || num(item.page && item.page.duration),
          title: String(item.title || arc.title || '').slice(0, LIMITS.maxTitleLength)
        });
      }
    }

    if (episodes.length < LIMITS.minEpisodes) return null;
    return { episodes: episodes, key: 'season:' + (season.id || video.bvid || location.pathname) };
  }

  /** 多 P 视频：pages 里每一项就是一集 */
  function readPages(video) {
    var pages = video[FIELD.pages];
    if (!pages || pages.length < LIMITS.minEpisodes) return null;

    var episodes = [];
    for (var p = 0; p < pages.length; p++) {
      var page = pages[p] || {};
      episodes.push({
        cid: num(page.cid),
        duration: num(page.duration),
        title: String(page.part || ('P' + (p + 1))).slice(0, LIMITS.maxTitleLength)
      });
    }
    return { episodes: episodes, key: 'pages:' + (video.bvid || location.pathname) };
  }

  /**
   * 把页面状态翻译成通用模型。
   * @returns {{episodes:Array, currentIndex:number, key:string, source:string}|null}
   */
  function fromState(state) {
    try {
      if (!state || !state[FIELD.root]) return null;

      var video = state[FIELD.root];
      var parsed = readSeason(state, video) || readPages(video);
      if (!parsed) return null;

      var episodes = parsed.episodes;
      if (episodes.length > LIMITS.maxEpisodes) return null;   // 结构变了，别硬算

      // 当前集：优先用 cid 精确匹配
      var currentCid = num(state.cid || video.cid);
      var index = -1;
      if (currentCid) {
        for (var i = 0; i < episodes.length; i++) {
          if (episodes[i].cid && episodes[i].cid === currentCid) { index = i; break; }
        }
      }

      // 多 P 用 ?p= 或 state.p 兜底
      if (index < 0 && parsed.key.indexOf('pages:') === 0) {
        var pNum = num(readQueryParam('p')) || num(state.p) || 1;
        index = clamp(pNum - 1, 0, episodes.length - 1);
      }
      if (index < 0 || index >= episodes.length) return null;

      // 时长缺得太多说明这份数据不可靠（常见于预览 / 未登录），交给 DOM 兜底
      var withDuration = 0;
      for (var j = 0; j < episodes.length; j++) if (episodes[j].duration > 0) withDuration++;
      if (withDuration < episodes.length * LIMITS.durationCoverage) return null;

      return { episodes: episodes, currentIndex: index, key: parsed.key, source: 'state' };
    } catch (e) {
      return null;
    }
  }

  function readQueryParam(name) {
    try {
      return new URLSearchParams(location.search).get(name);
    } catch (e) {
      return null;
    }
  }

  /* ================================================================== *
   * B. 数据源二：选集列表 DOM（状态拿不到时兜底）
   * ================================================================== */

  /** 从选集条目里抠时长：先找时长标签，找不到就在整块文本里正则捞一个 */
  function readEpisodeDuration(el) {
    var durationEl = el.querySelector('[class*="duration"],[class*="time"],[class*="length"]');
    if (durationEl) {
      var parsed = parseDuration(durationEl.textContent);
      if (parsed) return parsed;
    }
    var matched = (el.textContent || '').match(/(\d{1,3}(?::\d{1,2}){1,2})/);
    return matched ? parseDuration(matched[1]) : 0;
  }

  /** 当前集序号：优先读标题里的「（3/25）」，其次找 active 类名，最后默认第 1 集 */
  function readCurrentIndex(els, headerSelector) {
    var header = document.querySelector(headerSelector);
    var amountEl = header && header.querySelector(AMOUNT_SELECTOR);
    var target = amountEl || header;
    var matched = target && (target.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
    if (matched) return num(matched[1]) - 1;

    for (var i = 0; i < els.length; i++) {
      var node = els[i];
      var className = typeof node.className === 'string' ? node.className : '';
      var innerActive = node.querySelector && node.querySelector('.active, [class*="--active"], [class*="item-active"]');
      if (/active|selected|current|playing/.test(className) || innerActive || node.getAttribute('aria-current')) {
        return i;
      }
    }
    return 0;
  }

  /** 依次尝试已知的选集结构，命中即返回 */
  function fromDom() {
    try {
      for (var g = 0; g < DOM_GROUPS.length; g++) {
        var group = DOM_GROUPS[g];
        var els = Array.prototype.slice.call(document.querySelectorAll(group.items))
          .filter(function (el) { return el.children.length > 0; });
        if (els.length < LIMITS.minEpisodes) continue;
        if (els.length > LIMITS.maxEpisodes) continue;

        var episodes = els.map(function (el) {
          var titleEl = el.querySelector('[class*="title"],[class*="part"],[class*="name"]');
          var title = (titleEl ? titleEl.textContent : el.textContent || '').replace(/\s+/g, ' ').trim();
          return { cid: 0, duration: readEpisodeDuration(el), title: title.slice(0, 60) };
        });

        var hasDuration = false;
        for (var k = 0; k < episodes.length; k++) {
          if (episodes[k].duration > 0) { hasDuration = true; break; }
        }
        if (!hasDuration) continue;

        var index = clamp(readCurrentIndex(els, group.header), 0, episodes.length - 1);

        return { episodes: episodes, currentIndex: index, key: 'dom:' + location.pathname, source: 'dom' };
      }
    } catch (e) { /* 结构变了：当作没有，卡片不显示即可 */ }
    return null;
  }

  /* ================================================================== *
   * C. 几何信息：选集面板矩形（避让用）与播放进度
   * ================================================================== */

  /** 候选矩形是否像「一个真的展开着的面板」：够大、且和视口有交集 */
  function looksVisible(rect) {
    if (!rect) return false;
    if (rect.width < LIMITS.minPanelWidth || rect.height < LIMITS.minPanelHeight) return false;
    return rect.bottom > 0 && rect.top < window.innerHeight;
  }

  /**
   * 选集面板在视口里的矩形。
   * 同一个选择器在页面上可能命中多个节点（隐藏的旧布局 / 移动端结构），
   * 所以遍历全部候选、跳过不可见的、取面积最大的那个。
   *
   * @returns {{left:number, top:number, right:number, bottom:number}|null}
   */
  function panelRect() {
    try {
      for (var i = 0; i < PANEL_SELECTORS.length; i++) {
        var list = document.querySelectorAll(PANEL_SELECTORS[i]);
        var best = null;
        var bestArea = 0;

        for (var j = 0; j < list.length; j++) {
          var rect = list[j].getBoundingClientRect();
          if (!looksVisible(rect)) continue;

          var area = rect.width * rect.height;
          if (area > bestArea) {
            bestArea = area;
            best = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
          }
        }

        if (best) return best;
      }
    } catch (e) { /* 拿不到就当没有面板，卡片不动 */ }
    return null;
  }

  /**
   * 主播放器在视口里的矩形（卡片避让用）。
   * 拿不到、或者小得不像主播放器（预览窗 / 广告位）时返回 null。
   *
   * @returns {{left:number, top:number, right:number, bottom:number}|null}
   */
  function playerRect() {
    try {
      var el = document.querySelector(PLAYER_SELECTOR);
      if (!el) return null;

      var rect = el.getBoundingClientRect();
      if (rect.width < LIMITS.minPlayerWidth || rect.height < LIMITS.minPlayerHeight) return null;
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) return null;

      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    } catch (e) {
      return null;
    }
  }

  /**
   * 当前播放位置快照。
   * 页面里可能有预览、弹窗、广告等其它 <video>，优先取主播放器里的那个。
   *
   * @returns {{currentTime:number, duration:number, rate:number}|null}
   */
  function readPlayback() {
    try {
      var scope = document.querySelector(PLAYER_SELECTOR) || document;
      var candidates = Array.prototype.slice.call(scope.querySelectorAll('video'))
        .filter(function (v) { return v && v.duration > 0; });

      if (!candidates.length && scope !== document) {
        candidates = Array.prototype.slice.call(document.querySelectorAll('video'))
          .filter(function (v) { return v && v.duration > 0; });
      }
      if (!candidates.length) return null;

      var video = null;
      for (var i = 0; i < candidates.length; i++) {
        if (!candidates[i].paused && !candidates[i].ended) { video = candidates[i]; break; }
      }
      if (!video) {
        // 都没在播（暂停）就取进度最靠后的那个
        video = candidates[0];
        for (var k = 1; k < candidates.length; k++) {
          if (candidates[k].currentTime > video.currentTime) video = candidates[k];
        }
      }

      return {
        currentTime: num(video.currentTime),
        duration: num(video.duration),
        rate: num(video.playbackRate) || 1
      };
    } catch (e) {
      return null;
    }
  }

  /* ================================================================== *
   * D. 夜间模式
   * ================================================================== */

  function luminanceOf(colorText) {
    var parts = (colorText || '').match(/[\d.]+/g);
    if (!parts || parts.length < 3) return null;
    // 人眼对绿色最敏感，用 Rec.709 权重
    var lum = (0.2126 * Number(parts[0]) + 0.7152 * Number(parts[1]) + 0.0722 * Number(parts[2])) / 255;
    return isFinite(lum) ? lum : null;
  }

  /** 先看站点自己的类名，再退化成「页面背景亮度」判断 */
  function detectDark() {
    try {
      var body = document.body;
      if (!body) return false;

      for (var i = 0; i < DARK_CLASSES.length; i++) {
        if (body.classList.contains(DARK_CLASSES[i])) return true;
        if (document.documentElement.classList.contains(DARK_CLASSES[i])) return true;
      }

      var lum = luminanceOf(getComputedStyle(body).backgroundColor);
      return lum === null ? false : lum < LIMITS.darkLuminance;
    } catch (e) {
      return false;
    }
  }

  BCP.site = {
    parseStateText: parseStateText,
    readState: readState,
    fromState: fromState,
    fromDom: fromDom,
    panelRect: panelRect,
    playerRect: playerRect,
    readPlayback: readPlayback,
    detectDark: detectDark
  };
})(__BCP__);
