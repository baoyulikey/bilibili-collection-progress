import { describe, expect, it } from 'vitest';

import { formatDuration, formatPercent, parseDuration } from '../../src/core/duration';

describe('parseDuration', () => {
  it('各种页面文案都能抠出秒数', () => {
    expect(parseDuration('04:15')).toBe(255);
    expect(parseDuration('1:02:03')).toBe(3723);
    expect(parseDuration('时长 12:30')).toBe(750);
    expect(parseDuration('00:07')).toBe(7);
  });

  it('解析不到时返回 0，不返回 NaN', () => {
    expect(parseDuration('')).toBe(0);
    expect(parseDuration(null)).toBe(0);
    expect(parseDuration(undefined)).toBe(0);
    expect(parseDuration('正在加载')).toBe(0);
    expect(parseDuration('12')).toBe(0);
  });
});

describe('formatDuration', () => {
  it('一小时以内 mm:ss，超过一小时 h:mm:ss', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(75)).toBe('01:15');
    expect(formatDuration(1250)).toBe('20:50');
    expect(formatDuration(3723)).toBe('1:02:03');
  });

  it('负数和小数都收敛到合理值', () => {
    expect(formatDuration(-5)).toBe('00:00');
    expect(formatDuration(190.6)).toBe('03:11');
    expect(formatDuration(Number.NaN)).toBe('00:00');
  });
});

describe('formatPercent', () => {
  it('小于 10% 保留两位，避免显示成 0.0%', () => {
    expect(formatPercent(0)).toBe('0.0%');
    expect(formatPercent(0.03)).toBe('0.03%');
    expect(formatPercent(7.3312)).toBe('7.33%');
    expect(formatPercent(15.3)).toBe('15.3%');
    expect(formatPercent(100)).toBe('100.0%');
  });

  it('越界值被夹到 0~100', () => {
    expect(formatPercent(-3)).toBe('0.0%');
    expect(formatPercent(120)).toBe('100.0%');
  });
});
