/**
 * 进度计算。
 *
 * 口径（这是本项目的核心约定，别改错）：
 *   进度 = (当前集之前所有集的完整时长 + 当前集已播放时长) / 合集总时长
 *
 * 它是「我站在整个合集的哪个位置」，不是「我实际完整看过多少」。
 * 所以直接点第 100 集，进度会一次跳到前面那些集的累计时长。
 *
 * 倒序合集：有些合集的列表是「最新的排在前面」，数据数组本身也是倒着排的。
 * 这种情况下 model.reversed = true，按数组反过来的时间顺序算 ——
 * 否则第 1 集会被当成最后一集，进度直接跳到 90% 以上。
 */

import { clamp, toNumber } from './util';
import type { ProgressModel, ProgressStats } from '../types';
import type { Site } from './site';

/** 一集时长与媒体实际时长允许的误差（秒），超过就按比例换算 */
const DURATION_TOLERANCE = 3;

/** 没有模型时的空结果，保证调用方不用到处判空 */
export function emptyStats(): ProgressStats {
  return {
    total: 0,
    watched: 0,
    remain: 0,
    percent: 0,
    currentDuration: 0,
    watchedInCurrent: 0,
    rate: 1,
    index: 0,
    count: 0,
    reversed: false
  };
}

export interface Progress {
  /** @param model 采集层的输出；index 是「时间顺序」上的位置，不是数组下标 */
  compute(model: ProgressModel | null): ProgressStats;
  emptyStats(): ProgressStats;
}

export function createProgress(site: Site): Progress {
  function compute(model: ProgressModel | null): ProgressStats {
    if (!model || !model.episodes.length) return emptyStats();

    const { episodes } = model;
    const count = episodes.length;
    const reversed = !!model.reversed;

    // raw = 数组下标（DOM / 接口给的位置）；index = 时间顺序上的位置
    const raw = clamp(model.currentIndex, 0, count - 1);
    const index = reversed ? count - 1 - raw : raw;

    let total = 0;
    let before = 0;
    for (let i = 0; i < count; i++) {
      const duration = toNumber(episodes[i]?.duration);
      total += duration;
      const position = reversed ? count - 1 - i : i;
      if (position < index) before += duration;
    }

    // 播放位置由站点适配层给一个通用快照，这里不碰 DOM，也不认识 B 站的播放器结构
    const media = site.readPlayback();
    const played = media ? media.currentTime : 0;
    const mediaDuration = media?.duration || 0;
    const currentDuration = toNumber(episodes[raw]?.duration) || mediaDuration || 0;

    let watchedInCurrent = played;
    if (currentDuration > 0) {
      // 选集列表的时长是整数秒，媒体时长更精确，差得多时按比例换算
      if (mediaDuration > 0 && Math.abs(mediaDuration - currentDuration) > DURATION_TOLERANCE) {
        watchedInCurrent = currentDuration * (played / mediaDuration);
      }
      watchedInCurrent = clamp(watchedInCurrent, 0, currentDuration);
    }

    const watched = Math.min(total, before + watchedInCurrent);

    return {
      total,
      watched,
      remain: Math.max(0, total - watched),
      percent: total > 0 ? (watched / total) * 100 : 0,
      currentDuration,
      watchedInCurrent,
      rate: media ? media.rate : 1,
      index,
      count,
      reversed
    };
  }

  return { compute, emptyStats };
}
