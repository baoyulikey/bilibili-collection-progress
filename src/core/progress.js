/**
 * 进度计算。
 *
 * 口径（这是本项目的核心约定，别改错）：
 *   进度 = (当前集之前所有集的完整时长 + 当前集已播放时长) / 合集总时长
 *
 * 它是「我站在整个合集的哪个位置」，不是「我实际完整看过多少」。
 * 所以直接点第 100 集，进度会一次跳到前面那些集的累计时长。
 */
(function (BCP) {
  'use strict';

  var num = BCP.util.num;
  var clamp = BCP.util.clamp;
  var site = BCP.site;

  /** 一集时长与媒体实际时长允许的误差（秒），超过就按比例换算 */
  var DURATION_TOLERANCE = 3;

  /** 没有模型时的空结果，保证调用方不用到处判空 */
  function emptyStats() {
    return {
      total: 0,
      watched: 0,
      remain: 0,
      percent: 0,
      currentDuration: 0,
      watchedInCurrent: 0,
      rate: 1,
      index: 0,
      count: 0
    };
  }

  /**
   * @param {{episodes: Array<{duration:number}>, currentIndex:number}} model
   * @returns 进度快照
   */
  function compute(model) {
    if (!model || !model.episodes || !model.episodes.length) return emptyStats();

    var episodes = model.episodes;
    var index = clamp(model.currentIndex, 0, episodes.length - 1);

    var total = 0;
    var before = 0;
    for (var i = 0; i < episodes.length; i++) {
      var duration = num(episodes[i].duration);
      total += duration;
      if (i < index) before += duration;
    }

    // 播放位置由站点适配层给一个通用快照，这里不碰 DOM，也不认识 B 站的播放器结构
    var media = site.readPlayback();
    var played = media ? media.currentTime : 0;
    var mediaDuration = media && media.duration ? media.duration : 0;
    var currentDuration = num(episodes[index] && episodes[index].duration) || mediaDuration || 0;

    var watchedInCurrent = played;
    if (currentDuration > 0) {
      // 选集列表的时长是整数秒，媒体时长更精确，差得多时按比例换算
      if (mediaDuration > 0 && Math.abs(mediaDuration - currentDuration) > DURATION_TOLERANCE) {
        watchedInCurrent = currentDuration * (played / mediaDuration);
      }
      watchedInCurrent = clamp(watchedInCurrent, 0, currentDuration);
    }

    var watched = Math.min(total, before + watchedInCurrent);

    return {
      total: total,
      watched: watched,
      remain: Math.max(0, total - watched),
      percent: total > 0 ? (watched / total) * 100 : 0,
      currentDuration: currentDuration,
      watchedInCurrent: watchedInCurrent,
      rate: media ? media.rate : 1,
      index: index,
      count: episodes.length
    };
  }

  BCP.progress = {
    compute: compute,
    emptyStats: emptyStats
  };
})(__BCP__);
