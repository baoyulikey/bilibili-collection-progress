/**
 * 把 Vue 组件挂进 Shadow DOM，并向 app 暴露一个**命令式句柄**。
 *
 * 这个文件是整个迁移的接缝：
 *   外面（app.ts）看到的仍然是 mount / paint / setOpen / setDark / setVisible …
 *   —— 和 1.9.2 手写 DOM 版一模一样，所以主循环一行都不用改；
 *   里面（Card.vue）才是声明式渲染。
 *
 * 为什么不把「位置」也交给 Vue：
 *   宿主容器的 left/top 每帧都在改，拖动中一旦触发重渲染，量到的矩形会比指针慢一帧。
 *   这里的分工是：Vue 管卡片里面长什么样，命令式管卡片待在哪里。
 *
 * 挂载顺序也讲究：先建宿主 → 建 shadow → 塞样式 → 挂 Vue（初始渲染是同步的）
 * → 接事件隔断与拖动 → 最后算一次落点。
 */

import { createApp, defineComponent, h, ref, shallowRef, watch, type App } from 'vue';

import Card from './Card.vue';
import cardCss from './card.css?inline';
import { emptyViewModel } from './view-model';
import { shieldEvents } from './shield';
import { useDrag } from './useDrag';
import { usePlacement } from './usePlacement';

import type { CardViewModel, Obstacle, StoredPosition } from '../types';

/** 默认锚点：右下角 */
const ANCHOR_RIGHT = 20;
const ANCHOR_BOTTOM = 20;

/** 宿主容器的层级：压过 B 站自己的浮层，但不至于高到离谱 */
const HOST_Z_INDEX = 2147483000;

export interface CardOptions {
  /** 挂载点 id，默认 bcp-host */
  hostId: string;
  /** 拖动位置的持久化 */
  positionStore: {
    load(): StoredPosition | null;
    save(position: StoredPosition): void;
  };
  /** 要避开的矩形（选集面板 / 播放器） */
  obstacles?: () => Obstacle[];
  /** 展开 / 收起回调（当前没有外部消费者，留给以后接设置面板） */
  onToggle?: (open: boolean) => void;
  /** 点「正序 / 倒序」按钮 */
  onOrder?: () => void;
}

/** 对外句柄：保持 1.9.2 的形状，app.ts 不需要知道 Vue 的存在 */
export interface CardHandle {
  mount(): void;
  paint(vm: CardViewModel): void;
  layout(): void;
  setOpen(open: boolean): void;
  setDark(dark: boolean): void;
  setVisible(visible: boolean): void;
  isMounted(): boolean;
  isOpen(): boolean;
  isClosed(): boolean;
}

export function createCard(options: CardOptions): CardHandle {
  const vm = shallowRef<CardViewModel>(emptyViewModel());
  const open = ref(false);        // 默认收起（只收内容区）
  const dark = ref(false);
  const closed = ref(false);      // 用户点了 ×：本次页面彻底不再出现

  let host: HTMLElement | null = null;
  let shadow: ShadowRoot | null = null;
  let app: App | null = null;
  let visible = true;
  let dragging = false;           // 拖动中：绝对不要动它

  const placement = usePlacement({
    host: () => host,
    obstacles: () => (options.obstacles ? options.obstacles() : []),
    isDragging: () => dragging,
    isHidden: () => closed.value || !visible
  });

  /* ---------------- 组件根：只做「读写这几个 ref」 ---------------- */

  const Root = defineComponent({
    name: 'BcpCardRoot',
    setup() {
      return () =>
        h(Card, {
          vm: vm.value,
          open: open.value,
          dark: dark.value,
          onToggle: toggle,
          onClose: close,
          onOrder: () => options.onOrder?.()
        });
    }
  });

  /* ---------------- 展开 / 收起 / 关闭 ---------------- */

  function toggle(): void {
    const next = !open.value;
    open.value = next;
    options.onToggle?.(next);
    // 高度变了，等这一帧更新完再重新算落点（watch 里已经排了，这里只是让意图明确）
    placement.schedule();
  }

  /**
   * 点 × 之后的关闭：只是本次页面内隐藏。
   * **不写 localStorage** —— 用户的要求是「只有刷新页面它才重新出现」，
   * 一旦持久化，下次打开 B 站也见不到卡片了，那才是真找不回来。
   */
  function close(): void {
    if (closed.value) return;
    closed.value = true;
    applyVisibility();
  }

  function applyVisibility(): void {
    if (!host) return;
    host.style.display = visible && !closed.value ? '' : 'none';
  }

  /* ---------------- 挂载 ---------------- */

  function mount(): void {
    if (host && host.isConnected) {
      placement.layout();
      return;
    }

    host = document.createElement('div');
    host.id = options.hostId;
    // 宿主只有 pointer-events:none 才对：它是一块透明的固定定位区域，
    // 命中测试只发生在卡片本体上。卡片本体自己带 pointer-events:auto，
    // 所以点卡片不会穿透到底下的推荐列表。
    host.style.cssText = `position:fixed;z-index:${HOST_Z_INDEX};pointer-events:none;` +
      `right:${ANCHOR_RIGHT}px;bottom:${ANCHOR_BOTTOM}px;`;

    // 用户拖过：恢复位置，且从此不再自动避让
    const saved = options.positionStore.load();
    if (saved) {
      placement.markManual();
      host.style.right = 'auto';
      host.style.bottom = 'auto';
      host.style.left = `${saved.left}px`;
      host.style.top = `${saved.top}px`;
    }

    shadow = host.attachShadow({ mode: 'open' });

    // 样式只活在 shadow 里 —— 绝不进 document.head，这是「只插一个宿主」的底线
    const styleEl = document.createElement('style');
    styleEl.textContent = cardCss;
    shadow.appendChild(styleEl);

    const appEl = document.createElement('div');
    appEl.id = 'bcp-app';
    shadow.appendChild(appEl);

    (document.body || document.documentElement).appendChild(host);

    app = createApp(Root);
    app.mount(appEl);                       // 初始渲染是同步的，下面就能取到 #card

    const cardEl = shadow.getElementById('card');
    if (cardEl) shieldEvents(cardEl);

    const handle = shadow.getElementById('hd');
    if (handle) {
      useDrag(handle, {
        host: () => host as HTMLElement,
        onStart: () => { dragging = true; },
        onEnd: () => {
          dragging = false;
          // 拖过 = 位置归用户。这里**绝不能**再走避让分支，
          // 否则「放到播放器上 → 松手 → 被扔到角落」的瞬移就会回来。
          placement.markManual();
          placement.clampIntoView();

          const rect = (host as HTMLElement).getBoundingClientRect();
          options.positionStore.save({ left: Math.round(rect.left), top: Math.round(rect.top) });
        }
      });
    }

    // 只有「会改变卡片尺寸」的变化才需要重新量落点：展开 / 收起、以及非 1x 时多出两行。
    // 文字数字每 800ms 都在变，但宽度高度不变 —— 不能每次 paint 都强制量一遍页面布局，
    // 在几万个节点的长页面上那是白白的持续开销。
    watch([open, () => vm.value.showPredict], () => placement.schedule(), { flush: 'post' });
    watch(closed, applyVisibility);

    window.addEventListener('resize', () => placement.schedule());

    applyVisibility();
    placement.layout();
  }

  /* ---------------- 对外接口 ---------------- */

  function paint(next: CardViewModel): void {
    // 内容完全没变就别触发整棵卡片重渲染（暂停 / 静止时数字本来就不动）
    const prev = vm.value;
    let same = true;
    for (const key of Object.keys(next) as Array<keyof CardViewModel>) {
      if (prev[key] !== next[key]) { same = false; break; }
    }
    if (same) return;
    vm.value = next;
  }

  return {
    mount,
    paint,
    layout: () => placement.layout(),
    setOpen(next: boolean) {
      if (next === open.value) return;
      open.value = next;
      options.onToggle?.(next);
    },
    setDark(next: boolean) {
      dark.value = !!next;
    },
    setVisible(next: boolean) {
      visible = !!next;
      applyVisibility();
    },
    isMounted: () => !!(host && host.isConnected && shadow && shadow.getElementById('card')),
    isOpen: () => open.value,
    isClosed: () => closed.value
  };
}
