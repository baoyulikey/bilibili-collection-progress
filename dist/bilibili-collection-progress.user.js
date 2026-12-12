// ==UserScript==
// @name         B站合集总进度
// @name:zh-CN   B站合集总进度
// @namespace    bilibili-collection-progress
// @version      1.9.2
// @description  在 B 站视频合集/分P 视频中显示整个合集的总观看进度、已看与剩余时长，按当前倍速估算还需多久。
// @author       baoyulikey
// @homepageURL  https://github.com/baoyulikey/bilibili-collection-progress
// @supportURL   https://github.com/baoyulikey/bilibili-collection-progress/issues
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*!
 * B站合集总进度 —— Chrome / Edge 扩展
 * 在 B 站视频合集/分P 视频中显示整个合集的总观看进度、已看与剩余时长，按当前倍速估算还需多久。
 * 版本 1.9.2
 *
 * 本文件由 scripts/build.js 从 src/ 自动生成，请勿直接编辑。
 * 源码结构与设计说明见 README.md / docs/ARCHITECTURE.md
 */
(function () {
  'use strict';

  /* 同一个页面只允许一个实例：扩展版与油猴版共用这段判断。
     用 DOM 属性做跨世界标记（扩展的隔离世界与页面共享同一棵 DOM）。 */
  if (window.__BCP_CS__) return;
  window.__BCP_CS__ = true;
  try {
    if (document.documentElement.getAttribute('data-bcp') === '1') return;
    document.documentElement.setAttribute('data-bcp', '1');
  } catch (e) { /* 极早期执行时 documentElement 可能还不可用，忽略 */ }

  var __BCP__ = {};

  /* ===== src/core/util.js —— 工具函数（clamp / 补零 / 安全转数字 / 存储读写） ===== */
  /**
   * 通用工具函数。
   *
   * 约定：所有模块都以 IIFE 形式挂到共享命名空间 __BCP__ 上，
   * 由 scripts/build.js 按固定顺序拼接成一个文件（扩展与油猴版共用同一份）。
   */
  (function (BCP) {
    'use strict';
  
    /** 把 value 约束在 [min, max] 区间内 */
    function clamp(value, min, max) {
      return Math.min(Math.max(value, min), max);
    }
  
    /** 个位数补零：7 -> "07" */
    function pad2(n) {
      return String(n).padStart(2, '0');
    }
  
    /** 安全转数字：非数字一律当 0，避免 NaN 污染后续计算 */
    function toNumber(value) {
      var n = Number(value);
      return isFinite(n) ? n : 0;
    }
  
    /** 读 localStorage：隐私模式 / 禁用存储时会抛错，这里吞掉 */
    function readStorage(key) {
      try {
        return window.localStorage.getItem(key);
      } catch (e) {
        return null;
      }
    }
  
    function writeStorage(key, value) {
      try {
        window.localStorage.setItem(key, value);
      } catch (e) {
        /* 写不进去不影响功能，静默失败 */
      }
    }
  
    BCP.util = {
      clamp: clamp,
      pad2: pad2,
      num: toNumber,
      readStorage: readStorage,
      writeStorage: writeStorage
    };
  })(__BCP__);

  /* ===== src/core/duration.js —— 时长与百分比的解析、格式化 ===== */
  /**
   * 时间与百分比的解析、格式化。
   */
  (function (BCP) {
    'use strict';
  
    var clamp = BCP.util.clamp;
    var num = BCP.util.num;
    var pad2 = BCP.util.pad2;
  
    /** 匹配 "12:34" 或 "1:02:03" */
    var DURATION_RE = /(\d{1,3}(?::\d{1,2}){1,2})/;
  
    /**
     * 从任意文本里抠出一个时长，返回秒数。
     * "04:15" -> 255、"1:02:03" -> 3723、解析不到 -> 0
     */
    function parseDuration(text) {
      if (!text) return 0;
      var matched = String(text).match(DURATION_RE);
      if (!matched) return 0;
  
      var parts = matched[1].split(':').map(Number);
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      return 0;
    }
  
    /** 秒数 -> "mm:ss"，超过一小时 -> "h:mm:ss" */
    function formatDuration(seconds) {
      var total = Math.max(0, Math.round(num(seconds)));
      var h = Math.floor(total / 3600);
      var m = Math.floor((total % 3600) / 60);
      var s = total % 60;
      return h > 0 ? h + ':' + pad2(m) + ':' + pad2(s) : pad2(m) + ':' + pad2(s);
    }
  
    /**
     * 百分比文案：小于 10% 时保留两位小数（0.03% 不会被显示成 0.0%），
     * 其余保留一位。
     */
    function formatPercent(percent) {
      var p = clamp(percent, 0, 100);
      return (p > 0 && p < 10 ? p.toFixed(2) : p.toFixed(1)) + '%';
    }
  
    BCP.duration = {
      parseDuration: parseDuration,
      formatDuration: formatDuration,
      formatPercent: formatPercent
    };
  })(__BCP__);

  /* ===== src/core/site.js —— 站点适配层：唯一认识 B 站的地方（改版只改它） ===== */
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

  /* ===== src/core/collect.js —— 采集编排：数据优先级 + 缓存 ===== */
  /**
   * 采集编排：决定「用哪份数据」，并把结果缓存住。
   *
   * 真正的页面结构知识全在 core/site.js（站点适配层），这里不含任何 B 站字段名或类名 ——
   * 换站点、B 站改版，都不用动这个文件。
   *
   * 数据优先级：
   *   1. 页面内联状态（信息最全，含每集精确时长）
   *   2. 选集列表 DOM（兜底）
   * 两条都拿不到就返回 null，上层表现为「卡片不显示」。
   */
  (function (BCP) {
    'use strict';
  
    var site = BCP.site;
  
    /**
     * undefined = 还没读过；null = 读不到 / 解析失败；object = 已解析。
     * 缓存是为了别每 800ms 就扫一遍页面里所有 <script>（B 站的状态对象能有好几 MB）。
     */
    var stateCache;
  
    /** 带缓存地取页面状态（同一页面只扫一次脚本） */
    function getPageState() {
      if (stateCache === undefined) stateCache = site.readState();
      return stateCache;
    }
  
    /** 换集 / 换页后要重新读 —— B 站是 SPA，状态会变 */
    function invalidate() {
      stateCache = undefined;
    }
  
    /**
     * 卡片要避开的东西，带权重（数字越大越不能压）。
     * 选集列表必须能点，播放器不能被挡住，所以列表的权重高于播放器。
     */
    var OBSTACLE_WEIGHT = { panel: 4, player: 1 };
  
    /**
     * @returns {Array<{left:number,top:number,right:number,bottom:number,weight:number}>}
     */
    function obstacles() {
      var list = [];
  
      var panel = site.panelRect();
      if (panel) {
        list.push({
          left: panel.left, top: panel.top, right: panel.right, bottom: panel.bottom,
          weight: OBSTACLE_WEIGHT.panel
        });
      }
  
      var player = site.playerRect();
      if (player) {
        list.push({
          left: player.left, top: player.top, right: player.right, bottom: player.bottom,
          weight: OBSTACLE_WEIGHT.player
        });
      }
  
      return list;
    }
  
    /** 状态优先，DOM 兜底。@returns 通用模型或 null */
    function resolve() {
      try {
        return site.fromState(getPageState()) || site.fromDom();
      } catch (e) {
        // 适配层已经各自 try/catch 过，这里是最后一道保险：
        // 任何意外都只让卡片消失，绝不冒泡到页面。
        return null;
      }
    }
  
    BCP.collect = {
      resolve: resolve,
      invalidate: invalidate,
      /** 卡片避让用的障碍物列表（选集面板 + 播放器），拿不到就是空数组 */
      obstacles: obstacles,
      /** 转发：选集面板矩形，拿不到返回 null */
      panelRect: site.panelRect
    };
  })(__BCP__);

  /* ===== src/core/progress.js —— 进度计算（累计时长口径） ===== */
  /**
   * 进度计算。
   *
   * 口径（这是本项目的核心约定，别改错）：
   *   进度 = (当前集之前所有集的完整时长 + 当前集已播放时长) / 合集总时长
   *
   * 它是「我站在整个合集的哪个位置」，不是「我实际完整看过多少」。
   * 所以直接点第 100 集，进度会一次跳到前面那些集的累计时长。
   *
   * 倒序合集：有些合集的列表是「最新的排在前面」，数据数组本身也是倒着排的。
   * 这种情况下 model.reversed = true，按数组反过来的时间顺序算 ——
   * 否则第 1 集会被当成最后一集，进度直接跳到 90% 以上。
   */
  (function (BCP) {
    'use strict';
  
    var num = BCP.util.num;
    var clamp = BCP.util.clamp;
    var site = BCP.site;
  
    /** 一集时长与媒体实际时长允许的误差（秒），超过就按比例换算 */
    var DURATION_TOLERANCE = 3;
  
    /** 没有模型时的空结果，保证调用方不用到处判空 */
    function emptyStats() {
      return {
        total: 0,
        watched: 0,
        remain: 0,
        percent: 0,
        currentDuration: 0,
        watchedInCurrent: 0,
        rate: 1,
        index: 0,
        count: 0,
        reversed: false
      };
    }
  
    /**
     * @param {{episodes: Array<{duration:number}>, currentIndex:number, reversed?:boolean}} model
     * @returns 进度快照（index 是「时间顺序」上的位置，不是数组下标）
     */
    function compute(model) {
      if (!model || !model.episodes || !model.episodes.length) return emptyStats();
  
      var episodes = model.episodes;
      var count = episodes.length;
      var reversed = !!model.reversed;
  
      // raw = 数组下标（DOM / 接口给的位置）；index = 时间顺序上的位置
      var raw = clamp(model.currentIndex, 0, count - 1);
      var index = reversed ? count - 1 - raw : raw;
  
      var total = 0;
      var before = 0;
      for (var i = 0; i < count; i++) {
        var duration = num(episodes[i].duration);
        total += duration;
        var position = reversed ? count - 1 - i : i;
        if (position < index) before += duration;
      }
  
      // 播放位置由站点适配层给一个通用快照，这里不碰 DOM，也不认识 B 站的播放器结构
      var media = site.readPlayback();
      var played = media ? media.currentTime : 0;
      var mediaDuration = media && media.duration ? media.duration : 0;
      var currentDuration = num(episodes[raw] && episodes[raw].duration) || mediaDuration || 0;
  
      var watchedInCurrent = played;
      if (currentDuration > 0) {
        // 选集列表的时长是整数秒，媒体时长更精确，差得多时按比例换算
        if (mediaDuration > 0 && Math.abs(mediaDuration - currentDuration) > DURATION_TOLERANCE) {
          watchedInCurrent = currentDuration * (played / mediaDuration);
        }
        watchedInCurrent = clamp(watchedInCurrent, 0, currentDuration);
      }
  
      var watched = Math.min(total, before + watchedInCurrent);
  
      return {
        total: total,
        watched: watched,
        remain: Math.max(0, total - watched),
        percent: total > 0 ? (watched / total) * 100 : 0,
        currentDuration: currentDuration,
        watchedInCurrent: watchedInCurrent,
        rate: media ? media.rate : 1,
        index: index,
        count: count,
        reversed: reversed
      };
    }
  
    BCP.progress = {
      compute: compute,
      emptyStats: emptyStats
    };
  })(__BCP__);

  /* ===== src/core/placement.js —— 浮层落点：避开选集面板 ===== */
  /**
   * 浮层落点计算（纯函数，不碰 DOM）。
   *
   * 两条硬规则：
   *   1. 不能压在「选集列表」上 —— 那是必须能点的入口，盖住就等于点不动；
   *   2. 不能压在「播放器」上 —— 挡住视频本身比什么都难受。
   *
   * 做法：先看当前位置是否已经「干净」（和所有障碍物都不相交），干净就原地不动；
   * 脏了才在若干候选落点里挑代价最小的一个。
   * 代价 = 重叠面积 × 权重，权重用来表达「宁可压到播放器一点，也别压住选集列表」这种取舍。
   *
   * 只做几何运算，方便单测；实际读写样式在 ui/card.js。
   */
  (function (BCP) {
    'use strict';
  
    var EDGE = 8;        // 与视口边缘、障碍物之间留的空隙（px）
    var EPSILON = 0.5;   // 浮点误差容忍，避免「贴边 0.0001px」被判成相交
  
    /** {left, top, width, height} -> {left, top, right, bottom} */
    function toEdges(left, top, width, height) {
      return { left: left, top: top, right: left + width, bottom: top + height };
    }
  
    function overlaps(a, b) {
      return a.left < b.right - EPSILON && a.right > b.left + EPSILON &&
        a.top < b.bottom - EPSILON && a.bottom > b.top + EPSILON;
    }
  
    function clampWithin(value, min, max) {
      return max < min ? min : Math.min(Math.max(value, min), max);
    }
  
    /** 两块矩形相交的面积（不相交为 0） */
    function intersectArea(a, b) {
      var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w <= 0 || h <= 0) return 0;
      return w * h;
    }
  
    /** 障碍物权重：选集列表比播放器更不能压（见文件头说明） */
    function weightOf(obstacle) {
      var w = Number(obstacle && obstacle.weight);
      return w > 0 ? w : 1;
    }
  
    function isValidObstacle(obstacle) {
      return !!obstacle && obstacle.right > obstacle.left && obstacle.bottom > obstacle.top;
    }
  
    /** 某个落点与所有障碍物的「重叠代价」，0 表示完全没压到 */
    function costOf(rect, obstacles) {
      var cost = 0;
      for (var i = 0; i < obstacles.length; i++) {
        var area = intersectArea(rect, obstacles[i]);
        if (area > 0) cost += area * weightOf(obstacles[i]);
      }
      return cost;
    }
  
    /**
     * 候选落点：四个角 + 每个障碍物的上下左右外侧。
     * 顺序即偏好顺序（代价相同时取靠前的），所以右下角永远排第一 ——
     * 那是用户最习惯、也最不碍事的位置。
     */
    function buildCandidates(box, obstacles, viewport) {
      var maxLeft = Math.max(EDGE, viewport.width - box.width - EDGE);
      var maxTop = Math.max(EDGE, viewport.height - box.height - EDGE);
  
      var list = [
        { left: maxLeft, top: maxTop },   // 右下（默认）
        { left: EDGE, top: maxTop },      // 左下
        { left: maxLeft, top: EDGE },     // 右上
        { left: EDGE, top: EDGE }         // 左上
      ];
  
      for (var i = 0; i < obstacles.length; i++) {
        var o = obstacles[i];
        list.push({ left: o.right + EDGE, top: clampWithin(o.top, EDGE, maxTop) });
        list.push({ left: o.left - box.width - EDGE, top: clampWithin(o.top, EDGE, maxTop) });
        list.push({ left: clampWithin(o.right - box.width, EDGE, maxLeft), top: o.top - box.height - EDGE });
        list.push({ left: clampWithin(o.right - box.width, EDGE, maxLeft), top: o.bottom + EDGE });
      }
  
      return list.map(function (item) {
        return {
          left: clampWithin(item.left, EDGE, maxLeft),
          top: clampWithin(item.top, EDGE, maxTop)
        };
      });
    }
  
    /**
     * 算出需要移动到哪。
     *
     * @param {{left:number, top:number, width:number, height:number}} box  卡片当前盒子
     * @param {Array<{left:number,top:number,right:number,bottom:number,weight?:number}>} obstacles 要避开的东西
     * @param {{width:number, height:number}} viewport                    视口尺寸
     * @returns {{left:number, top:number}|null} 需要移动时返回新落点；保持不动返回 null
     */
    function place(box, obstacles, viewport) {
      if (!box || !viewport) return null;
      if (!(box.width > 0) || !(box.height > 0)) return null;
  
      var list = (obstacles || []).filter(isValidObstacle);
      if (!list.length) return null;
  
      var current = toEdges(box.left, box.top, box.width, box.height);
      var currentCost = costOf(current, list);
      if (currentCost === 0) return null;    // 已经干净：尊重用户当前（或默认）的位置
  
      var candidates = buildCandidates(box, list, viewport);
      var best = null;
      var bestCost = currentCost;            // 只有严格更好才动，避免每次 tick 都微调
  
      for (var i = 0; i < candidates.length; i++) {
        var rect = toEdges(candidates[i].left, candidates[i].top, box.width, box.height);
        var cost = costOf(rect, list);
        if (cost < bestCost - 1e-6) {
          bestCost = cost;
          best = candidates[i];
        }
      }
  
      return best;
    }
  
    BCP.placement = {
      place: place,
      overlaps: overlaps,
      intersectArea: intersectArea,
      EDGE: EDGE
    };
  })(__BCP__);

  /* ===== src/ui/styles.js —— 卡片的 CSS / HTML 模板 ===== */
  /**  
   * 样式与结构模板（全部是写死的字符串，绝不拼接页面数据，避免被注入）。  
   *  
   * 卡片放在 Shadow DOM 里，所以这些类名不会和 B 站自己的样式打架。  
   * 页面结构只由脚本自己插入一个宿主节点，不改 B 站已有的任何 DOM ——  
   * 「点选集点不动」这类问题，多半就出在多改了一处别人的节点上，所以宁可不改。  
   *  
   * pointer-events 的两层约定（很重要，别随手改）：  
   *   宿主容器 pointer-events:none —— 它是一块透明的固定定位区域，绝不拦截点击；  
   *   卡片本体 pointer-events:auto —— 点卡片就是点卡片，绝不能穿透到下面的  
   *   推荐列表 / 选集列表里去（穿透会让用户「点个进度条就跳走了」）。  
   *  
   * 收起形态的约定（1.7.0 起）：  
   *   收起 = 只折叠**内容区**（.bd），**宽度与展开时完全一样**，标题栏（.hd）留着，  
   *   所以收起后依然能拖、依然能在标题栏右侧看到百分比，也依然点得到 + / ×。  
   *   不要再做成「一张小胶囊」——那既看不清进度，也丢掉了拖动的把手。  
   */  
  (function (BCP) {  
    'use strict';  
    
    var CARD_CSS = `  
  .card{--blue:#00aeec;width:252px;box-sizing:border-box;background:#fff;border:1px solid #e5e7eb;  
    border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.12),0 2px 6px rgba(0,0,0,.06);color:#18191c;  
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;  
    font-size:12px;line-height:1.5;user-select:none;-webkit-font-smoothing:antialiased;overflow:hidden;opacity:.97;  
    pointer-events:auto}  
  .card:hover{opacity:1}  
  .hd{display:flex;align-items:center;gap:4px;padding:9px 8px 9px 10px;cursor:grab;pointer-events:auto}  
  .hd:active{cursor:grabbing}  
  .dot{width:6px;height:6px;border-radius:50%;background:var(--blue);flex:none;box-shadow:0 0 0 3px rgba(0,174,236,.15)}  
  .ttl{flex:1;min-width:0;padding-left:2px;font-weight:600;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}  
  .hdpct{flex:none;font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--blue);  
    padding:0 4px;white-space:nowrap}  
  .mini{width:20px;height:20px;border:0;background:transparent;color:#9499a0;font-size:15px;line-height:1;  
    border-radius:6px;cursor:pointer;padding:0;font-family:inherit;flex:none;display:flex;align-items:center;justify-content:center}  
  .mini:hover{background:#eef0f2;color:#18191c}  
  .mini.close{font-size:16px;line-height:1}  
  .mini.close:hover{background:#ffece8;color:#f0604b}  
  .bd{padding:1px 12px 11px}  
  .card.folded .bd{display:none}  
  .pct{display:flex;align-items:baseline;gap:1px;font-weight:700;letter-spacing:-.6px}  
  .pct span{font-size:30px;line-height:1.05}  
  .pct em{font-size:13px;font-style:normal;color:#9499a0;font-weight:600}  
  .sub{margin-top:1px;font-size:11px;color:#9499a0}  
  .bar{height:6px;border-radius:3px;background:#eef0f2;overflow:hidden;margin:9px 0}  
  .fill{height:100%;width:0;border-radius:3px;background:linear-gradient(90deg,#00aeec,#0088ff);transition:width .35s ease}  
  .row{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:#61666d;padding:1.5px 0}  
  .row b{color:#18191c;font-weight:600;font-variant-numeric:tabular-nums}  
  /* predict = 「折算口径」那一组：非 1x 时的当前倍速 + 两行「按 x 预计」。  
     它们是一套数（剩余内容 ÷ 倍速），统一标蓝，跟上面内容口径的黑色数字区分开。  
     1x 时倍速行不带这个类，回到常规黑色 —— 那时它没有折算可言。 */  
  .row.predict b{color:var(--blue)}  
  .ft{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;font-size:10.5px;color:#c9ced6}  
  /* 正序 / 倒序：左侧配一个双向箭头，别让用户以为它只是个状态标签。  
     图标用 currentColor 描边，hover / on 状态下自动跟着变蓝，不用单独写配色。 */  
  .order{flex:none;display:inline-flex;align-items:center;gap:4px;  
    border:1px solid #e5e7eb;background:transparent;color:#9499a0;font-family:inherit;  
    font-size:10.5px;line-height:1;padding:3px 7px;border-radius:6px;cursor:pointer;pointer-events:auto}  
  .order .ico{width:13px;height:13px;flex:none;display:block}  
  .order:hover{border-color:#00aeec;color:#00aeec}  
  .order.on{border-color:#00aeec;color:#00aeec;background:rgba(0,174,236,.08)}  
  .card.dark{background:#1e2023;border-color:#2f3339;color:#e6e8eb;box-shadow:0 8px 28px rgba(0,0,0,.55),0 2px 6px rgba(0,0,0,.4)}  
  .card.dark .ttl,.card.dark .row b{color:#e6e8eb}  
  .card.dark .pct span{color:#f4f5f7}  
  .card.dark .pct em,.card.dark .sub,.card.dark .ft{color:#8b9098}  
  .card.dark .bar{background:#31353b}  
  .card.dark .row{color:#9aa0a8}  
  .card.dark .row.predict b{color:#5ec8f5}  
  .card.dark .hdpct{color:#5ec8f5}  
  .card.dark .mini{color:#8b9098}  
  .card.dark .mini:hover{background:#2b2f34;color:#e6e8eb}  
  .card.dark .mini.close:hover{background:#3a2427;color:#ff8a75}  
  .card.dark .order{border-color:#343941;color:#8b9098}  
  .card.dark .order.on{border-color:#00aeec;color:#5ec8f5;background:rgba(0,174,236,.14)}  
  `;  
    
    var CARD_HTML = `  
  <div class="card" id="card">  
    <div class="hd" id="hd">  
      <span class="dot"></span>  
      <span class="ttl" id="ttl">合集总进度</span>  
      <span class="hdpct" id="hd-pct">0.0%</span>  
      <button class="mini" id="fold" title="收起内容（只留标题栏）" aria-label="收起内容" aria-expanded="true">&#8722;</button>  
      <button class="mini close" id="close" title="关闭（刷新页面后才会再出现）" aria-label="关闭">&#215;</button>  
    </div>  
    <div class="bd" id="bd">  
      <div class="pct"><span id="pct">0.0</span><em>%</em></div>  
      <div class="sub" id="sub">已看 00:00 / 共 00:00</div>  
      <div class="bar"><div class="fill" id="fill"></div></div>  
      <div class="row"><span>当前集数</span><b id="ep">-</b></div>  
      <div class="row"><span>本集进度</span><b id="cur">-</b></div>  
      <div class="row"><span>本集剩余时长</span><b id="rem-ep">-</b></div>  
      <div class="row"><span>合集剩余时长</span><b id="rem">-</b></div>  
      <div class="row" id="rate-row"><span>当前倍速</span><b id="rate">-</b></div>  
      <div class="row predict" id="ep-predict-row"><span id="ep-predict-label">本集剩余按 1.5x 预计</span><b id="ep-predict">-</b></div>  
      <div class="row predict" id="col-predict-row"><span id="col-predict-label">合集剩余按 1.5x 预计</span><b id="col-predict">-</b></div>  
      <div class="ft">  
        <span>按住标题可拖动</span>  
        <button class="order" id="order" title="合集列表是倒序排列时，点这里切换"><svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.6 13.4V3.2M2.9 4.9l1.7-1.7 1.7 1.7"/><path d="M11.4 2.6v10.2M9.7 11.1l1.7 1.7 1.7-1.7"/></svg><span id="order-text">正序</span></button>  
      </div>  
    </div>  
  </div>  
  `;  
    
    BCP.styles = {  
      CARD_CSS: CARD_CSS,  
      CARD_HTML: CARD_HTML  
    };  
  })(__BCP__);

  /* ===== src/ui/presenter.js —— 把数据转成界面文案（view-model） ===== */
  /**  
   * 展示层转换：把「算出来的进度快照」变成「界面上要显示的每一段文案」。  
   *  
   * 单独抽出来的好处：文案格式（要不要两位小数、倍速怎么标、收起时标题显示什么）  
   * 可以脱离 DOM 做单元测试，改样式也不会动到计算逻辑。  
   *  
   * 明细区一共 7 行，分两组，口径别混：  
   *   内容口径（一直在）  当前集数 / 本集进度 / 本集剩余时长 / 合集剩余时长 / 当前倍速  
   *   折算口径（非 1x 才有）本集剩余按 1.5x 预计 / 合集剩余按 1.5x 预计  
   * 前一组回答「还剩多少内容」，后一组回答「按现在这个倍速，我还要坐多久」。  
   */  
  (function (BCP) {  
    'use strict';  
    
    var clamp = BCP.util.clamp;  
    var duration = BCP.duration;  
    
    /** 倍速下限，避免 0 或异常值把「预计」算成无穷大 */  
    var MIN_RATE = 0.25;  
    
    /**  
     * 倍速文案：「1.5x」「1.0x」。  
     * 整数倍速补一位小数（1 → 1.0x），这样「当前倍速」这一行能一眼看出是不是正常倍速。  
     */  
    function formatRate(rate) {  
      var r = Math.round(Math.max(Number(rate) || 1, MIN_RATE) * 100) / 100;  
      return (r % 1 === 0 ? r.toFixed(1) : String(r)) + 'x';  
    }  
    
    /**  
     * @param {object} stats      progress.compute() 的结果  
     */  
    function toViewModel(stats) {  
      var rate = Math.max(Number(stats.rate) || 1, MIN_RATE);  
      var isFullSpeed = Math.abs(rate - 1) <= 0.01;  
      var rateText = formatRate(rate);  
    
      var percentText = duration.formatPercent(stats.percent);  
      var totalText = duration.formatDuration(stats.total);  
      var remainText = duration.formatDuration(stats.remain);  
      var watchedText = duration.formatDuration(stats.watched);  
    
      // 本集还剩多少内容（秒）。currentDuration 可能因为数据缺失是 0，  
      // 这时两个值都当 0 处理，别算出负数。  
      var remainInCurrent = Math.max(0, (Number(stats.currentDuration) || 0) - (Number(stats.watchedInCurrent) || 0));  
    
      // 折算口径 = 剩余内容 ÷ 当前倍速，也就是「你实际还要坐在屏幕前多久」。  
      // 不给「几点看完」那种时刻：时刻会随着暂停、拖动、倍速变化而立刻失效。  
      var episodePredictText = duration.formatDuration(Math.round(remainInCurrent / rate));  
      var collectionPredictText = duration.formatDuration(Math.round(stats.remain / rate));  
    
      var count = stats.count;  
    
      return {  
        percent: clamp(stats.percent, 0, 100),  
        percentText: percentText,  
        /** 进度条宽度，直接给 style.width 用 */  
        fillWidth: clamp(stats.percent, 0, 100).toFixed(2) + '%',  
    
        summaryText: '已看 ' + watchedText + ' / 共 ' + totalText,  
        episodeText: count ? (stats.index + 1) + ' / ' + count + ' 集' : '-',  
        currentText: duration.formatDuration(stats.watchedInCurrent) + ' / ' +  
          duration.formatDuration(stats.currentDuration),  
        totalText: totalText,  
        /**  
         * 总时长与已观看只用来拼上面的 summaryText（「已看 A / 共 B」），  
         * 不再各自单独成行 —— 进度条上方已经显示过一次，下面重复列会显得啰嗦。  
         */  
        watchedText: watchedText,  
    
        /** 内容口径：本集还剩多少内容（不折算，倍数由下面的「当前倍速」另行给出） */  
        episodeRemainText: duration.formatDuration(remainInCurrent),  
        /** 内容口径：整个合集还剩多少内容 */  
        remainText: remainText,  
    
        /** 当前倍速，**任何情况都显示** —— 连 1x 也写出来，用户才能确认自己是不是正常倍速 */  
        rateText: rateText,  
    
        /**  
         * 折算口径：按当前倍速实际还要多久。只有非 1x 才有增量信息  
         * （1x 下两个数与「本集剩余时长 / 合集剩余时长」完全相同），所以整组两行一起收起。  
         *  
         * 标签里保留「剩余」二字：它跟上面的「本集剩余时长 / 合集剩余时长」是同一份剩余量，  
         * 只是换算成了「按这个倍速我还要坐多久」。少了这两个字，容易被读成「整集 / 整个合集」。  
         */  
        episodePredictText: episodePredictText,  
        collectionPredictText: collectionPredictText,  
        episodePredictLabel: '本集剩余按 ' + rateText + ' 预计',  
        collectionPredictLabel: '合集剩余按 ' + rateText + ' 预计',  
        showPredict: !isFullSpeed,  
    
        /** 合集顺序按钮：显示当前口径，点一下切换 */  
        reversed: !!stats.reversed,  
        orderText: stats.reversed ? '倒序' : '正序'  
      };  
    }  
    
    BCP.presenter = { toViewModel: toViewModel };  
  })(__BCP__);

  /* ===== src/ui/card.js —— 右下角悬浮卡片（Shadow DOM + 拖动） ===== */
  /**  
   * 右下角悬浮卡片。  
   *  
   * 用 Shadow DOM 隔离样式（B 站自己的 CSS 不会影响它，它也不会污染页面）。  
   * 卡片只负责「把 view-model 里的字符串贴到对应节点上」+ 拖动 / 折叠 / 关闭，不做任何计算。  
   *  
   * 三种状态（别混淆）：  
   *   展开  —— 标题栏 + 内容区，完整卡片  
   *   收起  —— **只折叠内容区**，标题栏原样留着（同宽、可拖、可看到百分比），点 + 展开  
   *   关闭  —— 整块浮层 display:none，本次页面不再出现，刷新才会重新注入  
   *  
   * 默认是收起：一进页面就铺开一张 250×200 的卡片压在视频上，那是干扰，不是帮助；  
   * 但也不能缩成一枚小胶囊 —— 那样既看不清进度，也丢了拖动的把手。  
   */  
  (function (BCP) {  
    'use strict';  
    
    var styles = BCP.styles;  
    var clamp = BCP.util.clamp;  
    var placement = BCP.placement;  
    
    var EDGE_GAP = 4;            // 拖动时与视口边缘留的空隙  
    var ANCHOR_RIGHT = 20;       // 默认锚点：右下角  
    var ANCHOR_BOTTOM = 20;  
    var DRAG_THRESHOLD = 3;      // 位移超过这个值才算「拖过」，否则当成一次点击  
    var ICON_FOLD = '\u2212';    // −  
    var ICON_OPEN = '+';         // +  
    
    /**  
     * @param {object} options  
     * @param {string} options.hostId             挂载点 id  
     * @param {{load:Function, save:Function}} options.positionStore  位置持久化  
     * @param {Function} [options.obstacles]      返回要避开的矩形数组（选集面板 / 播放器）  
     * @param {Function} [options.onToggle]       展开 / 收起回调  
     * @param {Function} [options.onOrder]        点「正序/倒序」按钮的回调  
     */  
    function createCard(options) {  
      var hostId = options.hostId;  
      var positionStore = options.positionStore;  
      var obstacles = options.obstacles || function () { return []; };  
      var onToggle = options.onToggle || function () { };  
      var onOrder = options.onOrder || function () { };  
    
      var host = null;  
      var shadow = null;  
      var refs = {};  
      var dragging = null;  
      var open = false;          // 默认收起（只收内容区）  
      var closed = false;        // 用户点了 ×：本次页面彻底不再出现  
      var visible = true;  
      var manual = false;        // 用户亲手拖过：位置归用户，不再自动贴右下角  
    
      /* ---------------- 挂载 ---------------- */  
    
      function mount() {  
        if (host && host.isConnected) {  
          layout();  
          return;  
        }  
    
        host = document.createElement('div');  
        host.id = hostId;  
        // 宿主只有 pointer-events:none 才对：它是一块透明的固定定位区域，  
        // 命中测试只发生在卡片本体上。卡片本体自己带 pointer-events:auto，  
        // 所以点卡片不会穿透到底下的推荐列表（那是之前的一个真 bug）。  
        host.style.cssText = 'position:fixed;z-index:2147483000;pointer-events:none;' +  
          'right:' + ANCHOR_RIGHT + 'px;bottom:' + ANCHOR_BOTTOM + 'px;';  
    
        var saved = positionStore.load();  
        if (saved) {  
          manual = true;  
          host.style.right = 'auto';  
          host.style.bottom = 'auto';  
          host.style.left = saved.left + 'px';  
          host.style.top = saved.top + 'px';  
        }  
    
        shadow = host.attachShadow({ mode: 'open' });  
        shadow.innerHTML = '<style>' + styles.CARD_CSS + '</style>' + styles.CARD_HTML;  
        (document.body || document.documentElement).appendChild(host);  
    
        refs = {  
          card: shadow.getElementById('card'),  
          hd: shadow.getElementById('hd'),  
          hdPct: shadow.getElementById('hd-pct'),  
          bd: shadow.getElementById('bd'),  
          fold: shadow.getElementById('fold'),  
          close: shadow.getElementById('close'),  
          pct: shadow.getElementById('pct'),  
          sub: shadow.getElementById('sub'),  
          fill: shadow.getElementById('fill'),  
          ep: shadow.getElementById('ep'),  
          cur: shadow.getElementById('cur'),  
          remEp: shadow.getElementById('rem-ep'),  
          rem: shadow.getElementById('rem'),  
          rateRow: shadow.getElementById('rate-row'),  
          rate: shadow.getElementById('rate'),  
          epPredictRow: shadow.getElementById('ep-predict-row'),  
          epPredictLabel: shadow.getElementById('ep-predict-label'),  
          epPredict: shadow.getElementById('ep-predict'),  
          colPredictRow: shadow.getElementById('col-predict-row'),  
          colPredictLabel: shadow.getElementById('col-predict-label'),  
          colPredict: shadow.getElementById('col-predict'),  
          order: shadow.getElementById('order'),  
          orderText: shadow.getElementById('order-text')  
        };  
    
        // 收起 / 展开：点一下切换。按钮上不挂拖动（见 bindDrag），所以这里一定点得动。  
        refs.fold.addEventListener('click', function (e) {  
          e.stopPropagation();  
          setOpen(!open);  
        });  
    
        // 关闭：整块浮层消失，且这辈子（本次页面）不再回来 —— 只有刷新页面才会重新注入  
        refs.close.addEventListener('click', function (e) {  
          e.stopPropagation();  
          closeCard();  
        });  
    
        refs.order.addEventListener('click', function (e) {  
          e.stopPropagation();  
          onOrder();  
        });  
    
        shieldEvents();  
        bindDrag();  
    
        applyOpen();  
        applyVisibility();  
        layout();  
    
        window.addEventListener('resize', layout);  
      }  
    
      /**  
       * 卡片里的点击不往页面冒泡。  
       *  
       * 卡片是 fixed 浮在推荐列表 / 视频上面的一块独立元素，事件却不认「浮在上面」，  
       * 会一路冒到 document，被 B 站挂在页面上的委托监听接住 —— 表现就是  
       * 「我点了一下卡片，页面跳到推荐视频去了」。这里把冒泡截住就行，  
       * 完全不需要处理 B 站自己的任何逻辑。  
       */  
      function shieldEvents() {  
        var types = ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu'];  
        if (!refs.card) return;  
        types.forEach(function (type) {  
          refs.card.addEventListener(type, function (e) { e.stopPropagation(); }, false);  
        });  
      }  
    
      /* ---------------- 定位 ---------------- */  
    
      /**  
       * 把卡片挪到不碍事的地方。  
       *  
       * 两套策略，取决于位置是谁定的：  
       *   自动（用户没拖过）—— 交给 placement 避让选集面板 / 播放器；  
       *   手动（用户拖过）  —— 位置归用户，**只保证不跑出视口**，绝不拿避让把他踢走。  
       *  
       * 第二条是 1.7.1 修的一个真 bug：以前松手后还会跑一次避让，  
       * 用户把卡片放到播放器上方，松手瞬间就被「扔」到左下角或右下角 —— 看着像瞬移。  
       */  
      function layout() {  
        if (!host || !host.isConnected || dragging) return;  
        if (closed || !visible) return;  
    
        var rect = host.getBoundingClientRect();  
        if (!rect.width || !rect.height) return;    // 还没布局 / 被隐藏  
    
        if (manual) {  
          clampIntoView(rect);  
          return;  
        }  
    
        var next = placement.place(  
          { left: rect.left, top: rect.top, width: rect.width, height: rect.height },  
          obstacles() || [],  
          { width: window.innerWidth, height: window.innerHeight }  
        );  
        if (!next) return;  
    
        host.style.right = 'auto';  
        host.style.bottom = 'auto';  
        host.style.left = Math.round(next.left) + 'px';  
        host.style.top = Math.round(next.top) + 'px';  
      }  
    
      /**  
       * 把卡片夹回视口内（手动模式下唯一允许的位置修正）。  
       * 展开会让卡片变高，如果原来贴着底部，底部就被切了 —— 这一下往上顶是必要的。  
       */  
      function clampIntoView(rect) {  
        var box = rect || host.getBoundingClientRect();  
        if (!box.width || !box.height) return;  
    
        var maxLeft = Math.max(EDGE_GAP, window.innerWidth - box.width - EDGE_GAP);  
        var maxTop = Math.max(EDGE_GAP, window.innerHeight - box.height - EDGE_GAP);  
        var left = clamp(box.left, EDGE_GAP, maxLeft);  
        var top = clamp(box.top, EDGE_GAP, maxTop);  
        if (Math.abs(left - box.left) < 0.5 && Math.abs(top - box.top) < 0.5) return;  
    
        host.style.right = 'auto';  
        host.style.bottom = 'auto';  
        host.style.left = Math.round(left) + 'px';  
        host.style.top = Math.round(top) + 'px';  
      }  
    
      /* ---------------- 拖动 ---------------- */  
    
      function bindDrag() {  
        var handle = refs.hd;  
    
        handle.addEventListener('pointerdown', function (e) {  
          if (e.button !== 0) return;  
    
          // 点在按钮上：直接放弃这次拖动。  
          // 一旦在这里 setPointerCapture，后续的 click 会被重定向到标题栏，  
          // 按钮就「点了没反应」—— 1.6.0 的减号点不动就是这个原因。  
          // 顺带一提，这里干脆不再用 setPointerCapture：window 上已经有 move/up 监听，  
          // 指针移出卡片照样跟得住，还省掉一层重定向的坑。  
          var target = e.target;  
          if (target && target.closest && target.closest('button')) return;  
    
          // 这里**不动任何样式**：只记下起点。等指针真的移过阈值，才切到 left/top。  
          // 只是点一下标题栏（没拖）的话，样式全程没被改过，位置自然一点都不会跳。  
          var rect = host.getBoundingClientRect();  
          dragging = {  
            dx: e.clientX - rect.left,  
            dy: e.clientY - rect.top,  
            startX: e.clientX,  
            startY: e.clientY,  
            rect: { left: rect.left, top: rect.top },  
            moved: false  
          };  
    
          window.addEventListener('pointermove', onDragMove);  
          window.addEventListener('pointerup', onDragEnd);  
          window.addEventListener('pointercancel', onDragEnd);  
        });  
      }  
    
      function onDragMove(e) {  
        if (!dragging) return;  
    
        if (!dragging.moved) {  
          if (Math.abs(e.clientX - dragging.startX) <= DRAG_THRESHOLD &&  
            Math.abs(e.clientY - dragging.startY) <= DRAG_THRESHOLD) return;  
    
          dragging.moved = true;  
    
          // 真正开始拖了，才从 right/bottom 定位切到 left/top（坐标不变，所以不会闪）  
          host.style.right = 'auto';  
          host.style.bottom = 'auto';  
          host.style.left = dragging.rect.left + 'px';  
          host.style.top = dragging.rect.top + 'px';  
        }  
    
        var w = host.offsetWidth;  
        var h = host.offsetHeight;  
        var x = clamp(e.clientX - dragging.dx, EDGE_GAP, window.innerWidth - w - EDGE_GAP);  
        var y = clamp(e.clientY - dragging.dy, EDGE_GAP, window.innerHeight - h - EDGE_GAP);  
        host.style.left = x + 'px';  
        host.style.top = y + 'px';  
      }  
    
      function onDragEnd() {  
        if (!dragging) return;  
    
        var moved = dragging.moved;  
        dragging = null;  
    
        window.removeEventListener('pointermove', onDragMove);  
        window.removeEventListener('pointerup', onDragEnd);  
        window.removeEventListener('pointercancel', onDragEnd);  
    
        // 只是点了一下标题栏：什么都没发生，也不需要重新布局（重新布局反而可能把它挪走）  
        if (!moved) return;  
    
        // 拖过 = 位置归用户。这里**绝不能**再调 layout() 的避让分支，  
        // 否则「放到播放器上 → 松手 → 被扔到角落」的瞬移就会回来。  
        manual = true;  
        clampIntoView();  
    
        var rect = host.getBoundingClientRect();  
        positionStore.save({ left: Math.round(rect.left), top: Math.round(rect.top) });  
      }  
    
      /* ---------------- 展开 / 收起 / 关闭 ---------------- */  
    
      function applyOpen() {  
        if (!refs.card) return;  
    
        // 收起只是把内容区藏起来：宽度不变、标题栏不动、依然能拖  
        refs.card.classList.toggle('folded', !open);  
        refs.bd.style.display = open ? '' : 'none';  
        refs.hdPct.style.display = open ? 'none' : '';  
        refs.fold.textContent = open ? ICON_FOLD : ICON_OPEN;  
        refs.fold.title = open ? '收起内容（只留标题栏）' : '展开内容';  
        refs.fold.setAttribute('aria-label', open ? '收起内容' : '展开内容');  
        refs.fold.setAttribute('aria-expanded', open ? 'true' : 'false');  
      }  
    
      /** @param {boolean} next true = 展开，false = 收起（只收内容区） */  
      function setOpen(next) {  
        var value = !!next;  
        if (value === open) return;  
    
        open = value;  
        applyOpen();  
        layout();                  // 高度变了，重新算一次落点  
        onToggle(open);  
      }  
    
      /** 整块显隐（拿不到数据时藏起来，避免挂着一张过期的进度） */  
      function applyVisibility() {  
        if (!host) return;  
        host.style.display = (visible && !closed) ? '' : 'none';  
      }  
    
      function setVisible(next) {  
        visible = !!next;  
        applyVisibility();  
      }  
    
      /**  
       * 点 × 之后的关闭：只是本次页面内隐藏。  
       * **不写 localStorage** —— 用户的要求是「只有刷新页面它才重新出来」，  
       * 一旦持久化，下次打开 B 站也见不到卡片了，那才是真找不回来。  
       */  
      function closeCard() {  
        if (closed) return;  
        closed = true;  
        applyVisibility();  
      }  
    
      /** @param {object} vm presenter.toViewModel() 的结果 */  
      function paint(vm) {  
        if (!refs.pct) return;  
        layout();  
    
        refs.pct.textContent = vm.percentText.replace('%', '');  
        refs.fill.style.width = vm.fillWidth;  
        refs.sub.textContent = vm.summaryText;  
        refs.ep.textContent = vm.episodeText;  
        refs.cur.textContent = vm.currentText;  
        refs.remEp.textContent = vm.episodeRemainText;  
        refs.rem.textContent = vm.remainText;  
    
        // 当前倍速永远显示（连 1.0x 也写出来），下面两行「按 1.5x 预计」只在非 1x 时才有意义  
        refs.rate.textContent = vm.rateText;  
        // 非 1x 时倍速也属于「折算口径」：它和下面两行是同一套数（剩余 ÷ 倍速）的依据，  
        // 一起标蓝；1x 时没有折算可言，去掉这个类，回到常规黑色。  
        refs.rateRow.classList.toggle('predict', vm.showPredict);  
        refs.epPredictLabel.textContent = vm.episodePredictLabel;  
        refs.epPredict.textContent = vm.episodePredictText;  
        refs.colPredictLabel.textContent = vm.collectionPredictLabel;  
        refs.colPredict.textContent = vm.collectionPredictText;  
        refs.epPredictRow.style.display = vm.showPredict ? '' : 'none';  
        refs.colPredictRow.style.display = vm.showPredict ? '' : 'none';  
    
        // 只改按钮里的文字，别整块覆盖 —— 左边那个双向箭头图标要留着  
        if (refs.orderText) refs.orderText.textContent = vm.orderText;  
        refs.order.classList.toggle('on', !!vm.reversed);  
        refs.order.setAttribute('title', '当前按' + vm.orderText + '排列，点一下切换');  
    
        // 收起状态下看不到内容区，百分比就靠标题栏这一枚小字跟着走  
        if (refs.hdPct) refs.hdPct.textContent = vm.percentText;  
      }  
    
      function setDark(isDark) {  
        if (refs.card) refs.card.classList.toggle('dark', !!isDark);  
      }  
    
      function isMounted() {  
        return !!(host && host.isConnected && refs.pct);  
      }  
    
      return {  
        mount: mount,  
        paint: paint,  
        layout: layout,  
        setOpen: setOpen,  
        setDark: setDark,  
        setVisible: setVisible,  
        isMounted: isMounted,  
        isOpen: function () { return open; },  
        isClosed: function () { return closed; }  
      };  
    }  
    
    BCP.card = { create: createCard };  
  })(__BCP__);

  /* ===== src/app.js —— 编排：状态、主循环、把模块串起来 ===== */
  /**  
   * 应用编排：状态、主循环、以及把各模块串起来。  
   *  
   * 设计上这里只做三件事：  
   *   1. 决定什么时候重新取数据（首次进入 / SPA 换集 / 数据没建起来时重试）  
   *   2. 把 progress 的结果交给 presenter 变成文案，再交给 card 渲染  
   *   3. 维护「合集是正序还是倒序」「夜间模式」这类跨模块的小状态  
   */  
  (function (BCP) {  
    'use strict';  
    
    var util = BCP.util;  
    var site = BCP.site;  
    var collect = BCP.collect;  
    var progress = BCP.progress;  
    var presenter = BCP.presenter;  
    var cardFactory = BCP.card;  
    
    var STORAGE_KEYS = { position: 'bcp.pos', order: 'bcp.order' };  
    var DOM_IDS = { host: 'bcp-host' };  
    
    var TICK_INTERVAL = 800;        // 主循环间隔（ms）  
    var BOOT_DELAY = 300;           // DOM 已就绪时稍等一下，让 B 站自己先渲染  
    var RETRY_TICKS = 12;           // 前 12 个 tick 每次都重试，之后降频  
    var RETRY_EVERY = 8;  
    var THEME_CHECK_EVERY = 6;      // 每 6 个 tick 才重新判断夜间模式，省性能  
    var MISS_HIDE_TICKS = 10;       // 连续这么多个 tick 拿不到数据，就把卡片藏起来  
    var ORDER_MEMORY = 40;          // 最多记住多少个合集的正序/倒序选择  
    
    var model = null;  
    var ticks = 0;  
    var missTicks = 0;  
    var lastHref = location.href;  
    var darkState = null;  
    var timer = null;  
    
    /* ---------------- 位置 / 顺序的持久化 ---------------- */  
    
    var positionStore = {  
      load: function () {  
        var raw = util.readStorage(STORAGE_KEYS.position);  
        if (!raw) return null;  
        try {  
          var pos = JSON.parse(raw);  
          if (typeof pos.left === 'number' && typeof pos.top === 'number') return pos;  
        } catch (e) { /* 存坏了就当没存过 */ }  
        return null;  
      },  
      save: function (pos) {  
        util.writeStorage(STORAGE_KEYS.position, JSON.stringify(pos));  
      }  
    };  
    
    /**  
     * 正序 / 倒序是按「合集」记的（key = season:xxx / pages:xxx）。  
     * 用户只要在真碰到倒序合集时点一次，之后这个合集都记得住；  
     * 别的合集不受影响，默认仍是正序。  
     */  
    function readOrderMap() {  
      try {  
        var parsed = JSON.parse(util.readStorage(STORAGE_KEYS.order) || '{}');  
        return parsed && typeof parsed === 'object' ? parsed : {};  
      } catch (e) {  
        return {};  
      }  
    }  
    
    var orderMap = readOrderMap();  
    
    function isReversed(key) {  
      return !!key && orderMap[key] === 1;  
    }  
    
    function rememberOrder(key, reversed) {  
      if (!key) return;  
    
      if (reversed) orderMap[key] = 1;  
      else delete orderMap[key];  
    
      // localStorage 不是无限的：只留最近的若干个合集  
      var keys = Object.keys(orderMap);  
      for (var i = 0; i < keys.length - ORDER_MEMORY; i++) delete orderMap[keys[i]];  
    
      util.writeStorage(STORAGE_KEYS.order, JSON.stringify(orderMap));  
    }  
    
    /** 正序 ⇄ 倒序：只影响「谁排在前面」，不影响任何一集的时长 */  
    function toggleOrder() {  
      if (!model) return;  
      model.reversed = !model.reversed;  
      rememberOrder(model.key, model.reversed);  
      paint();  
    }  
    
    var card = cardFactory.create({  
      hostId: DOM_IDS.host,  
      positionStore: positionStore,  
      obstacles: collect.obstacles,  
      onOrder: toggleOrder  
    });  
    
    /* ---------------- 取数据 ---------------- */  
    
    function buildModel() {  
      var next = collect.resolve();  
      if (!next || next.episodes.length < 2) return;  
    
      var unchanged = model && model.key === next.key &&  
        model.currentIndex === next.currentIndex &&  
        model.episodes.length === next.episodes.length;  
      if (unchanged) return;  
    
      next.reversed = isReversed(next.key);  
      model = next;  
      missTicks = 0;  
    
      card.mount();  
      card.setVisible(true);  
      paint();  
    }  
    
    /* ---------------- 渲染 ---------------- */  
    
    function updateTheme() {  
      if (darkState !== null && ticks % THEME_CHECK_EVERY !== 0) return;  
      var isDark = site.detectDark();  
      if (isDark === darkState) return;  
      darkState = isDark;  
      card.setDark(isDark);  
    }  
    
    function paint() {  
      if (!model || !card.isMounted()) return;  
    
      var vm = presenter.toViewModel(progress.compute(model));  
      card.paint(vm);  
      updateTheme();  
    }  
    
    /* ---------------- 主循环 ---------------- */  
    
    function tick() {  
      ticks++;  
    
      // B 站是 SPA：换集 / 换页不会刷新页面，只能靠 href 变化来判断  
      if (location.href !== lastHref) {  
        lastHref = location.href;  
        model = null;  
        ticks = 0;  
        missTicks = 0;  
        collect.invalidate();  
        try { buildModel(); } catch (e) { /* 忽略，下个 tick 再试 */ }  
        return;  
      }  
    
      if (model) {  
        paint();  
      } else {  
        missTicks++;  
        // 长时间拿不到数据（换到非合集页 / 站点改版导致结构对不上）就把卡片藏掉，  
        // 宁可什么都不显示，也不要挂着一张过期的进度在那儿骗人  
        if (missTicks === MISS_HIDE_TICKS) card.setVisible(false);  
    
        if (ticks < RETRY_TICKS || ticks % RETRY_EVERY === 0) {  
          // 选集列表可能是异步渲染的，模型没建起来就再试  
          try { buildModel(); } catch (e) { /* 忽略 */ }  
        }  
      }  
    }  
    
    function boot() {  
      try { buildModel(); } catch (e) { /* 忽略 */ }  
    }  
    
    function start() {  
      timer = setInterval(function () {  
        try { tick(); } catch (e) { /* 绝不打断页面 */ }  
      }, TICK_INTERVAL);  
    
      if (document.readyState === 'loading') {  
        document.addEventListener('DOMContentLoaded', boot, { once: true });  
      } else {  
        setTimeout(boot, BOOT_DELAY);  
      }  
    }  
    
    function stop() {  
      if (timer) clearInterval(timer);  
      timer = null;  
    }  
    
    BCP.app = {  
      start: start,  
      stop: stop,  
      buildModel: buildModel  
    };  
  })(__BCP__);
  __BCP__.app.start();
})();
