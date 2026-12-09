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
