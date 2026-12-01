// Походження набору (FR-33, DG-16): першоджерело → імпорт / завантаження → перевірка якості → версія →
// дозволи → вивантаження. Чужі дозволи й вивантаження бачать лише DG-офіцер і організація-власник.
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { fmtDay as d, fmtTime as dt, serverText, t, ttl } from '../i18n';
import { GRANT_STATUS_UK, statusClass, VERSION_STATUS_UK } from '../lib/datasetStatus';
import { errorText, ROLE_UK } from '../lib/messages';
import { api } from '../lib/session';

type Source = Record<string, string | null>;
type Export = { at: string; format: string; records: number; file_sha256: string; grant_id: string | null; organization: string | null };
type Version = {
  version_no: number;
  status: string;
  created_at: string;
  source: Source;
  file_sha256: string | null;
  uploaded_by_role: string | null;
  quality: { score: number; records: number; critical: number; warnings: number; warnings_confirmed_at: string | null } | null;
  published_at: string | null;
  published_by_role: string | null;
  rejection_reason: string | null;
  previous_version_no: number | null;
  exports: Export[];
};
type GrantRow = {
  id: string;
  organization: string | null;
  period: [string, string];
  valid_from: string;
  valid_to: string;
  status: string;
  suspension_reason: string | null;
  deletion_confirmed_at: string | null;
};
type Lineage = {
  dataset: { title_ua: string; title_en?: string | null; kind: string; is_synthetic: boolean; licence: string; source_system: string | null };
  scope: 'all' | 'own';
  versions: Version[];
  grants: GrantRow[];
};

const short = (h: string | null) => (h ? `${h.slice(0, 12)}…` : '—');
const role = (r: string | null) => (r ? (ROLE_UK[r] ?? r) : t('система'));

export default function LineagePage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['lineage', id], queryFn: () => api<Lineage>(`/datasets/${id}/lineage`) });
  if (q.error) return <p className="error">{errorText(q.error)}</p>;
  if (!q.data) return <p>{t('Завантаження…')}</p>;
  const { dataset, versions, grants, scope } = q.data;
  const open = dataset.kind === 'OPEN';

  return (
    <section>
      <h1>{t('Походження: {name}', { name: ttl(dataset) })}</h1>
      {dataset.is_synthetic && <p className="synthetic">{t('СИНТЕТИЧНІ ДАНІ')}</p>}
      <p className="hint">
        {t('Ліцензія:')} {serverText(dataset.licence)}.{scope === 'own' && ` ${t('Дозволи й вивантаження показано лише ваші.')}`}
      </p>

      {versions.length === 0 && <p>{t('Версій поки немає.')}</p>}
      {[...versions].reverse().map((v) => (
        <div key={v.version_no} className="card">
          <h2>
            {t('Версія {n}', { n: v.version_no })}
          </h2>
          <p className={statusClass(v.status)}>
            {VERSION_STATUS_UK[v.status] ?? v.status}
            {v.previous_version_no && <span className="hint"> · {t('замінила версію {n}', { n: v.previous_version_no })}</span>}
          </p>
          <ol className="lineage">
            <li>
              <strong>{t('Першоджерело:')}</strong> {v.source.document_title ?? '—'}
              {v.source.document_number && `, № ${v.source.document_number}`}
              {v.source.document_date && ` ${t('від {date}', { date: d(v.source.document_date) })}`}
              {v.source.url && (
                <div className="hint">
                  <a href={v.source.url} target="_blank" rel="noreferrer">
                    {v.source.url.length > 90 ? `${v.source.url.slice(0, 90)}…` : v.source.url}
                  </a>
                </div>
              )}
              <div className="hint">
                {t('Методика:')} {v.source.methodology ? t(v.source.methodology) : '—'} · {t('відповідальна особа:')} {v.source.responsible_person ? t(v.source.responsible_person) : '—'}
              </div>
            </li>
            <li>
              <strong>{open ? t('Імпорт') : t('Завантаження')}:</strong> {dt(v.created_at)}
              {!open && ` (${role(v.uploaded_by_role)})`} · {open ? t('хеш сирої відповіді') : t('хеш файлу')} SHA-256:{' '}
              <code title={(open ? v.source.raw_sha256 : v.file_sha256) ?? ''}>
                {short(open ? v.source.raw_sha256 : v.file_sha256)}
              </code>
            </li>
            <li>
              <strong>{t('Перевірка якості:')}</strong>{' '}
              {v.quality
                ? t('оцінка {score}; записів {records}, критичних {critical}, попереджень {warnings}', v.quality as never)
                : '—'}
              {v.quality?.warnings_confirmed_at && ` (${t('попередження підтверджено {date}', { date: d(v.quality.warnings_confirmed_at) })})`}
            </li>
            <li>
              <strong>{t('Рішення:')}</strong>{' '}
              {v.published_at
                ? `${t('опубліковано {date}', { date: dt(v.published_at) })} (${role(v.published_by_role)})`
                : v.rejection_reason
                  ? t('відхилено: {text}', { text: v.rejection_reason })
                  : t('не опубліковано')}
            </li>
            <li>
              <strong>{t('Вивантаження:')}</strong> {v.exports.length === 0 && t('немає')}
              {v.exports.length > 0 && (
                <ul>
                  {v.exports.map((x) => (
                    <li key={x.at + x.file_sha256}>
                      {dt(x.at)} · {x.format.toUpperCase()} · {t('записів: {n}', { n: x.records })} · {x.organization ?? '—'}
                      {x.grant_id ? ` · ${t('за дозволом')}` : ''} · SHA-256 <code title={x.file_sha256}>{short(x.file_sha256)}</code>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          </ol>
        </div>
      ))}

      {!open && (
        <>
          <h2>{t('Дозволи на набір')}</h2>
          {grants.length === 0 && <p>{t('Дозволів немає.')}</p>}
          {grants.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>{t('Організація')}</th>
                  <th>{t('Період даних')}</th>
                  <th>{t('Діє')}</th>
                  <th>{t('Статус')}</th>
                  <th>{t('Видалення підтверджено')}</th>
                </tr>
              </thead>
              <tbody>
                {grants.map((g) => (
                  <tr key={g.id}>
                    <td>{g.organization}</td>
                    <td>
                      {d(g.period[0])} — {d(g.period[1])}
                    </td>
                    <td>
                      {d(g.valid_from)} — {d(g.valid_to)}
                    </td>
                    <td>
                      <span className={statusClass(g.status)}>{GRANT_STATUS_UK[g.status] ?? g.status}</span>
                      {g.suspension_reason && <div className="hint">{g.suspension_reason}</div>}
                    </td>
                    <td>{d(g.deletion_confirmed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <p>
        <Link to="/catalog">{t('До каталогу')}</Link>
      </p>
    </section>
  );
}
