/**
 * 入口：单实例守卫 + 启动。
 *
 * 守卫要同时挡住两种重复注入：
 *   · 扩展版与油猴版装在同一个页面上（window.__BCP_CS__ 是隔离世界里的标记）；
 *   · 页面自身的 DOM 标记 data-bcp（扩展的隔离世界与页面共享同一棵 DOM，
 *     但各自有各自的 window，所以两个标记都得有）。
 */

import { createApp } from './app';

declare global {
  interface Window {
    __BCP_CS__?: boolean;
  }
}

function alreadyRunning(): boolean {
  if (window.__BCP_CS__) return true;
  window.__BCP_CS__ = true;

  try {
    if (document.documentElement.getAttribute('data-bcp') === '1') return true;
    document.documentElement.setAttribute('data-bcp', '1');
  } catch {
    /* 极早期执行时 documentElement 可能还不可用，忽略 */
  }
  return false;
}

if (!alreadyRunning()) {
  createApp().start();
}
