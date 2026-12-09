/**
 * 展示层转换：把「算出来的进度快照」变成「界面上要显示的每一段文案」。
 *
 * 单独抽出来的好处：文案格式（要不要两位小数、倍速怎么标、收起时标题显示什么）
 * 可以脱离 DOM 做单元测试，改样式也不会动到计算逻辑。
 */
(function (BCP) {
  'use strict';

  var clamp = BCP.util.clamp;
  var duration = BCP.duration;

  /** 倍速下限，避免 0 或异常值把「还需」算成无穷大 */
  var MIN_RATE = 0.25;

  /** 倍速文案：「1.5x」，整数倍速不显示多余小数 */
  function formatRate(rate) {
    var r = Math.max(Number(rate) || 1, MIN_RATE);
    return (Math.round(r * 100) / 100) + 'x';
  }

  /**
   * @param {object} stats      progress.compute() 的结果
   * @param {{open:boolean}} options  面板是否展开
   */
  function toViewModel(stats, options) {
    var open = !options || options.open !== false;

    var rate = Math.max(Number(stats.rate) || 1, MIN_RATE);
    var isFullSpeed = Math.abs(rate - 1) <= 0.01;

    var percentText = duration.formatPercent(stats.percent);
    var totalText = duration.formatDuration(stats.total);
    var remainText = duration.formatDuration(stats.remain);
    var watchedText = duration.formatDuration(stats.watched);

    // 「还需多久」= 剩余内容时长 ÷ 当前倍速。
    // 不再给「几点看完」那种时刻：时刻会随着暂停、拖动、倍速变化而不断失效，
    // 而「还要花多久」是用户真正关心的量，暂停时也不会骗人。
    var needText = duration.formatDuration(Math.round(stats.remain / rate));

    var count = stats.count;

    return {
      percent: clamp(stats.percent, 0, 100),
      percentText: percentText,
      /** 进度条宽度，直接给 style.width 用 */
      fillWidth: clamp(stats.percent, 0, 100).toFixed(2) + '%',

      summaryText: '已看 ' + watchedText + ' / 共 ' + totalText,
      episodeText: count ? (stats.index + 1) + ' / ' + count + ' 集' : '-',
      currentText: duration.formatDuration(stats.watchedInCurrent) + ' / ' +
        duration.formatDuration(stats.currentDuration),
      totalText: totalText,
      /**
       * 总时长与已观看只用来拼上面的 summaryText（「已看 A / 共 B」），
       * 不再各自单独成行 —— 进度条上方已经显示过一次，下面重复列会显得啰嗦。
       */
      watchedText: watchedText,
      remainText: remainText,

      /** 按倍速折算后还要花多久 */
      needText: needText,
      /** 1x 时「预计还需」和上面的「剩余时长」是同一个数，重复，整行不展示 */
      showNeed: !isFullSpeed,
      /** 1x 时不啰嗦，直接叫「预计还需」；非 1x 把倍速写进标签，免得用户以为算错 */
      needLabel: isFullSpeed ? '预计还需' : '按 ' + formatRate(rate) + ' 预计',

      /** 收起状态时标题也带上百分比，免得看不到数 */
      titleText: open ? '合集总进度' : '合集 ' + percentText,

      isOpen: open
    };
  }

  BCP.presenter = { toViewModel: toViewModel };
})(__BCP__);
