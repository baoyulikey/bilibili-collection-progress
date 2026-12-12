/**
 * 事件隔断。
 *
 * 卡片是 fixed 浮在推荐列表 / 视频上面的一块独立元素，事件却不认「浮在上面」，
 * 会一路冒到 document，被 B 站挂在页面上的委托监听接住 —— 表现就是
 * 「我点了一下卡片，页面跳到推荐视频去了」。
 *
 * 这里把冒泡截住就行，完全不需要处理 B 站自己的任何逻辑。
 * 之所以不用模板里的 .stop 修饰符：五类事件各写一遍，反而看不清「整块卡片都要隔断」这个意图。
 */

const SHIELDED_EVENTS = ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu'] as const;

export function shieldEvents(target: Element): void {
  for (const type of SHIELDED_EVENTS) {
    target.addEventListener(type, (event) => event.stopPropagation(), false);
  }
}
