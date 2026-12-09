/**
 * 应用编排：状态、主循环、以及把各模块串起来。
 *
 * 设计上这里只做三件事：
 *   1. 决定什么时候重新取数据（首次进入 / SPA 换集 / 数据没建起来时重试）
 *   2. 把 progress 的结果交给 presenter 变成文案，再交给 card 渲染
 *   3. 维护「关闭状态」「夜间模式」这类跨模块的小状态
 */
(function (BCP) {
  'use strict';

  var util = BCP.util;
  var site = BCP.site;
  var collect = BCP.collect;
  var progress = BCP.progress;
  var presenter = BCP.presenter;
  var cardFactory = BCP.card;

  var STORAGE_KEYS = { hidden: 'bcp.hidden', position: 'bcp.pos' };
  var DOM_IDS = { host: 'bcp-host' };

  var TICK_INTERVAL = 800;        // 主循环间隔（ms）
  var BOOT_DELAY = 300;           // DOM 已就绪时稍等一下，让 B 站自己先渲染
  var RETRY_TICKS = 12;           // 前 12 个 tick 每次都重试，之后降频
  var RETRY_EVERY = 8;
  var THEME_CHECK_EVERY = 6;      // 每 6 个 tick 才重新判断夜间模式，省性能
  var MISS_HIDE_TICKS = 10;       // 连续这么多个 tick 拿不到数据，就把卡片藏起来

  var model = null;
  var ticks = 0;
  var missTicks = 0;
  var lastHref = location.href;
  var darkState = null;
  var hidden = util.readStorage(STORAGE_KEYS.hidden) === '1';
  var timer = null;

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

  var card = cardFactory.create({
    hostId: DOM_IDS.host,
    positionStore: positionStore,
    obstacleRect: collect.panelRect,
    onClose: function () { setHidden(true); },
    onRestore: function () { setHidden(false); }
  });

  /* ---------------- 状态 ---------------- */

  function setHidden(next) {
    hidden = !!next;
    util.writeStorage(STORAGE_KEYS.hidden, hidden ? '1' : '0');
    card.setHidden(hidden);
    if (!hidden) {
      card.mount();
      paint();
    }
  }

  /* ---------------- 取数据 ---------------- */

  function buildModel() {
    var next = collect.resolve();
    if (!next || next.episodes.length < 2) return;

    var unchanged = model && model.key === next.key &&
      model.currentIndex === next.currentIndex &&
      model.episodes.length === next.episodes.length;
    if (unchanged) return;

    model = next;
    missTicks = 0;
    card.mount();
    card.setHidden(hidden);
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
    card.setHidden(hidden);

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
    buildModel: buildModel,
    setHidden: setHidden
  };
})(__BCP__);
