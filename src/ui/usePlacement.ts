/**
 * 卡片待在哪里。
 *
 * 两套策略，取决于位置是谁定的：
 *   自动（用户没拖过）—— 交给 placement.place() 避开选集面板 / 播放器；
 *   手动（用户拖过）  —— 位置归用户，**只保证不跑出视口**，绝不拿避让把他踢走。
 *
 * 为什么这段是命令式、而不是交给 Vue 绑 style：
 *   位置每帧都在改，而且拖动中一旦触发重渲染，测到的矩形会比指针慢一帧。
 *   渲染归 Vue（卡片里面长什么样），定位归这里（卡片待在哪里），两者不要交叉。
 *
 * 还有一处时序必须注意：Vue 的 DOM 更新是异步的，展开 / 收起改完高度之后，
 * 必须等这一批更新做完再量 —— 所以统一走 schedule()，它内部用 nextTick，
 * 而不是 requestAnimationFrame。原因见 schedule() 里的注释。
 */

import { nextTick } from 'vue';

import { place } from '../core/placement';
import { clamp } from '../core/util';
import type { Obstacle } from '../types';

/** 拖动 / 夹紧时与视口边缘留的空隙 */
const EDGE_GAP = 4;

export interface PlacementOptions {
  host: () => HTMLElement | null;
  /** 要避开的东西（选集面板 / 播放器），拿不到就是空数组 */
  obstacles: () => Obstacle[];
  /** 拖动中：绝对不要动它 */
  isDragging: () => boolean;
  /** 关闭 / 隐藏：更不要动它 */
  isHidden: () => boolean;
}

export interface Placement {
  /** 立刻按当前状态算一次落点（内部会自己判断该不该动） */
  layout(): void;
  /** 等这一批 DOM 更新做完再算（展开 / 收起 / 数据变化后用这个） */
  schedule(): void;
  /** 把卡片夹回视口内（手动模式下唯一允许的位置修正） */
  clampIntoView(rect?: DOMRect): void;
  /** 用户拖过了：从此位置归用户 */
  markManual(): void;
  isManual(): boolean;
}

export function usePlacement(options: PlacementOptions): Placement {
  /** 用户亲手拖过：位置归用户，不再自动贴右下角 */
  let manual = false;
  let queued = false;

  function setPosition(left: number, top: number): void {
    const host = options.host();
    if (!host) return;

    host.style.right = 'auto';
    host.style.bottom = 'auto';
    host.style.left = `${Math.round(left)}px`;
    host.style.top = `${Math.round(top)}px`;
  }

  function clampIntoView(box?: DOMRect): void {
    const host = options.host();
    if (!host) return;

    const rect = box || host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const maxLeft = Math.max(EDGE_GAP, window.innerWidth - rect.width - EDGE_GAP);
    const maxTop = Math.max(EDGE_GAP, window.innerHeight - rect.height - EDGE_GAP);
    const left = clamp(rect.left, EDGE_GAP, maxLeft);
    const top = clamp(rect.top, EDGE_GAP, maxTop);

    if (Math.abs(left - rect.left) < 0.5 && Math.abs(top - rect.top) < 0.5) return;
    setPosition(left, top);
  }

  function layout(): void {
    const host = options.host();
    if (!host || !host.isConnected) return;
    if (options.isDragging() || options.isHidden()) return;

    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;      // 还没布局 / 被隐藏

    if (manual) {
      clampIntoView(rect);
      return;
    }

    const next = place(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      options.obstacles() || [],
      { width: window.innerWidth, height: window.innerHeight }
    );
    if (!next) return;

    setPosition(next.left, next.top);
  }

  function schedule(): void {
    if (queued) return;
    queued = true;

    // **不要用 requestAnimationFrame 量尺寸。**
    // rAF 与「Vue 已经把新 DOM 画上去」之间没有先后保证：标签页在后台、
    // 或者无头浏览器不产帧时，回调可能压根不跑 —— queued 卡在 true，之后就再也不布局了
    // （表现为：展开后卡片高度变了，却还压在播放器上）。
    // nextTick 的语义正好是「这一批 DOM 更新做完之后」，量到的才是真实高度。
    nextTick(() => {
      queued = false;
      layout();
    });
  }

  return {
    layout,
    schedule,
    clampIntoView,
    markManual(): void { manual = true; },
    isManual(): boolean { return manual; }
  };
}
