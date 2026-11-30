// Контури країн (Natural Earth 1:110m) — один раз і окремим файлом, для глобуса й пласкої карти.
import { feature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import type { GeoPermissibleObjects } from 'd3-geo';
import { NUM_TO_ISO3 } from './geo';

export type Shape = { id: string; name: string; geo: GeoPermissibleObjects };
export type MapCountry = { code: string; name: string; indicators: number; numeric?: string | null };

let cache: Promise<Shape[]> | null = null;

export function loadWorld(): Promise<Shape[]> {
  cache ??= import('world-atlas/countries-110m.json').then((mod) => {
    const topo = (mod.default ?? mod) as unknown as Topology;
    const fc = feature(topo, topo.objects.countries) as unknown as {
      features: { id?: string; properties: { name: string } }[];
    };
    return fc.features
      .filter((f) => f.id !== '010') // без Антарктиди
      .map((f, i) => ({ id: f.id ?? `x${i}`, name: f.properties.name, geo: f as unknown as GeoPermissibleObjects }));
  });
  return cache;
}

/** Числовий код контуру → ISO3: з довідника країн (нові країни, UC-20 AC2), інакше — вбудована таблиця. */
export function numericIndex(countries: Record<string, MapCountry>): Record<string, string> {
  const out: Record<string, string> = { ...NUM_TO_ISO3 };
  for (const c of Object.values(countries)) if (c.numeric) out[c.numeric] = c.code;
  return out;
}

/** Найкоротший поворот від кута a до кута b (градуси), щоб глобус не робив зайвого оберту. */
export function shortestTurn(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}
