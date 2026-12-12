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
