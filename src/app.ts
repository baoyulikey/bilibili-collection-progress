/**
 * 应用编排：状态、主循环、以及把各层串起来。
 *
 * 这里只做三件事：
 *   1. 决定什么时候重新取数据（首次进入 / SPA 换集 / 数据没建起来时重试）
 *   2. 把 progress 的结果交给 view-model 变成文案，再交给卡片渲染
 *   3. 维护「合集是正序还是倒序」「夜间模式」这类跨模块的小状态
 *
 * 它不认识 Vue：卡片的命令式句柄和 1.9.2 完全一致，所以换渲染层时这个文件不用动。
 */

import { createSite } from './core/site';
import { createCollect } from './core/collect';
import { createProgress } from './core/progress';
import { createLocalStore, readJson, writeJson } from './core/storage';
import { createCard } from './ui/mount';
import { toViewModel } from './ui/view-model';
import type { ProgressModel, StoredPosition } from './types';

const STORAGE_KEYS = { position: 'bcp.pos', order: 'bcp.order' } as const;
const DOM_IDS = { host: 'bcp-host' } as const;

/** 主循环间隔（ms） */
const TICK_INTERVAL = 800;
/** DOM 已就绪时稍等一下，让 B 站自己先渲染 */
const BOOT_DELAY = 300;
/** 前 12 个 tick 每次都重试，之后降频 */
const RETRY_TICKS = 12;
const RETRY_EVERY = 8;
/** 每 6 个 tick 才重新判断夜间模式，省性能 */
const THEME_CHECK_EVERY = 6;
/** 连续这么多个 tick 拿不到数据，就把卡片藏起来 */
const MISS_HIDE_TICKS = 10;
/** 换页后持续重新核对这么多个 tick，等 B 站把新内容渲染完 */
const SETTLE_TICKS = 10;
/** 最多记住多少个合集的正序 / 倒序选择 */
const ORDER_MEMORY = 40;

export interface App {
  start(): void;
  stop(): void;
  /** 立刻尝试建一次模型（测试与排查用） */
  buildModel(): void;
}

export function createApp(): App {
  const store = createLocalStore();
  const site = createSite();
  const collect = createCollect(site);
  const progress = createProgress(site);

  let model: ProgressModel | null = null;
  let ticks = 0;
  let missTicks = 0;
  /** 地址栏刚变过：接下来几个 tick 继续重新取数据，别急着用旧 DOM 定住 */
  let settleTicks = 0;
  let lastHref = location.href;
  let darkState: boolean | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  /* ---------------- 位置 / 顺序的持久化 ---------------- */

  const positionStore = {
    load(): StoredPosition | null {
      const parsed = readJson<unknown>(store, STORAGE_KEYS.position, null);
      if (!parsed || typeof parsed !== 'object') return null;

      const pos = parsed as { left?: unknown; top?: unknown };
      if (typeof pos.left !== 'number' || typeof pos.top !== 'number') return null;
      return { left: pos.left, top: pos.top };
    },
    save(position: StoredPosition): void {
      writeJson(store, STORAGE_KEYS.position, position);
    }
  };

  /**
   * 正序 / 倒序是按「合集」记的（key = season:xxx / pages:xxx）。
   * 用户只要在真碰到倒序合集时点一次，之后这个合集都记得住；
   * 别的合集不受影响，默认仍是正序。
   */
  const orderMap = readJson<Record<string, unknown>>(store, STORAGE_KEYS.order, {});

  function isReversed(key: string): boolean {
    return !!key && orderMap[key] === 1;
  }

  function rememberOrder(key: string, reversed: boolean): void {
    if (!key) return;

    if (reversed) orderMap[key] = 1;
    else delete orderMap[key];

    // localStorage 不是无限的：只留最近的若干个合集
    const keys = Object.keys(orderMap);
    for (const stale of keys.slice(0, Math.max(0, keys.length - ORDER_MEMORY))) {
      delete orderMap[stale];
    }

    writeJson(store, STORAGE_KEYS.order, orderMap);
  }

  /* ---------------- 卡片 ---------------- */

  const card = createCard({
    hostId: DOM_IDS.host,
    positionStore,
    obstacles: collect.obstacles,
    onOrder: toggleOrder
  });

  /** 正序 ⇄ 倒序：只影响「谁排在前面」，不影响任何一集的时长 */
  function toggleOrder(): void {
    if (!model) return;
    model.reversed = !model.reversed;
    rememberOrder(model.key, model.reversed);
    paint();
  }

  /* ---------------- 取数据 ---------------- */

  function buildModel(): void {
    const next = collect.resolve();
    if (!next || next.episodes.length < 2) return;

    const unchanged = model && model.key === next.key &&
      model.title === next.title &&
      model.currentIndex === next.currentIndex &&
      model.episodes.length === next.episodes.length;
    if (unchanged) return;

    next.reversed = isReversed(next.key);
    model = next;
    missTicks = 0;

    card.mount();
    card.setVisible(true);
    paint();
  }

  /* ---------------- 渲染 ---------------- */

  function updateTheme(): void {
    if (darkState !== null && ticks % THEME_CHECK_EVERY !== 0) return;

    const isDark = site.detectDark();
    if (isDark === darkState) return;

    darkState = isDark;
    card.setDark(isDark);
  }

  function paint(): void {
    if (!model || !card.isMounted()) return;

    card.paint(toViewModel(progress.compute(model), model.title));
    updateTheme();
  }

  /* ---------------- 主循环 ---------------- */

  function tick(): void {
    ticks++;

    // B 站是 SPA：换集 / 换页不会刷新页面，只能靠 href 变化来判断
    if (location.href !== lastHref) {
      lastHref = location.href;
      model = null;
      ticks = 0;
      missTicks = 0;
      settleTicks = SETTLE_TICKS;
      collect.invalidate();
      try { buildModel(); } catch { /* 忽略，下个 tick 再试 */ }
      return;
    }

    if (model) {
      // 换页瞬间 DOM / 状态可能还没更新完：旧内容先顶着，随后几个 tick 继续核对。
      // 拿到新标题 / 新分 P 就换掉，避免把上一个视频的模型一直定在卡片上。
      if (settleTicks > 0) {
        settleTicks--;
        try { buildModel(); } catch { /* 忽略 */ }
      }
      paint();
      return;
    }

    missTicks++;
    // 长时间拿不到数据（换到非合集页 / 站点改版导致结构对不上）就把卡片藏掉，
    // 宁可什么都不显示，也不要挂着一张过期的进度在那儿骗人
    if (missTicks === MISS_HIDE_TICKS) card.setVisible(false);

    if (ticks < RETRY_TICKS || ticks % RETRY_EVERY === 0) {
      // 选集列表可能是异步渲染的，模型没建起来就再试
      try { buildModel(); } catch { /* 忽略 */ }
    }
  }

  function start(): void {
    timer = setInterval(() => {
      try { tick(); } catch { /* 绝不打断页面 */ }
    }, TICK_INTERVAL);

    const boot = (): void => {
      try { buildModel(); } catch { /* 忽略 */ }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      setTimeout(boot, BOOT_DELAY);
    }
  }

  function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, buildModel };
}
