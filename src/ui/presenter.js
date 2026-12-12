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
   */
  function toViewModel(stats) {
    var rate = Math.max(Number(stats.rate) || 1, MIN_RATE);
    var isFullSpeed = Math.abs(rate - 1) <= 0.01;

    var percentText = duration.formatPercent(stats.percent);
    var totalText = duration.formatDuration(stats.total);
    var remainText = duration.formatDuration(stats.remain);
    var watchedText = duration.formatDuration(stats.watched);

    // 本集还剩多少内容（秒）。currentDuration 可能因为数据缺失是 0，
    // 这时两个值都当 0 处理，别算出负数。
    var remainInCurrent = Math.max(0, (Number(stats.currentDuration) || 0) - (Number(stats.watchedInCurrent) || 0));

    // 「还要花多久」一律是「剩余内容时长 ÷ 当前倍速」，两行同一个口径：
    //   本集剩余时长     = 本集剩余内容 ÷ 倍速
    //   当前合集预计时间 = 整合集剩余内容 ÷ 倍速
    // 不再给「几点看完」那种时刻：时刻会随着暂停、拖动、倍速变化而不断失效，
    // 而「还要花多久」是用户真正关心的量，暂停时也不会骗人。
    var episodeRemainText = duration.formatDuration(Math.round(remainInCurrent / rate));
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
      /**
       * 本集剩余：按当前倍速折算后的「实际还要看多久」。
       * 只在非 1x 时展示 —— 1x 下它等于内容剩余，和「合集剩余时长」那一族重复，
       * 卡片会退回最简的 3 行。
       */
      episodeRemainText: episodeRemainText,
      showEpisodeRemain: !isFullSpeed,

      /** 当前倍速文案，例如「1.5x」；1x 时整行不展示（与常识重复，且下列预计行也一起收起） */
      rateText: formatRate(rate),
      showRate: !isFullSpeed,

      /**
       * 当前合集预计时间 = 剩下的内容按当前倍速播放，实际还要坐在屏幕前多久。
       * 1x 时它与「合集剩余时长」是同一个数，整行不展示。
       */
      needText: needText,
      showNeed: !isFullSpeed,

      /** 合集顺序按钮：显示当前口径，点一下切换 */
      reversed: !!stats.reversed,
      orderText: stats.reversed ? '倒序' : '正序'
    };
  }

  BCP.presenter = { toViewModel: toViewModel };
})(__BCP__);
