// Пласка карта покриття (UC-04, FR-06): країни з даними — зелені, без даних — сірі; підказка з назвою й кількістю показників.
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { t } from '../i18n';
import { countryName } from '../lib/countryNames';
import { loadWorld, numericIndex, type MapCountry, type Shape } from '../lib/world';

const W = 960;
const H = 470;

export default function WorldMap({
  countries,
  onSelect,
  selected,
}: {
  countries: Record<string, MapCountry>; // лише країни платформи (ISO3)
  onSelect: (iso3: string | null, name: string) => void;
  selected?: string | null;
}) {
  const [shapes, setShapes] = useState<(Shape & { d: string })[] | null>(null);
  const [hover, setHover] = useState<{ iso3: string | null; name: string; x: number; y: number } | null>(null);

  useEffect(() => {
    let alive = true;
    void loadWorld().then((list) => {
      const projection = geoNaturalEarth1().fitSize([W, H], {
        type: 'FeatureCollection',
        features: list.map((s) => s.geo),
      } as never);
      const path = geoPath(projection);
      if (alive) setShapes(list.map((s) => ({ ...s, d: path(s.geo) ?? '' })));
    });
    return () => {
      alive = false;
    };
  }, []);

  const byNum = useMemo(() => numericIndex(countries), [countries]);

  function info(s: Shape) {
    const iso3 = byNum[s.id] ?? null;
    const c = iso3 ? countries[iso3] : undefined;
    return { iso3: c && c.indicators > 0 ? iso3 : null, name: c?.name ?? countryName(s.id, s.name) };
  }

  function move(e: MouseEvent<SVGPathElement>, s: Shape) {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    setHover({ ...info(s), x: e.clientX - box.left, y: e.clientY - box.top });
  }

  if (!shapes) return <p className="hint">{t('Завантаження карти…')}</p>;
  const hovered = hover?.iso3 ? countries[hover.iso3] : undefined;

  return (
    <div className="map-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="world-map" role="img" aria-label={t('Карта покриття даними')}>
        {shapes.map((s) => {
          const i = info(s);
          const cls = ['country', i.iso3 ? 'has-data' : 'no-data', i.iso3 && i.iso3 === selected ? 'selected' : '']
            .filter(Boolean)
            .join(' ');
          return (
            <path
              key={s.id + s.name}
              d={s.d}
              className={cls}
              onMouseMove={(e) => move(e, s)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect(i.iso3, i.name)}
            />
          );
        })}
      </svg>
      {hover && (
        <div className="map-tip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <strong>{hover.name}</strong>
          <div>{hovered ? t('показників: {n}', { n: hovered.indicators }) : t('даних немає')}</div>
        </div>
      )}
    </div>
  );
}
