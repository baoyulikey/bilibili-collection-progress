/**
 * 通用工具函数。
 *
 * 约定：所有模块都以 IIFE 形式挂到共享命名空间 __BCP__ 上，
 * 由 scripts/build.js 按固定顺序拼接成一个文件（扩展与油猴版共用同一份）。
 */
(function (BCP) {
  'use strict';

  /** 把 value 约束在 [min, max] 区间内 */
  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  /** 个位数补零：7 -> "07" */
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /** 安全转数字：非数字一律当 0，避免 NaN 污染后续计算 */
  function toNumber(value) {
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }

  /** 读 localStorage：隐私模式 / 禁用存储时会抛错，这里吞掉 */
  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      /* 写不进去不影响功能，静默失败 */
    }
  }

  BCP.util = {
    clamp: clamp,
    pad2: pad2,
    num: toNumber,
    readStorage: readStorage,
    writeStorage: writeStorage
  };
})(__BCP__);
