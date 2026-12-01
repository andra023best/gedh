// Контури країн (Natural Earth 1:110m) — один раз і окремим файлом, для глобуса й пласкої карти.
import { geoContains, type GeoPermissibleObjects } from 'd3-geo';
import { feature, merge } from 'topojson-client';
import type { MultiPolygon, Polygon, Topology } from 'topojson-specification';
import { NUM_TO_ISO3 } from './geo';

export type Shape = { id: string; name: string; geo: GeoPermissibleObjects };
export type MapCountry = { code: string; name: string; indicators: number; numeric?: string | null };

type Scale = '110m' | '50m';
const cache: Partial<Record<Scale, Promise<Shape[]>>> = {};

const UKRAINE = '804';
const RUSSIA = '643';
const CRIMEA: [number, number] = [34.1, 45.0]; // Сімферополь

/**
 * Natural Earth малює «фактичний контроль» і відносить Крим до росії. Платформа показує міжнародно визнані кордони
 * (резолюція ГА ООН 68/262): частину з Кримом приєднуємо до контуру України, без лінії між ними (S-57).
 */
export function fixBorders(topo: Topology): Map<string, GeoPermissibleObjects> {
  const out = new Map<string, GeoPermissibleObjects>();
  const list = (topo.objects.countries as unknown as { geometries: (Polygon | MultiPolygon)[] }).geometries;
  const ua = list.find((g) => g.id === UKRAINE);
  const ru = list.find((g) => g.id === RUSSIA);
  if (!ua || ru?.type !== 'MultiPolygon') return out;
  const part = (arcs: number[][]): Polygon => ({ type: 'Polygon', arcs });
  const crimea = ru.arcs.findIndex((arcs) => geoContains(feature(topo, part(arcs)) as never, CRIMEA));
  if (crimea < 0) return out;
  out.set(UKRAINE, merge(topo, [ua, part(ru.arcs[crimea])]) as GeoPermissibleObjects);
  out.set(
    RUSSIA,
    feature(topo, { type: 'MultiPolygon', arcs: ru.arcs.filter((_, i) => i !== crimea) }) as unknown as GeoPermissibleObjects,
  );
  return out;
}

/** 110m — для руху (≈ 6 мс на кадр), 50m — для нерухомого наближення (≈ 50 мс); кожен — окремим файлом. */
export function loadWorld(scale: Scale = '110m'): Promise<Shape[]> {
  const file = scale === '50m' ? import('world-atlas/countries-50m.json') : import('world-atlas/countries-110m.json');
  return (cache[scale] ??= file.then((mod) => {
    const topo = (mod.default ?? mod) as unknown as Topology;
    const fc = feature(topo, topo.objects.countries) as unknown as {
      features: { id?: string; properties: { name: string } }[];
    };
    const fixed = fixBorders(topo);
    return fc.features
      .filter((f) => f.id !== '010') // без Антарктиди
      .map((f, i) => ({
        id: f.id ?? `x${i}`,
        name: f.properties.name,
        geo: fixed.get(f.id ?? '') ?? (f as unknown as GeoPermissibleObjects),
      }));
  }));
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

/** Наближення до країни за її кутовим радіусом (радіани): велику видно майже всю, дуже малу не роздуваємо. */
export function zoomFor(radius: number): number {
  return Math.max(1, Math.min(2.6, 0.42 / Math.max(radius, 0.05)));
}

const TOP = 26; // відступ верхнього краю кулі

/**
 * Куля на полотні w × h: на широкому — майже на всю ширину, видно верхню частину; на вузькому й декоративна — уся.
 * Наближення тримає на місці середину полотна. tilt — на скільки градусів середина полотна вище за центр кулі.
 */
export function globeBox(w: number, h: number, zoom: number, whole = false): { x: number; y: number; r: number; tilt: number } {
  const full = whole || w < 700 || w < h;
  const r = full ? Math.min(w, h) / 2 - 2 : w * 0.46;
  const center = full ? h / 2 : Math.max(h / 2, (TOP / 800) * h + r);
  const off = center - h / 2;
  const tilt = (Math.asin(Math.min(0.85, off / Math.max(r, 1))) * 180) / Math.PI;
  return { x: w / 2, y: h / 2 + off * zoom, r: r * zoom, tilt };
}
