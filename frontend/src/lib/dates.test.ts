import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysBetween, monthEnd, monthGrid, presets, weekday, within } from './dates';

describe('календар', () => {
  it('рахує дні й місяці, зокрема через переведення годинника й високосний рік', () => {
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
    expect(monthEnd('2026-12-09')).toBe('2026-12-31');
    expect(daysBetween('2023-07-19', '2023-08-02')).toBe(15);
    expect(daysBetween('2026-11-30', '2026-11-30')).toBe(1);
  });

  it('сітка місяця — 42 дні з понеділка', () => {
    const g = monthGrid('2026-11-30');
    expect(g).toHaveLength(42);
    expect(g[0]).toBe('2026-10-26');
    expect(weekday(g[0])).toBe(0);
    expect(g).toContain('2026-11-30');
  });

  it('готові періоди не виходять за межі', () => {
    expect(presets('recent', '2026-11-30')[4]).toMatchObject({ start: '2026-10-01', end: '2026-10-31' });
    const years = presets('years', '2026-11-30', '2025-01-01', '2025-06-30');
    expect(years.length).toBeGreaterThan(0);
    expect(years.every((p) => within(p.start, '2025-01-01', '2025-06-30') && within(p.end, '2025-01-01', '2025-06-30'))).toBe(true);
    expect(years.map((p) => p.key)).not.toContain('Цей рік');
  });
});
