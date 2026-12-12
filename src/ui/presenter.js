/**
 * 展示层转换：把「算出来的进度快照」变成「界面上要显示的每一段文案」。
 *
 * 单独抽出来的好处：文案格式（要不要两位小数、倍速怎么标、收起时标题显示什么）
 * 可以脱离 DOM 做单元测试，改样式也不会动到计算逻辑。
 *
 * 明细区一共 7 行，分两组，口径别混：
 *   内容口径（一直在）  当前集数 / 本集进度 / 本集剩余时长 / 合集剩余时长 / 当前倍速
 *   折算口径（非 1x 才有）本集剩余按 1.5x 预计 / 合集剩余按 1.5x 预计
 * 前一组回答「还剩多少内容」，后一组回答「按现在这个倍速，我还要坐多久」。
 */
(function (BCP) {
  'use strict';

  var clamp = BCP.util.clamp;
  var duration = BCP.duration;

  /** 倍速下限，避免 0 或异常值把「预计」算成无穷大 */
  var MIN_RATE = 0.25;

  /**
   * 倍速文案：「1.5x」「1.0x」。
   * 整数倍速补一位小数（1 → 1.0x），这样「当前倍速」这一行能一眼看出是不是正常倍速。
   */
  function formatRate(rate) {
    var r = Math.round(Math.max(Number(rate) || 1, MIN_RATE) * 100) / 100;
    return (r % 1 === 0 ? r.toFixed(1) : String(r)) + 'x';
  }

  /**
   * @param {object} stats      progress.compute() 的结果
   */
  function toViewModel(stats) {
    var rate = Math.max(Number(stats.rate) || 1, MIN_RATE);
    var isFullSpeed = Math.abs(rate - 1) <= 0.01;
    var rateText = formatRate(rate);

    var percentText = duration.formatPercent(stats.percent);
    var totalText = duration.formatDuration(stats.total);
    var remainText = duration.formatDuration(stats.remain);
    var watchedText = duration.formatDuration(stats.watched);

    // 本集还剩多少内容（秒）。currentDuration 可能因为数据缺失是 0，
    // 这时两个值都当 0 处理，别算出负数。
    var remainInCurrent = Math.max(0, (Number(stats.currentDuration) || 0) - (Number(stats.watchedInCurrent) || 0));

    // 折算口径 = 剩余内容 ÷ 当前倍速，也就是「你实际还要坐在屏幕前多久」。
    // 不给「几点看完」那种时刻：时刻会随着暂停、拖动、倍速变化而立刻失效。
    var episodePredictText = duration.formatDuration(Math.round(remainInCurrent / rate));
    var collectionPredictText = duration.formatDuration(Math.round(stats.remain / rate));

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

      /** 内容口径：本集还剩多少内容（不折算，倍数由下面的「当前倍速」另行给出） */
      episodeRemainText: duration.formatDuration(remainInCurrent),
      /** 内容口径：整个合集还剩多少内容 */
      remainText: remainText,

      /** 当前倍速，**任何情况都显示** —— 连 1x 也写出来，用户才能确认自己是不是正常倍速 */
      rateText: rateText,

      /**
       * 折算口径：按当前倍速实际还要多久。只有非 1x 才有增量信息
       * （1x 下两个数与「本集剩余时长 / 合集剩余时长」完全相同），所以整组两行一起收起。
       *
       * 标签里保留「剩余」二字：它跟上面的「本集剩余时长 / 合集剩余时长」是同一份剩余量，
       * 只是换算成了「按这个倍速我还要坐多久」。少了这两个字，容易被读成「整集 / 整个合集」。
       */
      episodePredictText: episodePredictText,
      collectionPredictText: collectionPredictText,
      episodePredictLabel: '本集剩余按 ' + rateText + ' 预计',
      collectionPredictLabel: '合集剩余按 ' + rateText + ' 预计',
      showPredict: !isFullSpeed,

      /** 合集顺序按钮：显示当前口径，点一下切换 */
      reversed: !!stats.reversed,
      orderText: stats.reversed ? '倒序' : '正序'
    };
  }

  BCP.presenter = { toViewModel: toViewModel };
})(__BCP__);
