/**
 * 通用工具函数。
 *
 * 这里只放「无状态、无副作用」的小工具。
 * 存储读写单独放在 storage.ts —— 它会碰浏览器 API，
 * 和小工具混在一起会让「纯函数」这一层不再纯。
 */

/** 把 value 约束在 [min, max] 区间内 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** 个位数补零：7 -> "07" */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 安全转数字：非数字一律当 0，避免 NaN 污染后续计算 */
export function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
