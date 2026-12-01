// Обмін закритими даними (UC-08 – UC-11, UC-16, UC-19): заявки з двома погодженнями, угода, дозволи, вивантаження.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { byName, fmtDay as d, localized, nm, t, ttl } from '../i18n';
import { DateRange } from '../components/DatePicker';
import { useAuth } from '../lib/authContext';
import { GRANT_STATUS_UK, REQUEST_STATUS_UK, statusClass } from '../lib/datasetStatus';
import type { Range } from '../lib/dates';
import { blobFetch } from '../lib/download';
import { errorText } from '../lib/messages';
import { api, ApiError, post } from '../lib/session';
import Select from '../components/Select';

type Period = { start: string | null; end: string | null };
type Decision = {
  stage: 'ADMIN' | 'PROVIDER';
  decision: string;
  reason: string | null;
  approved_period: Period | null;
  approved_term_days: number | null;
  approved_version_no: number | null;
  decided_at: string;
  decided_by: string | null;
};
type Req = {
  id: string;
  number: string;
  status: string;
  submitted_at: string;
  country_code: string;
  category_code: string;
  period: Period;
  purpose: string;
  usage_place: string;
  requested_term_days: number;
  responsible_person: string;
  requester: string | null;
  organization: { name: string } | null;
  target_dataset_id: string | null;
  target_dataset_title: string | null;
  decisions: Decision[];
  clarification_note: string | null;
  clarification_answer: string | null;
  agreement_id: string | null;
  offer_expires_at: string | null;
  grant_id: string | null;
};
type Agreement = { text: string; text_hash: string; offer_expires_at: string; accepted_at: string | null };
type Grant = {
  id: string;
  request_number: string | null;
  dataset_id: string;
  dataset_title: string | null;
  country_code: string | null;
  category_code: string | null;
  period: Period;
  valid_from: string;
  valid_to: string;
  status: string;
  suspension_reason: string | null;
  deletion_confirmed_at: string | null;
  version_no: number | null;
  grantee: string | null;
  is_synthetic: boolean | null;
};
type Named = { code: string; name_ua: string; name_en?: string; is_active?: boolean };
type Candidate = { id: string; title_ua: string; title_en?: string; current_version_no: number | null; updated_at: string | null; kind: string };
type DatasetCard = { versions: { id: string; version_no: number; status: string; published_at: string | null }[] };

const STEPS: [string, string[]][] = [
  ['Подано', ['SUBMITTED', 'NEEDS_CLARIFICATION']],
  ['Адміністратор', ['PROVIDER_REVIEW']],
  ['Постачальник', ['AWAITING_DATA', 'AWAITING_AGREEMENT']],
  ['Угода', ['GRANTED']],
  ['Дозвіл', ['GRANTED', 'EXPIRED']],
];

function Timeline({ status }: { status: string }) {
  // шкала статусів (S-23): видно, на якому кроці заявка й хто зараз має діяти
  const reached = STEPS.findLastIndex(([, st]) => st.includes(status));
  const failed = ['REJECTED', 'CANCELLED'].includes(status);
  return (
    <>
      <ol className="timeline">
        {STEPS.map(([name], i) => (
          <li key={name} className={!failed && i <= reached ? 'done' : undefined}>
            {t(name)}
          </li>
        ))}
      </ol>
      <p className={statusClass(status)}>{REQUEST_STATUS_UK[status] ?? status}</p>
    </>
  );
}

const DECISION_UK = localized<Record<string, string>>({
  APPROVED: 'погоджено',
  APPROVED_NARROWED: 'погоджено звужений обсяг',
  REJECTED: 'відхилено',
  NEEDS_CLARIFICATION: 'запит уточнення',
});

function NewRequestForm({ onCreated }: { onCreated: (r: Req) => void }) {
  const [params] = useSearchParams();
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Named[]>('/countries') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Named[]>('/categories') });
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<Partial<Range>>({});
  // S-42: набори обраної «країна × категорія» — заявник обирає конкретний
  const [combo, setCombo] = useState({ country: params.get('country') ?? '', category: params.get('category') ?? '' });
  const candidates = useQuery({
    queryKey: ['candidates', combo.country, combo.category],
    enabled: Boolean(combo.country && combo.category),
    queryFn: async () =>
      (await api<Candidate[]>(`/catalog/datasets?kind=RESTRICTED&country=${combo.country}&category=${combo.category}`)).filter(
        (x) => x.current_version_no,
      ),
  });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget; // після await подія вже порожня
    const f = new FormData(form);
    try {
      const r = await post<Req>('/access-requests', {
        country_code: f.get('country_code'),
        category_code: f.get('category_code'),
        period: { start: f.get('start'), end: f.get('end') },
        purpose: f.get('purpose'),
        usage_place: f.get('usage_place'),
        requested_term_days: Number(f.get('term')),
        responsible_person: f.get('responsible_person'),
        dataset_id: f.get('dataset_id') || null,
      });
      form.reset();
      setPeriod({});
      setCombo({ country: '', category: '' });
      onCreated(r);
    } catch (err) {
      const codes: Record<string, string> = {
        NO_PROVIDER_FOR_COUNTRY: t('Для цієї країни на платформі немає постачальника — закриті дані недоступні.'),
        DUPLICATE_ACTIVE_REQUEST: t('Ваша організація вже має активну заявку на цей набір (або на цю країну й категорію, якщо набору ще немає).'),
        DELETION_CONFIRMATION_REQUIRED:
          t('Спершу підтвердьте видалення даних за завершеним дозволом (сторінка «Дозволи», DG-12).'),
        ORGANIZATION_NOT_VERIFIED: t('Подавати заявки може лише представник верифікованої організації.'),
        INVALID_PERIOD: t('Початок періоду має бути не пізніше за кінець.'),
        DATASET_REQUIRED: t('Для цієї країни й категорії є кілька наборів — оберіть потрібний.'),
        DATASET_MISMATCH: t('Обраний набір не відповідає країні й категорії.'),
      };
      setError(err instanceof ApiError && codes[err.code] ? codes[err.code] : errorText(err));
    }
  }

  return (
    <form className="form card" onSubmit={submit}>
      <h2>{t('Нова заявка на закриті дані')}</h2>
      <div className="form-grid">
      <label>{t('Країна')}<Select
          name="country_code"
          required
          defaultValue={params.get('country') ?? ''}
          onChange={(e) => setCombo({ ...combo, country: e.target.value })}
        >
          <option value="" disabled>{t('— оберіть —')}</option>
          {countries.data
            ?.filter((c) => c.is_active !== false) // S-41: лише активні
            .sort(byName)
            .map((c) => (
              <option key={c.code} value={c.code}>
                {nm(c)}
              </option>
            ))}
        </Select>
      </label>
      <label>{t('Категорія даних')}<Select
          name="category_code"
          required
          defaultValue={params.get('category') ?? ''}
          onChange={(e) => setCombo({ ...combo, category: e.target.value })}
        >
          <option value="" disabled>{t('— оберіть —')}</option>
          {categories.data?.map((c) => (
              <option key={c.code} value={c.code}>
                {nm(c)}
              </option>
            ))}
        </Select>
      </label>
      {candidates.data && candidates.data.length > 0 && (
        <label>{t('Набір даних')}<Select name="dataset_id" required key={combo.country + combo.category}>
            {candidates.data.length > 1 && (
              <option value="">{t('— оберіть —')}</option>
            )}
            {candidates.data.map((x) => (
              <option key={x.id} value={x.id}>
                {ttl(x)} · {t('версія {n}', { n: x.current_version_no })}
              </option>
            ))}
          </Select>
        </label>
      )}
      {candidates.data && candidates.data.length === 0 && (
        <p className="hint">{t('Набору для цієї країни й категорії ще немає — заявку буде прийнято як запит на дані (UC-08 AC1).')}</p>
      )}
      <DateRange label={t('Період даних')} value={period} onChange={setPeriod} names={['start', 'end']} kind="years" required />
      <label className="wide">{t('Мета використання')}<textarea name="purpose" required minLength={10} maxLength={2000} rows={2} />
      </label>
      <label>{t('Місце й спосіб використання')}<input name="usage_place" required minLength={2} maxLength={300} />
      </label>
      <label>{t('Бажаний строк доступу, днів (до 180)')}<input name="term" type="number" min={1} max={180} defaultValue={90} required />
      </label>
      <label>{t('Відповідальна особа')}<input name="responsible_person" required minLength={2} maxLength={200} />
      </label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit">{t('Подати заявку')}</button>
    </form>
  );
}

function RequestDetail({ req, onChanged }: { req: Req; onChanged: (r: Req) => void }) {
  const { user } = useAuth();
  const role = user?.role;
  const [text, setText] = useState('');
  const [narrow, setNarrow] = useState({ start: req.period.start ?? '', end: req.period.end ?? '', term: req.requested_term_days });
  const [error, setError] = useState<string | null>(null);
  const agreement = useQuery({
    queryKey: ['agreement', req.id],
    queryFn: () => api<Agreement>(`/access-requests/${req.id}/agreement`),
    enabled: Boolean(req.agreement_id),
  });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => post<Req>(`/access-requests/${req.id}/${path}`, body),
    onSuccess: (r) => {
      setError(null);
      setText('');
      onChanged(r);
    },
    onError: (err) => setError(errorText(err)),
  });
  const accept = useMutation({
    mutationFn: () => post<Grant>(`/access-requests/${req.id}/agreement/accept`, { text_hash: agreement.data?.text_hash }),
    onSuccess: async () => onChanged(await api<Req>(`/access-requests/${req.id}`)),
    onError: (err) => setError(errorText(err)),
  });
  const needReason = text.trim().length < 5;
  // S-42: постачальник може дати старішу версію набору (дані із запізненням)
  const [versionNo, setVersionNo] = useState('');
  const card = useQuery({
    queryKey: ['dataset-card', req.target_dataset_id],
    enabled: role === 'DATA_PROVIDER' && req.status === 'PROVIDER_REVIEW' && Boolean(req.target_dataset_id),
    queryFn: () => api<DatasetCard>(`/catalog/datasets/${req.target_dataset_id}`),
  });
  const pin = versionNo ? { version_no: Number(versionNo) } : {};

  return (
    <div className="card">
      <h2>{t('Заявка {n}', { n: req.number })}</h2>
      <Timeline status={req.status} />
      <dl className="kv">
        <dt>{t('Організація')}</dt>
        <dd>
          {req.organization?.name} · {t('заявник {name}', { name: req.requester })}
        </dd>
        <dt>{t('Обсяг')}</dt>
        <dd>
          {req.country_code} × {req.category_code}, {t('період')} {d(req.period.start)} — {d(req.period.end)},{' '}
          {t('строк {n} дн.', { n: req.requested_term_days })}
        </dd>
        <dt>{t('Мета')}</dt>
        <dd>{req.purpose}</dd>
        <dt>{t('Місце використання')}</dt>
        <dd>{req.usage_place}</dd>
        <dt>{t('Відповідальна особа')}</dt>
        <dd>{req.responsible_person}</dd>
        <dt>{t('Набір')}</dt>
        <dd>{req.target_dataset_title ?? t('ще немає на платформі')}</dd>
        {req.clarification_note && (
          <>
            <dt>{t('Уточнення')}</dt>
            <dd>
              {t('Питання:')} {req.clarification_note}
              <br />
              {t('Відповідь:')} {req.clarification_answer ?? t('ще немає')}
            </dd>
          </>
        )}
      </dl>
      {req.decisions.length > 0 && (
        <>
          <h3>{t('Рішення')}</h3>
          <ul>
            {req.decisions.map((x) => (
              <li key={x.stage}>
                {x.stage === 'ADMIN' ? t('Адміністратор') : t('Постачальник')}: {DECISION_UK[x.decision] ?? x.decision}
                {x.approved_period && ` · ${t('період')} ${d(x.approved_period.start)} — ${d(x.approved_period.end)}`}
                {x.approved_term_days && ` · ${t('строк {n} дн.', { n: x.approved_term_days })}`}
                {x.approved_version_no && ` · ${t('версія {n} (зафіксовано)', { n: x.approved_version_no })}`}
                {x.reason && ` · ${x.reason}`} ({x.decided_by}, {d(x.decided_at)})
              </li>
            ))}
          </ul>
        </>
      )}

      {role === 'ADMIN' && req.status === 'SUBMITTED' && (
        <div>
          <h3>{t('Перше погодження: хто й навіщо')}</h3>
          <button onClick={() => act.mutate({ path: 'admin-decision', body: { decision: 'APPROVED' } })}>{t('Погодити')}</button>
          <p>
            <textarea rows={2} placeholder={t('Причина відхилення або питання до заявника (≥ 5 символів)')} value={text} onChange={(e) => setText(e.target.value)} />
          </p>
          <button className="danger" disabled={needReason} onClick={() => act.mutate({ path: 'admin-decision', body: { decision: 'REJECTED', reason: text } })}>{t('Відхилити')}</button>{' '}
          <button disabled={needReason} onClick={() => act.mutate({ path: 'admin-decision', body: { decision: 'NEEDS_CLARIFICATION', reason: text } })}>{t('Запитати уточнення')}</button>
        </div>
      )}

      {role === 'DATA_PROVIDER' && req.status === 'PROVIDER_REVIEW' && (
        <div>
          <h3>{t('Друге погодження: що й скільки')}</h3>
          {card.data && card.data.versions.length > 0 && (
            <p>
              <label>
                {t('Версія даних для дозволу')}{' '}
                <Select value={versionNo} onChange={(e) => setVersionNo(e.target.value)}>
                  <option value="">{t('найновіша опублікована (оновлюється з новими версіями)')}</option>
                  {card.data.versions.map((v) => (
                    <option key={v.id} value={v.version_no}>
                      {t('версія {n} від {date} — зафіксувати', { n: v.version_no, date: d(v.published_at) })}
                      {v.status === 'PUBLISHED' ? ` (${t('чинна')})` : ''}
                    </option>
                  ))}
                </Select>
              </label>
              <span className="hint">{t('Старіша версія — дані із запізненням (наприклад, щоб не розкривати найсвіжіші значення).')}</span>
            </p>
          )}
          <button onClick={() => act.mutate({ path: 'provider-decision', body: { decision: 'APPROVED', ...pin } })}>{t('Погодити')}</button>
          <p>{t('Або звузити обсяг (у межах запитаного):')}</p>
          <div className="filters">
          <DateRange
            label={t('Період даних')}
            value={narrow}
            onChange={(r) => setNarrow({ ...narrow, ...r })}
            kind="years"
            min={req.period.start ?? undefined}
            max={req.period.end ?? undefined}
          />
          <label>{t('строк, днів')}<input type="number" min={1} max={req.requested_term_days} value={narrow.term} onChange={(e) => setNarrow({ ...narrow, term: Number(e.target.value) })} />
          </label>
          </div>
          <button
            onClick={() =>
              act.mutate({
                path: 'provider-decision',
                body: { decision: 'APPROVED_NARROWED', approved_period: { start: narrow.start, end: narrow.end }, approved_term_days: narrow.term, ...pin },
              })
            }
          >{t('Погодити звужений обсяг')}</button>
          <p>
            <textarea rows={2} placeholder={t('Причина відхилення (≥ 5 символів)')} value={text} onChange={(e) => setText(e.target.value)} />
          </p>
          <button className="danger" disabled={needReason} onClick={() => act.mutate({ path: 'provider-decision', body: { decision: 'REJECTED', reason: text } })}>{t('Відхилити')}</button>
        </div>
      )}

      {role === 'ORG_REPRESENTATIVE' && req.status === 'NEEDS_CLARIFICATION' && (
        <div>
          <h3>{t('Відповідь на уточнення')}</h3>
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          <p>
            <button disabled={needReason} onClick={() => act.mutate({ path: 'clarification', body: { answer: text } })}>{t('Надіслати')}</button>
          </p>
        </div>
      )}

      {req.agreement_id && agreement.data && (
        <div>
          <h3>{t('Угода про обмін даними')}</h3>
          <pre className="consent-text">{agreement.data.text}</pre>
          <p className="hint">
            {t('SHA-256 тексту:')} <code>{agreement.data.text_hash.slice(0, 16)}…</code>
            {!agreement.data.accepted_at && ` · ${t('пропозиція чинна до {date}', { date: d(agreement.data.offer_expires_at) })}`}
            {agreement.data.accepted_at && ` · ${t('прийнято {date}', { date: d(agreement.data.accepted_at) })}`}
          </p>
          {role === 'ORG_REPRESENTATIVE' && req.status === 'AWAITING_AGREEMENT' && (
            <>
              <button onClick={() => accept.mutate()}>{t('Приймаю умови угоди')}</button>{' '}
              <button className="danger" onClick={() => act.mutate({ path: 'agreement/decline' })}>{t('Відмовитися')}</button>
            </>
          )}
        </div>
      )}
      {role === 'ORG_REPRESENTATIVE' && ['SUBMITTED', 'NEEDS_CLARIFICATION', 'PROVIDER_REVIEW', 'AWAITING_DATA'].includes(req.status) && (
        <p>
          <button className="danger" onClick={() => act.mutate({ path: 'cancel' })}>{t('Скасувати заявку')}</button>
        </p>
      )}
      {req.grant_id && <p className="ok">{t('Дозвіл видано — дані на сторінці «Дозволи».')}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

export function RequestsPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const list = useQuery({ queryKey: ['requests'], queryFn: () => api<{ items: Req[] }>('/access-requests') });
  const [selected, setSelected] = useState<Req | null>(null);
  // посилання зі сповіщення: /requests?id=… відкриває заявку одразу (FR-29)
  const [params] = useSearchParams();
  const linked = params.get('id');
  useEffect(() => {
    if (linked) void api<Req>(`/access-requests/${linked}`).then(setSelected).catch(() => undefined);
  }, [linked]);
  const refresh = (r: Req) => {
    setSelected(r);
    void qc.invalidateQueries({ queryKey: ['requests'] });
  };
  const title = {
    ADMIN: t('Заявки на закриті дані — перше погодження'),
    DATA_PROVIDER: t('Заявки на дані вашої країни'),
  }[user?.role as string];

  return (
    <section>
      <h1>{title ?? t('Заявки вашої організації')}</h1>
      {user?.role === 'ORG_REPRESENTATIVE' && <NewRequestForm onCreated={refresh} />}
      {list.isLoading && <p>{t('Завантаження…')}</p>}
      {list.error && <p className="error">{errorText(list.error)}</p>}
      {list.data?.items.length === 0 && <p>{t('Заявок поки немає.')}</p>}
      {list.data && list.data.items.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{t('Номер')}</th>
              <th>{t('Подано')}</th>
              <th>{t('Організація')}</th>
              <th>{t('Обсяг')}</th>
              <th>{t('Статус')}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <tr key={r.id} className={r.id === selected?.id ? 'selected' : undefined}>
                <td>{r.number}</td>
                <td>{d(r.submitted_at)}</td>
                <td>{r.organization?.name}</td>
                <td>
                  {r.country_code} × {r.category_code}
                </td>
                <td>
                  <span className={statusClass(r.status)}>{REQUEST_STATUS_UK[r.status] ?? r.status}</span>
                </td>
                <td>
                  <button onClick={() => setSelected(r)}>{t('Відкрити')}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {selected && <RequestDetail key={selected.id + selected.status} req={selected} onChanged={refresh} />}
    </section>
  );
}

type Obs = {
  items: { breakdown: string | null; indicator: string; period: { start: string }; value: number | null; note: string | null }[];
  coverage: string;
  covered_period: Period | null;
  synthetic_notice: string | null;
  version_no: number;
};

function GrantData({ grant }: { grant: Grant }) {
  const obs = useQuery({
    queryKey: ['grant-data', grant.id],
    queryFn: () => api<Obs>(`/datasets/${grant.dataset_id}/observations`),
  });
  const [msg, setMsg] = useState<string | null>(null);
  async function download(format: 'csv' | 'json') {
    try {
      const h = await blobFetch(`/datasets/${grant.dataset_id}/export?format=${format}`);
      setMsg(t('Файл завантажено. SHA-256: {hash}… — записано в журнал аудиту.', { hash: h.get('x-content-sha256')?.slice(0, 16) }));
    } catch (err) {
      setMsg(errorText(err));
    }
  }
  if (obs.isLoading) return <p>{t('Завантаження…')}</p>;
  if (obs.error) return <p className="error">{errorText(obs.error)}</p>;
  const o = obs.data!;
  const periods = [...new Set(o.items.map((i) => i.period.start))].sort();
  const rows = [...new Set(o.items.map((i) => `${i.indicator} · ${i.breakdown ?? '—'}`))];
  const cell = new Map(o.items.map((i) => [`${i.indicator} · ${i.breakdown ?? '—'}|${i.period.start}`, i]));
  return (
    <div className="card">
      {o.synthetic_notice && <p className="synthetic">⚠ {o.synthetic_notice}</p>}
      <p className="hint">
        {t('Версія {n} · видано в межах дозволу', { n: o.version_no })} {d(o.covered_period?.start)} — {d(o.covered_period?.end)}
        {o.coverage === 'PARTIAL' && ` (${t('частина набору поза дозволом не показується')})`}
      </p>
      {o.items.length === 0 && (
        <p className="warn">{t('У межах дозволу значень немає: дані набору стосуються інших періодів. Зверніться до постачальника або подайте нову заявку з іншим періодом.')}</p>
      )}
      <div className="scroll">
        <table className="data">
          <thead>
            <tr>
              <th>{t('Показник · розріз')}</th>
              {periods.map((p) => (
                <th key={p}>{p.slice(0, 7)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r}>
                <td>{r}</td>
                {periods.map((p) => {
                  const v = cell.get(`${r}|${p}`);
                  return (
                    <td key={p} className="num" title={v?.note ?? undefined}>
                      {v?.value ?? <span className="na">{t('н/д')}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <button onClick={() => void download('csv')}>{t('Вивантажити CSV')}</button>{' '}
        <button onClick={() => void download('json')}>{t('Вивантажити JSON')}</button>
      </p>
      {msg && <p className="hint">{msg}</p>}
    </div>
  );
}

export function GrantsPage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const grants = useQuery({ queryKey: ['grants'], queryFn: () => api<Grant[]>('/grants') });
  const [open, setOpen] = useState<string | null>(null);
  const confirm = useMutation({
    mutationFn: (id: string) => post<Grant>(`/grants/${id}/confirm-deletion`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['grants'] }),
  });
  const mine = user?.role === 'ORG_REPRESENTATIVE';
  const [suspendError, setSuspendError] = useState<string | null>(null);
  // UC-19 AC1, FR-38: призупинення лише з причиною (EX1)
  async function suspend(id: string) {
    const reason = window.prompt(t('Причина призупинення дозволу (щонайменше 10 символів):'))?.trim();
    if (!reason) return;
    setSuspendError(null);
    try {
      await post(`/grants/${id}/suspend`, { reason });
      void qc.invalidateQueries({ queryKey: ['grants'] });
    } catch (err) {
      setSuspendError(errorText(err));
    }
  }

  return (
    <section>
      <h1>{mine ? t('Мої дозволи') : t('Дозволи на закриті дані')}</h1>
      {suspendError && <p className="error">{suspendError}</p>}
      {grants.data?.length === 0 && <p>{t('Дозволів поки немає.')}</p>}
      {grants.data && grants.data.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{t('Заявка')}</th>
              <th>{t('Набір')}</th>
              <th>{t('Період даних')}</th>
              <th>{t('Діє')}</th>
              <th>{t('Статус')}</th>
              {!mine && <th>{t('Отримувач')}</th>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {grants.data.map((g) => (
              <tr key={g.id}>
                <td>{g.request_number}</td>
                <td>
                  {g.dataset_title}
                  {g.is_synthetic && <div className="synthetic">{t('СИНТЕТИЧНІ ДАНІ')}</div>}
                </td>
                <td>
                  {d(g.period.start)} — {d(g.period.end)}
                </td>
                <td>
                  {d(g.valid_from)} — {d(g.valid_to)}
                </td>
                <td>
                  <span className={statusClass(g.status)}>{GRANT_STATUS_UK[g.status] ?? g.status}</span>
                  {g.suspension_reason && <div className="hint">{t('Причина: {text}', { text: g.suspension_reason })}</div>}
                  {g.version_no && <div className="hint">{t('версія {n} (зафіксована постачальником)', { n: g.version_no })}</div>}
                </td>
                {!mine && <td>{g.grantee}</td>}
                <td>
                  {mine && g.status === 'ACTIVE' && <button onClick={() => setOpen(open === g.id ? null : g.id)}>{t('Дані')}</button>}
                  {user?.role === 'DG_OFFICER' && g.status === 'ACTIVE' && (
                    <button onClick={() => suspend(g.id)}>{t('Призупинити')}</button>
                  )}{' '}
                  {!mine && <Link to={`/datasets/${g.dataset_id}/lineage`}>{t('Походження')}</Link>}
                  {mine && g.status !== 'ACTIVE' && !g.deletion_confirmed_at && (
                    <button onClick={() => confirm.mutate(g.id)}>{t('Підтвердити видалення даних')}</button>
                  )}
                  {g.deletion_confirmed_at && <span className="hint">{t('видалення підтверджено {date}', { date: d(g.deletion_confirmed_at) })}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {mine && grants.data?.some((g) => g.status !== 'ACTIVE' && !g.deletion_confirmed_at) && (
        <p className="warn">{t('За угодою після завершення строку дозволу дані треба видалити й підтвердити це тут. До підтвердження нові заявки організації не приймаються (DG-12).')}</p>
      )}
      {open && grants.data && <GrantData grant={grants.data.find((g) => g.id === open)!} />}
    </section>
  );
}
