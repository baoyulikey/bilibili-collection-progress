/**
 * 采集编排：决定「用哪份数据」，并把结果缓存住。
 *
 * 真正的页面结构知识全在 core/site.ts（站点适配层），这里不含任何 B 站字段名或类名 ——
 * 换站点、B 站改版，都不用动这个文件。
 *
 * 数据优先级：
 *   1. 页面内联状态（信息最全，含每集精确时长）
 *   2. 选集列表 DOM（兜底）
 * 两条都拿不到就返回 null，上层表现为「卡片不显示」。
 */

import type { Obstacle, ProgressModel, Rect } from '../types';
import type { Site } from './site';

/** 卡片要避开的东西，带权重（数字越大越不能压） */
const OBSTACLE_WEIGHT = { panel: 4, player: 1 } as const;

export interface Collect {
  /** 状态优先，DOM 兜底；拿不到返回 null */
  resolve(): ProgressModel | null;
  /** 换集 / 换页后要重新读 —— B 站是 SPA，状态会变 */
  invalidate(): void;
  /** 卡片避让用的障碍物列表（选集面板 + 播放器），拿不到就是空数组 */
  obstacles(): Obstacle[];
  /** 选集面板矩形，拿不到返回 null */
  panelRect(): Rect | null;
}

export function createCollect(site: Site): Collect {
  /**
   * undefined = 还没读过；null = 读不到 / 解析失败；对象 = 已解析。
   * 缓存是为了别每 800ms 就扫一遍页面里所有 <script>（B 站的状态对象能有好几 MB）。
   */
  let stateCache: unknown;

  function getPageState(): unknown {
    if (stateCache === undefined) stateCache = site.readState();
    return stateCache;
  }

  function invalidate(): void {
    stateCache = undefined;
  }

  function obstacles(): Obstacle[] {
    const result: Obstacle[] = [];

    const panel = site.panelRect();
    if (panel) result.push({ ...panel, weight: OBSTACLE_WEIGHT.panel });

    const player = site.playerRect();
    if (player) result.push({ ...player, weight: OBSTACLE_WEIGHT.player });

    return result;
  }

  function resolve(): ProgressModel | null {
    try {
      return site.fromState(getPageState()) || site.fromDom();
    } catch {
      // 适配层已经各自兜过底，这里是最后一道保险：
      // 任何意外都只让卡片消失，绝不冒泡到页面。
      return null;
    }
  }

  return { resolve, invalidate, obstacles, panelRect: site.panelRect };
}
