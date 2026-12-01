// Карта покриття (UC-04, FR-06): глобус або пласка карта; країни — у висувній панелі праворуч (S-57).
// Наведення на назву повертає глобус, вибір — наближає країну й показує картку з переходом до профілю (крок 5).
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { nm, t, useLang } from '../i18n';
import { errorText } from '../lib/messages';
import { api } from '../lib/session';
import type { MapCountry } from '../lib/world';
import Flag from './Flag';
import Globe from './Globe';
import WorldMap from './WorldMap';

type Country = { code: string; name_ua: string; name_en?: string; iso2?: string | null; iso_numeric?: string | null };
type Coverage = { country: string; indicators: number }[];
type Entry = MapCountry & { iso2?: string | null };

export default function CoverageMap() {
  const lang = useLang();
  const coverage = useQuery({ queryKey: ['coverage'], queryFn: () => api<Coverage>('/coverage') });
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Country[]>('/countries') });
  const [flat, setFlat] = useState(false);
  const [panel, setPanel] = useState(false);
  const [find, setFind] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [empty, setEmpty] = useState<string | null>(null); // країна без даних (EX1)

  const { map, list } = useMemo(() => {
    const byCode = Object.fromEntries((countries.data ?? []).map((c) => [c.code, c]));
    const out: Record<string, Entry> = {};
    for (const c of coverage.data ?? [])
      out[c.country] = {
        code: c.country,
        name: byCode[c.country] ? nm(byCode[c.country]) : c.country,
        indicators: c.indicators,
        numeric: byCode[c.country]?.iso_numeric,
        iso2: byCode[c.country]?.iso2,
      };
    return { map: out, list: Object.values(out).sort((a, b) => a.name.localeCompare(b.name, lang)) };
  }, [coverage.data, countries.data, lang]);

  // клацання будь-де, крім кнопок, панелі й самої карти, повертає весь глобус; Esc — спершу панель, потім вибір
  const active = Boolean(selected || empty);
  useEffect(() => {
    if (!panel && !active) return;
    const back = () => {
      setSelected(null);
      setEmpty(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (panel) setPanel(false);
      else back();
    };
    const away = (e: MouseEvent) => {
      const el = e.target as Element;
      if (active && !el.closest('canvas, .country, button, a, input, .drawer, .country-card')) back();
    };
    window.addEventListener('keydown', esc);
    document.addEventListener('click', away);
    return () => {
      window.removeEventListener('keydown', esc);
      document.removeEventListener('click', away);
    };
  }, [panel, active]);

  if (coverage.error) return <p className="error">{errorText(coverage.error)}</p>;
  if (!coverage.data || !countries.data) return <p className="hint">{t('Завантаження карти…')}</p>;

  function select(code: string | null, name: string) {
    if (code && code === selected) return reset();
    setSelected(code);
    setEmpty(code ? null : name);
  }
  const reset = () => {
    setSelected(null);
    setEmpty(null);
  };
  function choose(code: string) {
    select(code, '');
    // на вузькому екрані панель закриває глобус
    if (window.matchMedia('(max-width: 900px)').matches) setPanel(false);
  }
  const shown = list.filter((c) => c.name.toLowerCase().includes(find.trim().toLowerCase()));
  const card = selected ? map[selected] : null;

  return (
    <div className={`atlas${panel ? ' with-panel' : ''}${flat ? ' flat' : ''}${selected ? ' near' : ''}`}>
      <div className="globe-stage">
        {flat ? (
          <WorldMap countries={map} onSelect={select} selected={hover ?? selected} />
        ) : (
          <Globe countries={map} onSelect={select} onClear={reset} focus={hover} selected={selected} />
        )}
      </div>
      <div className="atlas-head">
        <h1>{t('Карта покриття')}</h1>
        <div className="globe-tools">
          <div className="seg" role="group" aria-label={t('Вигляд карти')}>
            <button type="button" aria-pressed={!flat} onClick={() => setFlat(false)}>
              {t('Глобус')}
            </button>
            <button type="button" aria-pressed={flat} onClick={() => setFlat(true)}>
              {t('Пласка карта')}
            </button>
          </div>
          <button type="button" aria-expanded={panel} aria-controls="countries" onClick={() => setPanel(!panel)}>
            {t('Країни: {n}', { n: list.length })}
          </button>
        </div>
      </div>
      <p className="map-legend">
        <span className="swatch has-data" /> {t('є дані')} <span className="swatch no-data" /> {t('немає даних')}
      </p>
      {(card || empty) && (
        <div className="country-card" role="status">
          {card && <Flag iso2={card.iso2} />}
          <div>
            <b>{card?.name ?? empty}</b>
            <small>{card ? t('показників: {n}', { n: card.indicators }) : t('На платформі даних немає.')}</small>
          </div>
          {card && (
            <Link className="btn primary" to={`/countries/${card.code}`}>
              {t('Відкрити профіль')}
            </Link>
          )}
        </div>
      )}

      <aside id="countries" className={panel ? 'drawer open' : 'drawer'} inert={!panel} aria-label={t('Країни з даними')}>
        <header>
          <h2>{t('Країни')}</h2>
          <button type="button" onClick={() => setPanel(false)}>
            {t('Закрити')}
          </button>
        </header>
        <input
          type="search"
          className="find"
          value={find}
          placeholder={t('Пошук')}
          aria-label={t('Пошук')}
          onChange={(e) => setFind(e.target.value)}
        />
        <ul className="country-list" onMouseLeave={() => setHover(null)}>
          {shown.map((c) => (
            <li key={c.code}>
              <button
                type="button"
                aria-pressed={selected === c.code}
                onMouseEnter={() => setHover(c.code)}
                onFocus={() => setHover(c.code)}
                onBlur={() => setHover(null)}
                onClick={() => choose(c.code)}
              >
                <Flag iso2={c.iso2} />
                <span>{c.name}</span>
                <small>{t('показників: {n}', { n: c.indicators })}</small>
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="hint">{t('Нічого не знайдено.')}</li>}
        </ul>
      </aside>
    </div>
  );
}
