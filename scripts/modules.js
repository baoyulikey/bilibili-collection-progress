/**
 * 模块清单 —— 构建与测试共用，改顺序只改这里。
 *
 * 每个模块都是一个 IIFE，形如：
 *     (function (BCP) { ... BCP.xxx = {...}; })(__BCP__);
 * 它们共享构建时在外层声明的 __BCP__ 变量，互相通过 BCP.util / BCP.duration 等取值。
 *
 * 为什么不用 ESM + 打包器：这个项目要能被「加载已解压」直接使用（不经过构建也能读懂），
 * 又要兼容 Chromium 88+ 的老内核（QQ 浏览器、360 等），零依赖的拼接最稳。
 * 顺序 = 依赖顺序，后面的模块可以引用前面已经挂上去的命名空间。
 */
module.exports = [
  { file: 'src/core/util.js', namespace: 'util', desc: '工具函数（clamp / 补零 / 安全转数字 / 存储读写）' },
  { file: 'src/core/duration.js', namespace: 'duration', desc: '时长与百分比的解析、格式化' },
  { file: 'src/core/site.js', namespace: 'site', desc: '站点适配层：唯一认识 B 站的地方（改版只改它）' },
  { file: 'src/core/collect.js', namespace: 'collect', desc: '采集编排：数据优先级 + 缓存' },
  { file: 'src/core/progress.js', namespace: 'progress', desc: '进度计算（累计时长口径）' },
  { file: 'src/core/placement.js', namespace: 'placement', desc: '浮层落点：避开选集面板' },
  { file: 'src/ui/styles.js', namespace: 'styles', desc: '卡片的 CSS / HTML 模板' },
  { file: 'src/ui/presenter.js', namespace: 'presenter', desc: '把数据转成界面文案（view-model）' },
  { file: 'src/ui/card.js', namespace: 'card', desc: '右下角悬浮卡片（Shadow DOM + 拖动）' },
  { file: 'src/app.js', namespace: 'app', desc: '编排：状态、主循环、把模块串起来' }
];
