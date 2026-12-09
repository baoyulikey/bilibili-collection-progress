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
