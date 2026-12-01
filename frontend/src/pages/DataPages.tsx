// Каталог відкритих показників із даними й перелік закритих наборів без значень.
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { byName, fmtDay as fmtDate, locale, nm, serverText, t, ttl } from '../i18n';
import { useAuth } from '../lib/authContext';
import { errorText } from '../lib/messages';
import { blobFetch } from '../lib/download';
import { api } from '../lib/session';

type Dataset = {
  id: string;
  kind: 'OPEN' | 'RESTRICTED';
  title_ua: string;
  title_en?: string | null;
  classification: string;
  licence: string;
  is_synthetic: boolean;
  source_system: string | null;
  country_code: string | null;
  category_code: string | null;
  owner: { name: string } | null;
  indicators: string[];
  current_version_no: number | null;
  updated_at: string | null;
};
type Country = { code: string; name_ua: string; name_en?: string };
type Observations = {
  title_ua: string;
  version_no: number;
  published_at: string;
  licence: string;
  is_synthetic: boolean;
  quality: { score: number; warnings: number } | null;
  source: { document_title?: string; url?: string; methodology?: string };
  items: { country: string; period: { start: string }; value: number | null; note: string | null }[];
};

const fmt = (v: number) => v.toLocaleString(locale(), { maximumFractionDigits: 2 });
// 10 завершених років до поточного (поточний рік ще не має річних значень)
const LAST_TEN_YEARS = Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - 10 + i);

function useCatalog() {
  return useQuery({ queryKey: ['catalog'], queryFn: () => api<Dataset[]>('/catalog/datasets') });
}

/** Каталог (UC-04 AC1, FR-07): відкриті показники з даними або закриті набори. Колишня сторінка «Дані» — тут (S-49). */
export function CatalogPage() {
  const catalog = useCatalog();
  const [params, setParams] = useSearchParams();
  if (catalog.isLoading) return <p>{t('Завантаження…')}</p>;
  if (catalog.error) return <p className="error">{errorText(catalog.error)}</p>;
  const closed = params.get('kind') === 'closed';
  return (
    <section>
      <h1>{t('Каталог даних')}</h1>
      <div className="seg page-seg" role="group" aria-label={t('Які дані показати')}>
        <button type="button" aria-pressed={!closed} onClick={() => setParams({}, { replace: true })}>
          {t('Відкриті показники')}
        </button>
        <button type="button" aria-pressed={closed} onClick={() => setParams({ kind: 'closed' }, { replace: true })}>
          {t('Закриті набори')}
        </button>
      </div>
      {closed ? (
        <ClosedDatasets items={catalog.data!.filter((d) => d.kind === 'RESTRICTED')} />
      ) : (
        <OpenIndicators items={catalog.data!.filter((d) => d.kind === 'OPEN' && d.current_version_no)} />
      )}
    </section>
  );
}

function ClosedDatasets({ items }: { items: Dataset[] }) {
  const { user } = useAuth();
  if (!items.length) return <p>{t('Закритих наборів поки немає.')}</p>;
  return (
    <>
      <p className="hint">{t('Значення видно лише за дозволом на заявку.')}</p>
      <table>
        <thead>
          <tr>
            <th>{t('Набір')}</th>
            <th>{t('Країна')}</th>
            <th>{t('Постачальник')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((d) => (
            <tr key={d.id}>
              <td>
                {ttl(d)}
                {d.is_synthetic && <div className="synthetic">{t('СИНТЕТИЧНІ ДАНІ')}</div>}
              </td>
              <td>{d.country_code}</td>
              <td>{d.owner?.name ?? '—'}</td>
              <td>
                <Link to={`/datasets/${d.id}/lineage`}>{t('Походження')}</Link>
                {user?.role === 'ORG_REPRESENTATIVE' && (
                  <>
                    {' · '}
                    <Link to={`/requests?country=${d.country_code}&category=${d.category_code ?? ''}`}>{t('Подати заявку')}</Link>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function OpenIndicators({ items }: { items: Dataset[] }) {
  const [params, setParams] = useSearchParams();
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Country[]>('/countries') });
  const current = items.find((d) => d.indicators[0] === params.get('indicator')) ?? items[0];
  const obs = useQuery({
    queryKey: ['observations', current?.id],
    queryFn: () => api<Observations>(`/datasets/${current!.id}/observations`),
    enabled: Boolean(current),
    refetchOnWindowFocus: false, // кожен перегляд — запис у журнал
  });
  if (!current) return <p>{t('Відкриті дані ще не імпортовано.')}</p>;

  const years = LAST_TEN_YEARS;
  const cell = new Map<string, { value: number | null; note: string | null }>();
  obs.data?.items.forEach((o) => cell.set(`${o.country}:${o.period.start.slice(0, 4)}`, o));

  return (
    <div className="split">
      <ul className="picker">
        {items.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              aria-pressed={d.id === current.id}
              onClick={() => setParams({ indicator: d.indicators[0] ?? '' }, { replace: true })}
            >
              {ttl(d)}
            </button>
          </li>
        ))}
      </ul>
      <div>
        {obs.isLoading && <p>{t('Завантаження…')}</p>}
        {obs.error && <p className="error">{errorText(obs.error)}</p>}
        {obs.data && (
          <>
            <p className="hint">
              {obs.data.source.document_title} · {serverText(obs.data.licence)} · {t('версія {n} від', { n: obs.data.version_no })}{' '}
              {fmtDate(obs.data.published_at)}
              {obs.data.quality &&
                ` · ${t('якість даних {score} (попереджень: {n})', { score: obs.data.quality.score, n: obs.data.quality.warnings })}`}
              {' · '}
              <Link to={`/indicators/${current.indicators[0]}`}>{t('Про показник')}</Link>
            </p>
            <div className="scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>{t('Країна')}</th>
                    {years.map((y) => (
                      <th key={y}>{y}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...(countries.data ?? [])].sort(byName).map((c) => (
                    <tr key={c.code}>
                      <td>{nm(c)}</td>
                      {years.map((y) => {
                        const v = cell.get(`${c.code}:${y}`);
                        return (
                          <td key={y} className="num" title={v?.note ? t(v.note) : undefined}>
                            {v?.value != null ? fmt(v.value) : <span className="na">{t('н/д')}</span>}
                            {v?.note && '*'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              <button onClick={() => void blobFetch(`/datasets/${current.id}/export?format=csv`)}>{t('Вивантажити CSV')}</button>{' '}
              <button onClick={() => void blobFetch(`/datasets/${current.id}/export?format=json`)}>{t('Вивантажити JSON')}</button>
            </p>
            <p className="hint">{t('«н/д» — джерело не має значення. * — примітка: наведіть курсор.')}</p>
          </>
        )}
      </div>
    </div>
  );
}
