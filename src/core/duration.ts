/**
 * 时间与百分比的解析、格式化。
 *
 * 全部是纯函数：喂字符串 / 数字，出字符串 / 数字，不碰 DOM。
 */

import { clamp, pad2, toNumber } from './util';

/** 匹配 "12:34" 或 "1:02:03" */
const DURATION_RE = /(\d{1,3}(?::\d{1,2}){1,2})/;

/**
 * 从任意文本里抠出一个时长，返回秒数。
 * "04:15" -> 255、"1:02:03" -> 3723、解析不到 -> 0
 */
export function parseDuration(text: unknown): number {
  if (!text) return 0;

  const matched = String(text).match(DURATION_RE);
  if (!matched) return 0;

  const parts = (matched[1] ?? '').split(':').map(Number);
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  const c = parts[2] ?? 0;
  if (parts.length === 3) return a * 3600 + b * 60 + c;
  if (parts.length === 2) return a * 60 + b;
  return 0;
}

/** 秒数 -> "mm:ss"，超过一小时 -> "h:mm:ss" */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(toNumber(seconds)));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

/**
 * 百分比文案：小于 10% 时保留两位小数（0.03% 不会被显示成 0.0%），
 * 其余保留一位。
 */
export function formatPercent(percent: number): string {
  const p = clamp(percent, 0, 100);
  return `${(p > 0 && p < 10 ? p.toFixed(2) : p.toFixed(1))}%`;
}
