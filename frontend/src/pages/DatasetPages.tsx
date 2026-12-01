// UC-12 (постачальник: завантаження, DQ-звіт, підтвердження попереджень) і UC-13 (DG-офіцер: перевірка, публікація).
// Список ліворуч, зміст праворуч; форма завантаження — у вікні збоку (S-51).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import QualityReport, { type Quality } from '../components/QualityReport';
import Sheet from '../components/Sheet';
import UploadForm from '../components/UploadForm';
import { fmtDay, fmtTime, localized, serverText, t, ttl } from '../i18n';
import { statusClass, VERSION_STATUS_UK } from '../lib/datasetStatus';
import { errorText } from '../lib/messages';
import { api, post } from '../lib/session';

type Version = {
  id: string;
  dataset_id: string;
  dataset_title_ua: string | null;
  dataset_title_en?: string | null;
  country_code: string | null;
  category_code: string | null;
  is_synthetic: boolean | null;
  version_no: number;
  status: string;
  file_hash: string | null;
  created_at: string;
  rejection_reason: string | null;
  uploaded_by: string | null;
  records: number;
  source: Record<string, string | null> | null;
  quality_report: Quality | null;
  diff?: { previous_version_no: number; added: number; removed: number; changed: number };
};
type ProviderDataset = {
  id: string;
  title_ua: string;
  title_en?: string | null;
  category_code: string;
  versions: { id: string; version_no: number; status: string }[];
};

const SOURCE_UK = localized<Record<string, string>>({
  document_title: 'Документ',
  document_number: 'Номер',
  document_date: 'Дата',
  url: 'Посилання',
  internal_ref: 'Внутрішній номер',
  methodology: 'Методика',
  responsible_person: 'Відповідальна особа',
});
const versionTitle = (v: Version) => ttl({ title_ua: v.dataset_title_ua ?? '—', title_en: v.dataset_title_en });
const MAX_LIST = 10; // довший перелік отримує поле пошуку

function VersionReport({ v }: { v: Version }) {
  return (
    <>
      {/* системну причину «критичні порушення» вже показує звіт нижче; лишаємо причину від DG-офіцера */}
      {v.rejection_reason && !v.quality_report?.critical_count && <p className="error">{serverText(v.rejection_reason)}</p>}
      {v.diff && (
        <p>
          {t('Проти версії {n}: додано {added}, змінено {changed}, вилучено {removed}.', {
            n: v.diff.previous_version_no,
            added: v.diff.added,
            changed: v.diff.changed,
            removed: v.diff.removed,
          })}
        </p>
      )}
      {v.quality_report && <QualityReport q={v.quality_report} versionNo={v.version_no} />}
      {v.source && (
        <>
          <h3>{t('Першоджерело')}</h3>
          <dl className="kv">
            {Object.entries(v.source)
              .filter(([, val]) => val)
              .map(([k, val]) => [
                <dt key={k}>{SOURCE_UK[k] ?? k}</dt>,
                <dd key={`${k}-v`}>
                  {k === 'url' ? (
                    <a href={val!} target="_blank" rel="noreferrer noopener">
                      {val}
                    </a>
                  ) : k === 'document_date' ? (
                    fmtDay(val)
                  ) : (
                    val
                  )}
                </dd>,
              ])}
          </dl>
        </>
      )}
      <p className="hint">
        {v.country_code} × {v.category_code} · {t('записів: {n}', { n: v.records })} · {v.uploaded_by ?? '—'}, {fmtTime(v.created_at)} · SHA-256{' '}
        <code title={v.file_hash ?? undefined}>{v.file_hash?.slice(0, 16)}…</code>
      </p>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ набори постачальника (UC-12)
export function ProviderPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams(); // ?version=… — також посилання зі сповіщення (FR-29)
  const datasets = useQuery({ queryKey: ['provider-datasets'], queryFn: () => api<ProviderDataset[]>('/provider/datasets') });
  const [upload, setUpload] = useState<'new' | string | null>(null); // відкрите вікно
  const [draft, setDraft] = useState<'new' | string | null>(null); // форма, що лишається після випадкового закриття
  const openUpload = (x: 'new' | string) => {
    setUpload(x);
    setDraft(x);
  };
  const [find, setFind] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);

  // спершу ті, що чекають на постачальника, далі — новіші
  const waits = (d: ProviderDataset) => Number(d.versions[0]?.status === 'QUARANTINE');
  const all = [...(datasets.data ?? [])].reverse().sort((a, b) => waits(b) - waits(a));
  const linked = params.get('version');
  const current = all.find((d) => d.versions.some((v) => v.id === linked)) ?? all.find((d) => d.versions.length) ?? all[0];
  const versionId = current?.versions.find((v) => v.id === linked)?.id ?? current?.versions[0]?.id;
  const version = useQuery({
    queryKey: ['version', versionId],
    queryFn: () => api<Version>(`/dataset-versions/${versionId}`),
    enabled: Boolean(versionId),
  });
  const pick = (id?: string) => {
    setError(null);
    setComment('');
    setParams(id ? { version: id } : {}, { replace: true });
  };
  const confirm = useMutation({
    mutationFn: (id: string) => post<Version>(`/dataset-versions/${id}/confirm-warnings`, { comment }),
    onSuccess: (v) => {
      qc.setQueryData(['version', v.id], v);
      pick(v.id); // список пересортується — лишаємося на цьому наборі
      void qc.invalidateQueries({ queryKey: ['provider-datasets'] });
    },
    onError: (err) => setError(errorText(err)),
  });

  const shown = all.filter((d) => ttl(d).toLowerCase().includes(find.trim().toLowerCase()));
  const v = version.data;
  const target = draft && draft !== 'new' ? (all.find((d) => d.id === draft) ?? null) : null;

  return (
    <section>
      <div className="page-head">
        <h1>{t('Мої набори')}</h1>
        <button type="button" className="primary" onClick={() => openUpload('new')}>
          {t('Завантажити набір')}
        </button>
      </div>
      {datasets.isLoading && <p>{t('Завантаження…')}</p>}
      {datasets.error && <p className="error">{errorText(datasets.error)}</p>}
      {datasets.data?.length === 0 && <p className="empty">{t('Наборів ще немає.')}</p>}
      {current && (
        <div className="split">
          <div>
            {all.length > MAX_LIST && (
              <input
                type="search"
                className="find"
                value={find}
                placeholder={t('Знайти набір')}
                aria-label={t('Знайти набір')}
                onChange={(e) => setFind(e.target.value)}
              />
            )}
            <ul className="picker tall">
              {shown.map((d) => (
                <li key={d.id}>
                  <button type="button" aria-pressed={d.id === current.id} onClick={() => pick(d.versions[0]?.id)}>
                    <span>
                      {ttl(d)}
                      {d.versions[0] && (
                        <small className={statusClass(d.versions[0].status)}>
                          {VERSION_STATUS_UK[d.versions[0].status] ?? d.versions[0].status}
                        </small>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="page-head">
              <h2>{ttl(current)}</h2>
              <button type="button" onClick={() => openUpload(current.id)}>
                {t('Нова версія')}
              </button>
            </div>
            {v?.is_synthetic && <p className="synthetic">{t('СИНТЕТИЧНІ ДАНІ')}</p>}
            {current.versions.length > 1 && (
              <div className="seg page-seg" role="group" aria-label={t('Версії')}>
                {current.versions.map((x) => (
                  <button key={x.id} type="button" aria-pressed={x.id === versionId} onClick={() => pick(x.id)}>
                    {t('версія {n}', { n: x.version_no })}
                  </button>
                ))}
              </div>
            )}
            {version.error && <p className="error">{errorText(version.error)}</p>}
            {v && (
              <>
                <p className={statusClass(v.status)}>{VERSION_STATUS_UK[v.status] ?? v.status}</p>
                {v.status === 'QUARANTINE' && (
                  <div className="decide">
                    <label>
                      {t('Чому значення правильні? Після підтвердження набір піде DG-офіцеру.')}
                      <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
                    </label>
                    <button
                      type="button"
                      className="primary"
                      disabled={comment.trim().length < 5 || confirm.isPending}
                      onClick={() => confirm.mutate(v.id)}
                    >
                      {t('Підтвердити попередження')}
                    </button>
                    {error && <p className="error">{error}</p>}
                  </div>
                )}
                <VersionReport v={v} />
              </>
            )}
          </div>
        </div>
      )}
      <Sheet
        title={target ? t('Нова версія: {name}', { name: ttl(target) }) : t('Новий набір')}
        open={upload !== null}
        onClose={() => setUpload(null)}
        keep={draft !== null}
      >
        <UploadForm<Version>
          key={draft}
          target={target}
          onDone={(x) => {
            setUpload(null);
            setDraft(null);
            qc.setQueryData(['version', x.id], x);
            void qc.invalidateQueries({ queryKey: ['provider-datasets'] }).then(() => pick(x.id));
          }}
        />
      </Sheet>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ перевірка (UC-13)
export function DgReviewPage() {
  const qc = useQueryClient();
  const queue = useQuery({ queryKey: ['dg-queue'], queryFn: () => api<Version[]>('/dg/review-queue') });
  const [selected, setSelected] = useState<string | null>(null);
  const items = queue.data ?? [];
  const id = items.find((x) => x.id === selected)?.id ?? items[0]?.id;
  const detail = useQuery({
    queryKey: ['version', id],
    queryFn: () => api<Version>(`/dataset-versions/${id}`),
    enabled: Boolean(id),
  });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const reset = () => {
    setRejecting(false);
    setReason('');
    setError(null);
  };

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => post<Version>(`/dataset-versions/${id}/${path}`, body),
    onSuccess: (v) => {
      setDone(`${versionTitle(v)}, ${t('версія {n}', { n: v.version_no })}: ${VERSION_STATUS_UK[v.status] ?? v.status}.`);
      setSelected(null);
      reset();
      void qc.invalidateQueries({ queryKey: ['dg-queue'] });
    },
    onError: (err) => setError(errorText(err)),
  });
  const v = detail.data;

  return (
    <section>
      <h1>{t('Перевірка наборів')}</h1>
      {done && (
        <p className="ok" role="status">
          {done}
        </p>
      )}
      {queue.isLoading && <p>{t('Завантаження…')}</p>}
      {queue.error && <p className="error">{errorText(queue.error)}</p>}
      {queue.data?.length === 0 && <p className="empty">{t('Черга порожня.')}</p>}
      {id && (
        <div className="split">
          <ul className="picker tall">
            {items.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  aria-pressed={x.id === id}
                  onClick={() => {
                    setSelected(x.id);
                    setDone(null);
                    reset();
                  }}
                >
                  <span>
                    {versionTitle(x)}
                    <small>
                      {t('версія {n}', { n: x.version_no })} · {x.country_code} · {fmtDay(x.created_at)}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div>
            {detail.error && <p className="error">{errorText(detail.error)}</p>}
            {v && (
              <>
                <h2>
                  {versionTitle(v)}, {t('версія {n}', { n: v.version_no })}
                </h2>
                {v.is_synthetic && <p className="synthetic">{t('СИНТЕТИЧНІ ДАНІ')}</p>}
                <VersionReport v={v} />
                <div className="decide bar">
                  {rejecting ? (
                    <>
                      <label>
                        {t('Причина відхилення (≥ 5 символів)')}
                        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
                      </label>
                      <button
                        type="button"
                        className="danger"
                        disabled={reason.trim().length < 5 || act.isPending}
                        onClick={() => act.mutate({ path: 'reject', body: { reason: reason.trim() } })}
                      >
                        {t('Відхилити')}
                      </button>{' '}
                      <button type="button" onClick={reset}>
                        {t('Не відхиляти')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="primary" disabled={act.isPending} onClick={() => act.mutate({ path: 'publish' })}>
                        {t('Першоджерело перевірено — опублікувати')}
                      </button>{' '}
                      <button type="button" className="danger" onClick={() => setRejecting(true)}>
                        {t('Відхилити…')}
                      </button>
                    </>
                  )}
                  {error && <p className="error">{error}</p>}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
