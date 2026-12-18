/**
 * 跨模块共享的类型。
 *
 * 这里只放「几个模块都要认」的结构，不放任何实现。
 * 命名口径（别改名，测试与文档都按这套写）：
 *   model   —— 采集层输出的「合集里有哪些集」
 *   stats   —— 计算层输出的「进度快照」
 *   vm      —— 展示层输出的「每一段文案」
 *   rect    —— 视口坐标里的矩形（right / bottom 是边，不是宽高）
 *   box     —— 位置 + 尺寸（宽高）
 */

/** 一集。duration 单位是秒；DOM 兜底时 cid 拿不到，记 0。 */
export interface Episode {
  cid: number;
  duration: number;
  title: string;
}

export type ModelSource = 'state' | 'dom';

/** 采集层输出：与站点无关的通用模型 */
export interface ProgressModel {
  episodes: Episode[];
  currentIndex: number;
  /** 这份进度属于谁的名字：多 P 是这条视频的标题，合集是合集标题（DOM 兜底尽量读） */
  title: string;
  /** 顺序记忆的 key：'season:xxx' / 'pages:BVxxx' / 'dom:pathname' */
  key: string;
  source: ModelSource;
  /** 合集列表本身是倒序排列（最新的在前）；由 app 按用户选择填进来 */
  reversed?: boolean;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 卡片要避开的东西，weight 越大越不能压 */
export interface Obstacle extends Rect {
  weight: number;
}

export interface Size {
  width: number;
  height: number;
}

/** 卡片当前盒子：位置 + 尺寸 */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 播放器快照：当前时间、媒体时长、倍速 */
export interface Playback {
  currentTime: number;
  duration: number;
  rate: number;
}

/** 计算层输出：整个合集的进度快照 */
export interface ProgressStats {
  total: number;
  watched: number;
  remain: number;
  percent: number;
  /** 当前集的内容时长（秒） */
  currentDuration: number;
  /** 当前集已看内容（秒） */
  watchedInCurrent: number;
  rate: number;
  /** 时间顺序上的位置（不是数组下标） */
  index: number;
  count: number;
  reversed: boolean;
}

/** 展示层输出：界面上要显示的每一段文案 */
export interface CardViewModel {
  /** 卡片标题：当前这一栏（视频 / 合集）的名字，读不到时用默认文案 */
  title: string;
  percent: number;
  /** '79.6%' */
  percentText: string;
  /** '79.6'，大字与 % 号分开排版 */
  percentNumber: string;
  /** '79.60%'，直接给进度条的 width */
  fillWidth: string;
  /** '已看 03:11 / 共 20:50' */
  summaryText: string;
  /** '3 / 25 集' */
  episodeText: string;
  /** '03:11 / 04:15' */
  currentText: string;
  totalText: string;
  watchedText: string;
  /** 内容口径：本集还剩多少内容 */
  episodeRemainText: string;
  /** 内容口径：整个合集还剩多少内容 */
  remainText: string;
  /** '1.0x' / '1.5x'，任何情况都显示 */
  rateText: string;
  episodePredictText: string;
  collectionPredictText: string;
  episodePredictLabel: string;
  collectionPredictLabel: string;
  /** 非 1x 才为 true：两行「按 x 预计」与倍速行一起标蓝 */
  showPredict: boolean;
  reversed: boolean;
  orderText: string;
}

/** 拖动后记住的位置 */
export interface StoredPosition {
  left: number;
  top: number;
}
