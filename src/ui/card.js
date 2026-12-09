/**
 * 右下角悬浮卡片。
 *
 * 用 Shadow DOM 隔离样式（B 站自己的 CSS 不会影响它，它也不会污染页面）。
 * 卡片只负责「把 view-model 里的字符串贴到对应节点上」+ 拖动 / 收起，不做任何计算。
 */
(function (BCP) {
  'use strict';

  var styles = BCP.styles;
  var clamp = BCP.util.clamp;
  var placement = BCP.placement;

  var FALLBACK_WIDTH = 252;
  var FALLBACK_HEIGHT = 180;
  var EDGE_GAP = 4;
  /** 四面都放不下时的兜底落点：顶栏（64px）下方的左上角，远离右侧选集面板 */
  var FALLBACK_LEFT = 4;
  var FALLBACK_TOP = 72;

  /**
   * @param {object} options
   * @param {string} options.hostId            挂载点 id
   * @param {{load:Function, save:Function}} options.positionStore  位置持久化
   * @param {Function} options.onToggle        点收起按钮时回调
   * @param {Function} [options.obstacleRect]  返回要避开的矩形（选集面板），null 表示没有
   */
  function createCard(options) {
    var hostId = options.hostId;
    var positionStore = options.positionStore;
    var onToggle = options.onToggle || function () { };
    var obstacleRect = options.obstacleRect || function () { return null; };

    var host = null;
    var shadow = null;
    var refs = {};
    var dragging = null;
    var openState = true;
    var visible = true;

    function mount() {
      if (host && host.isConnected) {
        avoidObstacle();
        return;
      }

      host = document.createElement('div');
      host.id = hostId;
      // pointer-events:none 让宿主容器永不拦截点击，命中测试只发生在卡片本身上
      host.style.cssText = 'position:fixed;z-index:2147483000;pointer-events:none;';

      var saved = positionStore.load();
      if (saved) {
        host.style.left = saved.left + 'px';
        host.style.top = saved.top + 'px';
      } else {
        host.style.right = '20px';
        host.style.bottom = '20px';
      }

      shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<style>' + styles.CARD_CSS + '</style>' + styles.CARD_HTML;
      (document.body || document.documentElement).appendChild(host);

      refs = {
        card: shadow.getElementById('card'),
        hd: shadow.getElementById('hd'),
        tg: shadow.getElementById('tg'),
        ttl: shadow.getElementById('ttl'),
        pct: shadow.getElementById('pct'),
        sub: shadow.getElementById('sub'),
        fill: shadow.getElementById('fill'),
        ep: shadow.getElementById('ep'),
        cur: shadow.getElementById('cur'),
        total: shadow.getElementById('total'),
        watched: shadow.getElementById('watched'),
        rem: shadow.getElementById('rem'),
        needLabel: shadow.getElementById('need-label'),
        need: shadow.getElementById('need')
      };

      refs.tg.addEventListener('click', function (e) {
        e.stopPropagation();
        onToggle();
      });

      bindDrag();
      applyOpen();
      applyVisibility();
      avoidObstacle();

      // 窗口尺寸变化后面板位置会变，重新算一次避让
      window.addEventListener('resize', avoidObstacle);
    }

    /**
     * 卡片压在选集面板上的话挪开 —— 否则用户点选集条目点在卡片上，表现为「点不动」。
     * 用户手动拖到面板上时也会被推开，这是刻意的：挡住选集入口比位置自由更重要。
     */
    function avoidObstacle() {
      if (!host || !host.isConnected || dragging) return;

      var rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;   // 还没布局 / 被隐藏

      var obstacle = obstacleRect();
      if (!obstacle) return;

      // 不相交就什么都不做：用户在空地上自己挑的位置，尊重它
      var box = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      if (!placement.overlaps(
        { left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height },
        obstacle
      )) return;

      var next = placement.avoid(box, obstacle,
        { width: window.innerWidth, height: window.innerHeight });

      // 四面都放不下（窗口极窄 / 面板几乎占满）：退到左上角。
      // 宁可盖住画面，也不能盖住选集列表 —— 后者是必须能点的入口。
      if (!next) next = { left: FALLBACK_LEFT, top: FALLBACK_TOP };

      var currentLeft = parseFloat(host.style.left);
      var currentTop = parseFloat(host.style.top);
      if (Math.abs(currentLeft - next.left) < 0.5 && Math.abs(currentTop - next.top) < 0.5) return;

      host.style.right = 'auto';
      host.style.bottom = 'auto';
      host.style.left = Math.round(next.left) + 'px';
      host.style.top = Math.round(next.top) + 'px';
    }

    function bindDrag() {
      var handle = refs.hd;

      handle.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        var rect = host.getBoundingClientRect();
        dragging = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };

        // 从 right/bottom 定位切到 left/top，拖动时坐标才直观
        host.style.right = 'auto';
        host.style.bottom = 'auto';
        host.style.left = rect.left + 'px';
        host.style.top = rect.top + 'px';

        // 指针移出卡片后也要继续跟随，所以监听挂在 window 上；
        // setPointerCapture 在 Shadow DOM 里不总是生效，不能只依赖它。
        window.addEventListener('pointermove', onDragMove);
        window.addEventListener('pointerup', onDragEnd);
        window.addEventListener('pointercancel', onDragEnd);
        try { handle.setPointerCapture(e.pointerId); } catch (err) { /* 老内核忽略 */ }
      });
    }

    function onDragMove(e) {
      if (!dragging) return;
      var w = host.offsetWidth || FALLBACK_WIDTH;
      var h = host.offsetHeight || FALLBACK_HEIGHT;
      var x = clamp(e.clientX - dragging.dx, EDGE_GAP, window.innerWidth - w - EDGE_GAP);
      var y = clamp(e.clientY - dragging.dy, EDGE_GAP, window.innerHeight - h - EDGE_GAP);
      host.style.left = x + 'px';
      host.style.top = y + 'px';
    }

    function onDragEnd() {
      if (!dragging) return;
      dragging = null;

      window.removeEventListener('pointermove', onDragMove);
      window.removeEventListener('pointerup', onDragEnd);
      window.removeEventListener('pointercancel', onDragEnd);

      avoidObstacle();          // 拖到选集面板上就顺手推开，别挡住点选集
      var rect = host.getBoundingClientRect();
      positionStore.save({ left: Math.round(rect.left), top: Math.round(rect.top) });
    }

    function applyOpen() {
      if (!refs.card) return;
      refs.card.classList.toggle('mini', !openState);
      refs.tg.textContent = openState ? '−' : '+';
    }

    /** 整块卡片显隐（拿不到数据时藏起来，避免挂着一张过期的进度） */
    function applyVisibility() {
      if (!host) return;
      host.style.display = visible ? '' : 'none';
    }

    function setVisible(next) {
      visible = !!next;
      applyVisibility();
    }

    /** 展开 / 收起（状态由调用方持有，这里只负责渲染） */
    function setOpen(open) {
      openState = !!open;
      applyOpen();
    }

    /** @param {object} vm presenter.toViewModel() 的结果 */
    function paint(vm) {
      if (!refs.pct) return;
      avoidObstacle();

      refs.pct.textContent = vm.percentText.replace('%', '');
      refs.fill.style.width = vm.fillWidth;
      refs.sub.textContent = vm.summaryText;
      refs.ep.textContent = vm.episodeText;
      refs.cur.textContent = vm.currentText;
      refs.total.textContent = vm.totalText;
      refs.watched.textContent = vm.watchedText;
      refs.rem.textContent = vm.remainText;
      refs.needLabel.textContent = vm.needLabel;
      refs.need.textContent = vm.needText;
      refs.ttl.textContent = vm.titleText;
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
      setOpen: setOpen,
      setDark: setDark,
      setVisible: setVisible,
      isMounted: isMounted
    };
  }

  BCP.card = { create: createCard };
})(__BCP__);
