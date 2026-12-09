/**
 * 时间与百分比的解析、格式化。
 */
(function (BCP) {
  'use strict';

  var clamp = BCP.util.clamp;
  var num = BCP.util.num;
  var pad2 = BCP.util.pad2;

  /** 匹配 "12:34" 或 "1:02:03" */
  var DURATION_RE = /(\d{1,3}(?::\d{1,2}){1,2})/;

  /**
   * 从任意文本里抠出一个时长，返回秒数。
   * "04:15" -> 255、"1:02:03" -> 3723、解析不到 -> 0
   */
  function parseDuration(text) {
    if (!text) return 0;
    var matched = String(text).match(DURATION_RE);
    if (!matched) return 0;

    var parts = matched[1].split(':').map(Number);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  }

  /** 秒数 -> "mm:ss"，超过一小时 -> "h:mm:ss" */
  function formatDuration(seconds) {
    var total = Math.max(0, Math.round(num(seconds)));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return h > 0 ? h + ':' + pad2(m) + ':' + pad2(s) : pad2(m) + ':' + pad2(s);
  }

  /**
   * 百分比文案：小于 10% 时保留两位小数（0.03% 不会被显示成 0.0%），
   * 其余保留一位。
   */
  function formatPercent(percent) {
    var p = clamp(percent, 0, 100);
    return (p > 0 && p < 10 ? p.toFixed(2) : p.toFixed(1)) + '%';
  }

  BCP.duration = {
    parseDuration: parseDuration,
    formatDuration: formatDuration,
    formatPercent: formatPercent
  };
})(__BCP__);
