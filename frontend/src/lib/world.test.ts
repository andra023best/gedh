// Кордони: Крим — Україна (резолюція ГА ООН 68/262), інші країни не зачеплено.
import { geoArea, geoContains } from 'd3-geo';
import { describe, expect, it } from 'vitest';
import { globeBox, loadWorld } from './world';

describe('контури країн', () => {
  it.each(['110m', '50m'] as const)('Крим і Донбас — у контурі України й лише в ньому (%s)', async (scale) => {
    const shapes = await loadWorld(scale);
    const at = (p: [number, number]) => shapes.filter((s) => geoContains(s.geo as never, p)).map((s) => s.id);
    for (const p of [
      [34.1, 45.0], // Сімферополь
      [36.2, 45.3], // Керч
      [33.6, 45.3], // Євпаторія
      [37.8, 48.0], // Донецьк
      [39.3, 48.6], // Луганськ
      [30.5, 50.4], // Київ
    ] as [number, number][])
      expect(at(p), String(p)).toEqual(['804']);
    expect(at([37.6, 55.7])).toEqual(['643']); // москва
    expect(at([39.0, 45.0])).toEqual(['643']); // Краснодар: лишився на місці
  });

  it.each(['110m', '50m'] as const)('контур України — країна, а не «вся куля без неї» (%s)', async (scale) => {
    const ua = (await loadWorld(scale)).find((s) => s.id === '804');
    const km2 = geoArea(ua!.geo as never) * 6371 ** 2;
    expect(km2).toBeGreaterThan(560_000);
    expect(km2).toBeLessThan(640_000);
  });
});

describe('розміри глобуса', () => {
  it('широке полотно: майже на всю ширину, верх видно, низ за краєм', () => {
    const g = globeBox(1600, 900, 1);
    expect(g.r * 2).toBeGreaterThan(1400);
    expect(g.y - g.r).toBeGreaterThan(0);
    expect(g.y + g.r).toBeGreaterThan(900);
    expect(g.tilt).toBeGreaterThan(15);
  });
  it('вузьке полотно й декоративний — уся куля; наближення не зсуває середину', () => {
    expect(globeBox(360, 600, 1)).toMatchObject({ x: 180, y: 300, r: 178, tilt: 0 });
    const a = globeBox(1600, 900, 1);
    const b = globeBox(1600, 900, 2);
    expect((b.y - 450) / b.r).toBeCloseTo((a.y - 450) / a.r, 6);
  });
});
