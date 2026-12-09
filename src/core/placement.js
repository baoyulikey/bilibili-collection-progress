/**
 * 浮层落点计算（纯函数，不碰 DOM）。
 *
 * 卡片默认停在右下角，但 B 站的选集面板也在右下角 —— 窗口一窄，卡片就正好压在
 * 选集列表上，点条目点不动（1366×768 下 6 集能盖住 4 集）。所以每次定位前先算一下：
 * 如果和面板相交，就挪到面板左侧（竖直方向对齐面板顶部），其次面板上方 / 右侧 / 下方。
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

  /**
   * 算出避让后的落点。
   *
   * @param {{left:number, top:number, width:number, height:number}} box      卡片当前盒子
   * @param {{left:number, top:number, right:number, bottom:number}} obstacle 要避开的东西（选集面板）
   * @param {{width:number, height:number}} viewport                         视口尺寸
   * @returns {{left:number, top:number}|null} 需要移动时返回新落点；不用动返回 null
   */
  function avoid(box, obstacle, viewport) {
    if (!box || !obstacle || !viewport) return null;
    if (!(box.width > 0) || !(box.height > 0)) return null;
    if (!(obstacle.right > obstacle.left) || !(obstacle.bottom > obstacle.top)) return null;

    if (!overlaps(toEdges(box.left, box.top, box.width, box.height), obstacle)) return null;

    var maxLeft = viewport.width - box.width - EDGE;
    var maxTop = viewport.height - box.height - EDGE;

    // 候选位置按「对用户最自然」排序：优先紧挨着选集面板的左边，
    // 这样进度卡片和选集列表在同一视觉区域，视线不用来回跑。
    var candidates = [
      { left: obstacle.left - box.width - EDGE, top: obstacle.top },
      { left: box.left, top: obstacle.top - box.height - EDGE },
      { left: obstacle.right + EDGE, top: obstacle.top },
      { left: box.left, top: obstacle.bottom + EDGE }
    ];

    for (var i = 0; i < candidates.length; i++) {
      var left = clampWithin(candidates[i].left, EDGE, maxLeft);
      var top = clampWithin(candidates[i].top, EDGE, maxTop);
      if (!overlaps(toEdges(left, top, box.width, box.height), obstacle)) {
        return { left: left, top: top };
      }
    }

    // 四面都放不下（窗口极窄），保持原样：用户还能手动拖
    return null;
  }

  BCP.placement = { avoid: avoid, overlaps: overlaps, EDGE: EDGE };
})(__BCP__);
