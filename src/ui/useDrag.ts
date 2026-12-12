/**
 * 拖动标题栏。
 *
 * 三条从线上 bug 换来的规矩，别「顺手优化」掉：
 *   1. 位移超过 3px 才算「拖过」——否则一次点击也会把定位从 right/bottom 切到 left/top，
 *      卡片会跳一下；
 *   2. 按在 button 上直接不启动 —— 一旦在这里 setPointerCapture，后续 click 会被重定向到
 *      标题栏，按钮就「点了没反应」（1.6.0 的减号点不动就是这个原因）。这里索性不用 capture，
 *      window 上挂 move / up 已经够跟手了；
 *   3. 松手后**只夹回视口**，绝不跑避让 —— 否则「放到播放器上方 → 松手 → 被扔到角落」
 *      的瞬移就会回来（1.7.1 修的就是这个）。
 */

import { clamp } from '../core/util';

/** 拖动时与视口边缘留的空隙 */
const EDGE_GAP = 4;

/** 位移超过这个值才算「拖过」，否则当成一次点击 */
const DRAG_THRESHOLD = 3;

interface DragState {
  /** 指针相对卡片左上角的偏移，拖动时保持不变 */
  dx: number;
  dy: number;
  startX: number;
  startY: number;
  /** 进入拖动那一刻的卡片位置，切到 left/top 定位时用它，保证不闪 */
  left: number;
  top: number;
  moved: boolean;
}

export interface DragOptions {
  /** 卡片宿主元素（拖动改的是它的 left / top） */
  host: () => HTMLElement;
  /** 真正开始拖了（第一次越过阈值） */
  onStart?: () => void;
  /** 拖过之后松手：位置归用户（夹回视口并记住，由调用方决定） */
  onEnd: () => void;
}

export function useDrag(handle: HTMLElement, options: DragOptions): void {
  let drag: DragState | null = null;

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;

    // 点在按钮上：放弃这次拖动（见文件头第 2 条）
    const target = event.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('button')) return;

    const host = options.host();
    const rect = host.getBoundingClientRect();

    // 这里**不动任何样式**：只记下起点。等指针真的移过阈值，才切到 left/top。
    drag = {
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag) return;

    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.startX) <= DRAG_THRESHOLD &&
        Math.abs(event.clientY - drag.startY) <= DRAG_THRESHOLD) return;

      drag.moved = true;
      options.onStart?.();

      // 真正开始拖了，才从 right/bottom 定位切到 left/top（坐标不变，所以不会闪）
      const host = options.host();
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      host.style.left = `${drag.left}px`;
      host.style.top = `${drag.top}px`;
    }

    const host = options.host();
    const w = host.offsetWidth;
    const h = host.offsetHeight;
    const x = clamp(event.clientX - drag.dx, EDGE_GAP, window.innerWidth - w - EDGE_GAP);
    const y = clamp(event.clientY - drag.dy, EDGE_GAP, window.innerHeight - h - EDGE_GAP);

    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
  }

  function onPointerUp(): void {
    if (!drag) return;

    const moved = drag.moved;
    drag = null;

    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);

    // 只是点了一下标题栏：什么都没发生，也不需要重新布局（重新布局反而可能把它挪走）
    if (!moved) return;

    options.onEnd();
  }

  handle.addEventListener('pointerdown', onPointerDown);
}
