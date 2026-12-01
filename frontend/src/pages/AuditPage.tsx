// Журнал аудиту для DG-офіцера (UC-15; FR-31, FR-32, FR-40; DG-17 – DG-19).
// Кожен перегляд, перевірка цілісності й експорт самі записуються в журнал (постумова UC-15).
import { useQuery } from '@tanstack/react-query';
import { Fragment, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { DateRange } from '../components/DatePicker';
import Sheet from '../components/Sheet';
import { byName, fmtTime, locale, nm, serverText, t, ttl } from '../i18n';
import { AUDIT_ACTION_UK, AUDIT_RESULT_UK, OBJECT_TYPE_UK } from '../lib/auditLabels';
import { dayEndIso, dayStartIso, today } from '../lib/dates';
import { blobFetch } from '../lib/download';
import { errorText, roleName } from '../lib/messages';
import { api } from '../lib/session';
import Select from '../components/Select';

type AuditEvent = {
  seq: number;
  occurred_at: string;
  actor_id: string | null;
  actor_role: string | null;
  actor_label: string | null;
  organization_label: string | null;
  action: string;
  object_type: string;
  object_id: string;
  result: string;
  request_id: string;
  details: string;
  prev_hash: string;
  hash: string;
  hash_valid?: boolean;
};
type Integrity = {
  ok: boolean;
  problem: string | null;
  checked: number;
  first_broken_seq: number | null;
  last_seq: number;
  checked_at: string | null;
};
type Page = { items: AuditEvent[]; next_before_seq: number | null; integrity: Integrity };
type Named = { code: string; name_ua: string; name_en?: string };
type Org = { id: string; name: string };
type Ds = { id: string; title_ua: string; title_en?: string | null; kind: string };

type Filters = Record<string, string>;
const EMPTY: Filters = { actor_email: '', organization_id: '', country: '', dataset_id: '', action: '', result: '', from: '', to: '' };
const EXTRA = ['actor_email', 'country', 'dataset_id']; // під «Ще фільтри»

function query(f: Filters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) {
    if (!v) continue;
    // межі доби за годинником користувача: час у таблиці показано ним самим
    if (k === 'from') p.set(k, dayStartIso(v));
    else if (k === 'to') p.set(k, dayEndIso(v));
    else p.set(k, v);
  }
  return p.toString();
}

const who = (s: string | null) => (s ? serverText(s) : '—');
const short = (s: string) => (s.length > 12 ? `${s.slice(0, 8)}…` : s);
const day = (s: string) => new Date(s).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const clock = (s: string) => new Date(s).toLocaleTimeString(locale());
const resultClass = (r: string) => (r === 'SUCCESS' ? 'status good' : r === 'DENIED' ? 'status bad' : 'status wait');

function parse(details: string): [string, string][] {
  try {
    const d = JSON.parse(details) as unknown;
    if (d && typeof d === 'object' && !Array.isArray(d))
      return Object.entries(d)
        .filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))
        .map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  } catch {
    /* деталі — не JSON: показуємо як є */
  }
  return details ? [['', details]] : [];
}

function Details({ seq }: { seq: number }) {
  const e = useQuery({
    queryKey: ['audit-event', seq],
    queryFn: () => api<AuditEvent>(`/audit/events/${seq}`),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  if (e.error) return <p className="error">{errorText(e.error)}</p>;
  if (!e.data) return <p>{t('Завантаження…')}</p>;
  const ev = e.data;
  const details = parse(ev.details);
  return (
    <>
      <p className="lead">{AUDIT_ACTION_UK[ev.action] ?? ev.action}</p>
      <p className={resultClass(ev.result)}>{AUDIT_RESULT_UK[ev.result] ?? ev.result}</p>
      <dl className="kv">
        <dt>{t('Час')}</dt>
        <dd>{fmtTime(ev.occurred_at)}</dd>
        <dt>{t('Хто')}</dt>
        <dd>
          {who(ev.actor_label)}
          {ev.actor_role && ` · ${roleName(ev.actor_role)}`}
          {ev.organization_label && <div className="hint">{ev.organization_label}</div>}
        </dd>
        <dt>{t('Об’єкт')}</dt>
        <dd>
          {OBJECT_TYPE_UK[ev.object_type] ?? ev.object_type} <code className="hash">{ev.object_id}</code>
        </dd>
        {details.map(([k, v]) => (
          <Fragment key={k}>
            <dt>
              <code>{k}</code>
            </dt>
            <dd>{v}</dd>
          </Fragment>
        ))}
      </dl>
      {/* цілий запис не повторює смугу «Ланцюжок цілий»; попереджаємо лише про зламаний */}
      {!ev.hash_valid && <p className="error">{t('Хеш НЕ відповідає: запис змінено.')}</p>}
      <details className="issues">
        <summary>{t('Технічні дані')}</summary>
        <dl className="kv">
          <dt>{t('Час (UTC)')}</dt>
          <dd>{ev.occurred_at}</dd>
          <dt>{t('Код дії')}</dt>
          <dd>
            <code>{ev.action}</code>
          </dd>
          <dt>{t('Запит')}</dt>
          <dd>
            <code className="hash">{ev.request_id}</code>
          </dd>
          <dt>{t('Виконавець')}</dt>
          <dd>
            <code className="hash">{ev.actor_id ?? '—'}</code>
          </dd>
          <dt>{t('Попередній хеш')}</dt>
          <dd>
            <code className="hash">{ev.prev_hash}</code>
          </dd>
          <dt>SHA-256</dt>
          <dd>
            <code className="hash">{ev.hash}</code>
          </dd>
        </dl>
      </details>
    </>
  );
}

export default function AuditPage() {
  const [form, setForm] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [older, setOlder] = useState<Page[]>([]);
  const [nonce, setNonce] = useState(0); // «Показати» з тими самими фільтрами теж оновлює список
  const [open, setOpen] = useState<number | null>(null);
  const [manual, setManual] = useState<Integrity | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Named[]>('/countries') });
  const orgs = useQuery({ queryKey: ['organizations'], queryFn: () => api<Org[]>('/organizations') });
  const datasets = useQuery({ queryKey: ['catalog'], queryFn: () => api<Ds[]>('/catalog/datasets') });

  const first = useQuery({
    queryKey: ['audit', applied, nonce],
    queryFn: () => api<Page>(`/audit/events?${query(applied, { limit: '50' })}`),
    // без автоматичних повторних запитів: кожен перегляд — запис у журналі
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  // старіші сторінки дозавантажуються по одній (кожен запит — окремий запис AUDIT_VIEW)
  const items = [...(first.data?.items ?? []), ...older.flatMap((p) => p.items)];
  const next = older.length ? older[older.length - 1].next_before_seq : first.data?.next_before_seq;

  async function run(job: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await job();
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  const loadOlder = (before: number) =>
    run(async () => {
      const p = await api<Page>(`/audit/events?${query(applied, { limit: '50', before_seq: String(before) })}`);
      setOlder([...older, p]);
    });
  const verify = () => run(async () => setManual(await api<Integrity>('/audit/integrity')));
  // перевіряє сама система; кнопка — незалежний перерахунок зараз
  const auto = first.data?.integrity;
  const integrity = manual && (!auto?.checked_at || (manual.checked_at ?? '') >= auto.checked_at) ? manual : auto;
  const exportCsv = () =>
    run(async () => {
      const h = await blobFetch(`/audit/export?${query(applied)}`);
      setMsg({ ok: true, text: t('Файл збережено. SHA-256: {hash}', { hash: h.get('x-content-sha256') ?? '—' }) });
    });

  const set = (k: string) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const apply = (e: FormEvent) => {
    e.preventDefault();
    setOlder([]);
    setManual(null);
    setApplied({ ...form });
    setNonce(nonce + 1);
  };
  const extra = EXTRA.filter((k) => applied[k]).length;
  const filtered = Object.values(applied).some(Boolean);

  return (
    <section>
      <div className="page-head">
        <h1>{t('Журнал аудиту')}</h1>
        <button type="button" onClick={() => void exportCsv()} disabled={busy}>
          {t('Експорт CSV')}
        </button>
      </div>
      <p className="hint">{t('Ланцюжок перевіряється сам після кожної операції. Ваш перегляд теж записується.')}</p>

      {integrity && (
        <div className={integrity.ok ? 'integrity' : 'integrity broken'} role="status">
          <b>
            {integrity.ok
              ? t('Ланцюжок цілий')
              : integrity.problem === 'PROTECTION'
                ? t('Захист журналу вимкнено')
                : t('Ланцюжок порушено із запису № {n}', { n: integrity.first_broken_seq })}
          </b>
          <span>
            {integrity.checked_at
              ? `${t('перевірено записів: {n}', { n: integrity.checked })} · ${fmtTime(integrity.checked_at)}`
              : t('Перша перевірка — після найближчої операції.')}
            {!integrity.ok && <> · {t('Операції зупинено до відновлення журналу.')}</>}
          </span>
          <button type="button" onClick={() => void verify()} disabled={busy}>
            {t('Перевірити зараз')}
          </button>
        </div>
      )}
      {msg && (
        <p className={msg.ok ? 'ok' : 'error'} role="status">
          {msg.text}
        </p>
      )}

      <form onSubmit={apply} className="audit-filters">
        <div className="filters">
          <label>
            {t('Організація')}
            <Select value={form.organization_id} onChange={set('organization_id')}>
              <option value="">{t('усі')}</option>
              {orgs.data?.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </label>
          <label>
            {t('Дія')}
            <Select value={form.action} onChange={set('action')}>
              <option value="">{t('усі')}</option>
              {Object.entries(AUDIT_ACTION_UK).map(([k]) => (
                <option key={k} value={k}>
                  {AUDIT_ACTION_UK[k]}
                </option>
              ))}
            </Select>
          </label>
          <DateRange
            label={t('Період')}
            value={{ start: form.from, end: form.to }}
            onChange={(r) => setForm({ ...form, from: r.start, to: r.end })}
            max={today()}
            placeholder={t('За весь час')}
            clearable
          />
          <label>
            {t('Результат')}
            <Select value={form.result} onChange={set('result')}>
              <option value="">{t('усі')}</option>
              {Object.entries(AUDIT_RESULT_UK).map(([k]) => (
                <option key={k} value={k}>
                  {AUDIT_RESULT_UK[k]}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <details className="issues" open={extra > 0 || undefined}>
          <summary>{t('Ще фільтри')}</summary>
          <div className="filters">
            <label>
              {t('Користувач (e-mail)')}
              <input type="email" value={form.actor_email} onChange={set('actor_email')} />
            </label>
            <label>
              {t('Країна')}
              <Select value={form.country} onChange={set('country')}>
                <option value="">{t('усі')}</option>
                {[...(countries.data ?? [])].sort(byName).map((c) => (
                  <option key={c.code} value={c.code}>
                    {nm(c)}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              {t('Набір даних')}
              <Select value={form.dataset_id} onChange={set('dataset_id')}>
                <option value="">{t('усі')}</option>
                {datasets.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {ttl(d)}
                    {d.kind === 'RESTRICTED' ? ` (${t('закритий')})` : ''}
                  </option>
                ))}
              </Select>
            </label>
          </div>
        </details>
        <button type="submit">{t('Показати')}</button>{' '}
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setForm(EMPTY);
              setApplied(EMPTY);
              setOlder([]);
            }}
          >
            {t('Скинути')}
          </button>
        )}
        {applied.dataset_id && (
          <>
            {' '}
            <Link to={`/datasets/${applied.dataset_id}/lineage`}>{t('Походження цього набору')}</Link>
          </>
        )}
      </form>

      {first.error && <p className="error">{errorText(first.error)}</p>}
      {first.isLoading && <p>{t('Завантаження…')}</p>}
      {first.data && items.length === 0 && <p className="empty">{t('Записів за цими умовами немає.')}</p>}
      {items.length > 0 && (
        <table className="log">
          <thead>
            <tr>
              <th>№</th>
              <th>{t('Час')}</th>
              <th>{t('Хто')}</th>
              <th>{t('Дія')}</th>
              <th>{t('Результат')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e, i) => (
              <Fragment key={e.seq}>
                {(i === 0 || day(items[i - 1].occurred_at) !== day(e.occurred_at)) && (
                  <tr className="day">
                    <th colSpan={5} scope="rowgroup">
                      {day(e.occurred_at)}
                    </th>
                  </tr>
                )}
                <tr className={e.result !== 'SUCCESS' ? 'denied row' : 'row'} onClick={() => setOpen(e.seq)}>
                  <td>
                    <button type="button" className="link" aria-label={t('Запис № {n}', { n: e.seq })}>
                      {e.seq}
                    </button>
                  </td>
                  <td>{clock(e.occurred_at)}</td>
                  <td>
                    {who(e.actor_label)}
                    <div className="hint">
                      {[e.actor_role && roleName(e.actor_role), e.organization_label].filter(Boolean).join(' · ')}
                    </div>
                  </td>
                  <td>
                    {AUDIT_ACTION_UK[e.action] ?? e.action}
                    <div className="hint">
                      {OBJECT_TYPE_UK[e.object_type] ?? e.object_type} {short(e.object_id)}
                    </div>
                  </td>
                  <td>
                    <span className={resultClass(e.result)}>{AUDIT_RESULT_UK[e.result] ?? e.result}</span>
                  </td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {next && (
        <p>
          <button type="button" onClick={() => void loadOlder(next)} disabled={busy}>
            {t('Показати старіші')}
          </button>
        </p>
      )}
      <Sheet title={t('Запис № {n}', { n: open })} open={open !== null} onClose={() => setOpen(null)}>
        {open !== null && <Details seq={open} />}
      </Sheet>
    </section>
  );
}
