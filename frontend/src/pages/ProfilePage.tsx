// UC-21 «Керувати персональними даними» (FR-34, FR-41, FR-42; DG-12, DG-24): профіль, вхід і безпека, API-ключі
// (FR-12, FR-37), власні дані. Пароль, e-mail і видалення — лише з поточним паролем (S-56).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ConsentDialog, type Consent } from '../components/ConsentText';
import OrgFields from '../components/OrgFields';
import Select from '../components/Select';
import Sheet from '../components/Sheet';
import { byName, fmtDay, fmtTime, localized, nm, t } from '../i18n';
import { blobFetch } from '../lib/download';
import { errorText, roleName } from '../lib/messages';
import { cleanOrgForm } from '../lib/orgForm';
import { api, clearSession, post, renameUser } from '../lib/session';

type OrgRequest = {
  status: 'PENDING' | 'NEEDS_CLARIFICATION' | 'APPROVED' | 'REJECTED';
  organization_name: string | null;
  submitted_at: string;
  decision_reason: string | null;
  clarification_note: string | null;
  clarification_answered: boolean;
};
type Me = {
  display_name: string;
  nickname: string;
  full_name: string | null;
  email: string;
  position: string | null;
  country_code: string;
  role: string;
  organization: { name: string } | null;
  organization_request: OrgRequest | null;
  consent: { accepted_version: string | null; accepted_at: string | null };
};
type Named = { code: string; name_ua: string; name_en?: string; is_active?: boolean };
type SessionRow = { id: string; device: string | null; started_at: string; last_active: string; current: boolean };
type Security = { sessions: SessionRow[]; pending_email: string | null; logins: { at: string; result: string }[] };
type Stage = { key: string; state: 'STORED' | 'DELETED' | 'NONE'; count: number | null; since: string | null; until: string | null };
type Panel = 'edit' | 'org' | 'email' | 'password' | 'consent' | 'delete';

function Row({ label, children, action, device }: { label: string; children: ReactNode; action?: ReactNode; device?: boolean }) {
  return (
    <div className={device ? 'setting device' : 'setting'}>
      <span>{label}</span>
      <div>{children}</div>
      <div>{action}</div>
    </div>
  );
}

/** Форма з одним запитом: стан «надсилаю» й текст помилки — однакові для всіх вікон профілю. */
function useSubmit(send: (f: FormData) => Promise<unknown>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setError(null);
    setBusy(true);
    try {
      await send(data);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const alert = error && (
    <p className="error" role="alert">
      {error}
    </p>
  );
  return { submit, busy, alert };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? '');

const TABS = ['me', 'security', 'devices', 'keys', 'data'] as const;
type Tab = (typeof TABS)[number];
const TAB_UK = localized<Record<Tab, string>>({
  me: 'Особисте',
  security: 'Вхід і безпека',
  devices: 'Пристрої',
  keys: 'API-ключі',
  data: 'Мої дані',
});

export default function ProfilePage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((x) => x === params.get('tab')) ?? 'me';
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me') });
  const sec = useQuery({ queryKey: ['security'], queryFn: () => api<Security>('/me/security'), retry: false });
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Named[]>('/countries') });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const consent = useQuery({ queryKey: ['consent'], queryFn: () => api<Consent>('/auth/consent'), enabled: panel === 'consent' });
  const close = () => setPanel(null);
  const show = (p: Panel) => {
    setNote(null);
    setPanel(p);
  };
  const refresh = () => {
    for (const k of ['security', 'me', 'notifications']) void qc.invalidateQueries({ queryKey: [k] });
  };
  const done = (text: string) => {
    setNote(text);
    close();
    refresh();
  };

  if (me.isLoading) return <p>{t('Завантаження…')}</p>;
  if (me.error || !me.data) return <p className="error">{errorText(me.error)}</p>;
  const m = me.data;
  const s = sec.data;
  const country = countries.data?.find((c) => c.code === m.country_code);
  const personal = m.role === 'ANALYST' && !m.organization;
  const change = (p: Panel) => (
    <button type="button" onClick={() => show(p)}>
      {t('Змінити')}
    </button>
  );

  return (
    <section className="profile">
      <h1>{m.display_name}</h1>
      <div className="split">
        <ul className="picker" aria-label={t('Розділи профілю')}>
          {TABS.map((x) => (
            <li key={x}>
              <button
                type="button"
                aria-pressed={tab === x}
                onClick={() => {
                  setNote(null);
                  setParams(x === 'me' ? {} : { tab: x }, { replace: true });
                }}
              >
                {TAB_UK[x]}
              </button>
            </li>
          ))}
        </ul>
        <div>
          <h2>{TAB_UK[tab]}</h2>
          {note && (
            <p className="ok" role="status">
              {note}
            </p>
          )}

          {tab === 'me' && (
            <>
              <Row label={t('Нікнейм')} action={change('edit')}>
                {m.nickname}
              </Row>
              <Row label={t('ПІБ')} action={change('edit')}>
                {m.full_name ?? '—'}
              </Row>
              <Row label={t('Країна')} action={personal && change('edit')}>
                {country ? nm(country) : m.country_code}
              </Row>
              <Row label={t('Роль')}>{roleName(m.role)}</Row>
              {personal ? (
                <OrgRow r={m.organization_request} onApply={() => show('org')} />
              ) : (
                <>
                  {m.organization && <Row label={t('Організація')}>{m.organization.name}</Row>}
                  <Row label={t('Посада')} action={change('edit')}>
                    {m.position || '—'}
                  </Row>
                  <p className="hint">{t('Роль, організацію й країну підтверджує адміністратор, тому тут їх не змінити.')}</p>
                </>
              )}
              <div className="danger-zone">
                <button type="button" className="danger" onClick={() => show('delete')}>
                  {t('Видалити обліковий запис…')}
                </button>
              </div>
            </>
          )}

          {tab === 'security' && (
            <>
              <Row label="E-mail" action={change('email')}>
                {m.email}
                {s?.pending_email && (
                  <small className="status wait">
                    {t('{email} чекає підтвердження з листа', { email: s.pending_email })}{' '}
                    <button type="button" className="link" onClick={() => void post('/me/email/cancel').then(refresh)}>
                      {t('Скасувати')}
                    </button>
                  </small>
                )}
              </Row>
              <Row label={t('Пароль')} action={change('password')}>
                ••••••••••
              </Row>
              {s && (
                <Row label={t('Останні спроби входу')}>
                  <ul className="logins">
                    {s.logins.map((l) => (
                      <li key={l.at} className={l.result === 'SUCCESS' ? 'status good' : 'status bad'}>
                        {fmtTime(l.at)}
                        {l.result !== 'SUCCESS' && ` · ${t('неправильний пароль')}`}
                      </li>
                    ))}
                  </ul>
                </Row>
              )}
            </>
          )}

          {tab === 'devices' && s && <Devices sessions={s.sessions} onDone={done} />}
          {tab === 'keys' && <ApiKeys role={m.role} />}

          {tab === 'data' && (
            <>
              <DataNow />
              <Row
                label={t('Згода')}
                action={
                  <button type="button" onClick={() => show('consent')}>
                    {t('Прочитати')}
                  </button>
                }
              >
                {t('версія {n}', { n: m.consent.accepted_version ?? '—' })}
                {m.consent.accepted_at && `, ${fmtDay(m.consent.accepted_at)}`}
              </Row>
            </>
          )}
        </div>
      </div>

      <ConsentDialog consent={consent.data} open={panel === 'consent'} onClose={close} />
      <Sheet title={t('Змінити особисті дані')} open={panel === 'edit'} onClose={close}>
        <EditForm m={m} personal={personal} countries={countries.data ?? []} onDone={() => done(t('Зміни збережено.'))} />
      </Sheet>
      <Sheet title={t('Заявка представника організації')} open={panel === 'org'} onClose={close} keep>
        <OrgForm name={m.full_name} onDone={() => done(t('Заявку передано адміністратору.'))} />
      </Sheet>
      <Sheet title={t('Змінити e-mail')} open={panel === 'email'} onClose={close}>
        <EmailForm onDone={done} />
      </Sheet>
      <Sheet title={t('Змінити пароль')} open={panel === 'password'} onClose={close}>
        <PasswordForm onDone={done} />
      </Sheet>
      <Sheet title={t('Видалити обліковий запис')} open={panel === 'delete'} onClose={close}>
        <DeleteForm email={m.email} />
      </Sheet>
    </section>
  );
}

function Devices({ sessions, onDone }: { sessions: SessionRow[]; onDone: (text: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const end = (path: string, text: string) =>
    void post(path)
      .then(() => onDone(text))
      .catch((err: unknown) => setError(errorText(err)));
  const list = [...sessions].sort((a, b) => Number(b.current) - Number(a.current));
  return (
    <>
      <p className="hint">{t('Не впізнаєте пристрій? Завершіть вхід і змініть пароль.')}</p>
      {error && <p className="error">{error}</p>}
      {list.map((x) => (
        <Row
          key={x.id}
          device
          label={x.device ?? t('невідомий пристрій')}
          action={
            x.current ? (
              <span className="status good">{t('цей пристрій')}</span>
            ) : (
              <button type="button" onClick={() => end(`/me/sessions/${x.id}/revoke`, t('Вхід завершено.'))}>
                {t('Завершити')}
              </button>
            )
          }
        >
          {t('вхід {date}', { date: fmtTime(x.started_at) })}
          {!x.current && <small>{t('активність {date}', { date: fmtTime(x.last_active) })}</small>}
        </Row>
      ))}
      {list.length > 2 && (
        <div className="actions">
          <button type="button" className="danger" onClick={() => end('/me/sessions/revoke-others', t('Інші входи завершено.'))}>
            {t('Завершити всі інші')}
          </button>
        </div>
      )}
    </>
  );
}

/** Особистий запис: стан заявки представника організації й кнопка її подати (S-59). */
function OrgRow({ r, onApply }: { r: OrgRequest | null; onApply: () => void }) {
  const open = r?.status === 'PENDING' || (r?.status === 'NEEDS_CLARIFICATION' && r.clarification_answered);
  const asks = r?.status === 'NEEDS_CLARIFICATION' && !r.clarification_answered;
  return (
    <Row
      label={t('Організація')}
      action={
        (!r || r.status === 'REJECTED') && (
          <button type="button" onClick={onApply}>
            {r ? t('Подати знову') : t('Подати заявку')}
          </button>
        )
      }
    >
      {r?.organization_name ?? t('працюєте від себе, з відкритими даними')}
      {open && <small className="status wait">{t('заявка на розгляді, подана {date}', { date: fmtDay(r.submitted_at) })}</small>}
      {asks && (
        <small className="status wait">
          {t('адміністратор питає: «{text}». Посилання для відповіді — у листі', { text: r.clarification_note })}
        </small>
      )}
      {r?.status === 'REJECTED' && <small className="status bad">{t('відхилено: {text}', { text: r.decision_reason })}</small>}
    </Row>
  );
}

function OrgForm({ name, onDone }: { name: string | null; onDone: () => void }) {
  const qc = useQueryClient();
  const f = useSubmit(async (data) => {
    await api('/me/organization-request', { method: 'POST', body: cleanOrgForm(data) });
    for (const k of ['me', 'data-stages']) void qc.invalidateQueries({ queryKey: [k] });
    onDone();
  });
  return (
    <form className="form" onSubmit={f.submit}>
      <p className="hint">{t('Відкриє заявки на закриті дані й завантаження наборів. Рішення — за адміністратором.')}</p>
      <OrgFields name={name} />
      {f.alert}
      <button type="submit" disabled={f.busy}>
        {t('Надіслати')}
      </button>
    </form>
  );
}

function EditForm({ m, personal, countries, onDone }: { m: Me; personal: boolean; countries: Named[]; onDone: () => void }) {
  const applied = m.organization_request?.status;
  const nameRequired = !personal || applied === 'PENDING' || applied === 'NEEDS_CLARIFICATION';
  const qc = useQueryClient();
  const f = useSubmit(async (data) => {
    const body = {
      nickname: str(data, 'nickname'),
      full_name: str(data, 'full_name') || null,
      ...(personal ? { country_code: str(data, 'country_code') } : { position: str(data, 'position') || null }),
    };
    const me = await api<Me>('/me', { method: 'PATCH', body: JSON.stringify(body) });
    qc.setQueryData(['me'], me);
    renameUser(me.display_name); // ім'я в меню
    onDone();
  });
  return (
    <form className="form" onSubmit={f.submit}>
      <label>
        {t('Нікнейм (3–30 знаків: літери, цифри, . _ -)')}
        <input name="nickname" defaultValue={m.nickname} required minLength={3} maxLength={30} autoComplete="nickname" spellCheck={false} />
      </label>
      <label>
        {nameRequired ? t('ПІБ') : t('ПІБ (необов’язково)')}
        <input name="full_name" defaultValue={m.full_name ?? ''} required={nameRequired} minLength={2} maxLength={200} autoComplete="name" />
      </label>
      {personal ? (
        <label>
          {t('Країна')}
          <Select name="country_code" defaultValue={m.country_code}>
            {countries
              .filter((c) => c.is_active !== false || c.code === m.country_code)
              .sort(byName)
              .map((c) => (
                <option key={c.code} value={c.code}>
                  {nm(c)}
                </option>
              ))}
          </Select>
        </label>
      ) : (
        <label>
          {t('Посада')}
          <input name="position" defaultValue={m.position ?? ''} maxLength={200} autoComplete="organization-title" />
        </label>
      )}
      {f.alert}
      <button type="submit" disabled={f.busy}>
        {t('Зберегти')}
      </button>
    </form>
  );
}

function EmailForm({ onDone }: { onDone: (text: string) => void }) {
  const f = useSubmit(async (data) => {
    const r = await post<{ message: string }>('/me/email', { new_email: str(data, 'new_email'), password: str(data, 'password') });
    onDone(t(r.message));
  });
  return (
    <form className="form" onSubmit={f.submit}>
      <p className="hint">{t('На нову адресу прийде посилання, на поточну — попередження. Після підтвердження увійдіть знову.')}</p>
      <label>
        {t('Нова адреса')}
        <input name="new_email" type="email" required maxLength={254} autoComplete="email" />
      </label>
      <label>
        {t('Поточний пароль')}
        <input name="password" type="password" required autoComplete="current-password" />
      </label>
      {f.alert}
      <button type="submit" disabled={f.busy}>
        {t('Надіслати посилання')}
      </button>
    </form>
  );
}

function PasswordForm({ onDone }: { onDone: (text: string) => void }) {
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const rules: [string, boolean][] = [
    [t('щонайменше 10 символів'), p1.length >= 10],
    [t('є літера'), /\p{L}/u.test(p1)],
    [t('є цифра'), /\d/.test(p1)],
    [t('обидва паролі однакові'), p1 !== '' && p1 === p2],
  ];
  const f = useSubmit(async (data) => {
    await post('/me/password', { current_password: str(data, 'current'), new_password: p1 });
    onDone(t('Пароль змінено, інші входи завершено.'));
  });
  return (
    <form className="form" onSubmit={f.submit}>
      <label>
        {t('Поточний пароль')}
        <input name="current" type="password" required autoComplete="current-password" />
      </label>
      <label>
        {t('Новий пароль')}
        <input type="password" required autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} />
      </label>
      <label>
        {t('Повторіть пароль')}
        <input type="password" required autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} />
      </label>
      <ul className="pw-rules">
        {rules.map(([text, ok]) => (
          <li key={text} className={ok ? 'status good' : 'status'}>
            {text}
          </li>
        ))}
      </ul>
      {f.alert}
      <button type="submit" disabled={f.busy || rules.some(([, ok]) => !ok)}>
        {t('Змінити пароль')}
      </button>
    </form>
  );
}

const STAGE_UK = localized<Record<string, string>>({
  profile: 'Нікнейм, ПІБ, e-mail, країна',
  work: 'Організація, посада, мета',
  document: 'Документ верифікації',
  consent: 'Записи згоди',
  exchange: 'Заявки, дозволи, вивантаження',
  sessions: 'Входи',
  notifications: 'Сповіщення',
  audit: 'Слід у журналі аудиту (без імені)',
});
const KEEP_UK = localized<Record<string, string>>({
  profile: 'поки користуєтесь + 30 днів',
  work: 'поки користуєтесь + 30 днів',
  document: '30 днів після рішення',
  consent: 'строк облікового запису + 3 роки',
  exchange: '3 роки',
  sessions: '30 днів після завершення',
  notifications: '180 днів',
  audit: '3 роки',
});

/** Етапи рахує сервер із бази: видалене показано видаленим, а не «ще 30 днів». */
function DataNow() {
  const stages = useQuery({ queryKey: ['data-stages'], queryFn: () => api<Stage[]>('/me/data-stages'), staleTime: 0 });
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = (s: Stage) => {
    if (s.state === 'DELETED') return t('видалено');
    if (s.state === 'NONE') return t('немає');
    const n = s.count === null ? t('зберігається') : t('записів: {n}', { n: s.count });
    if (s.key === 'notifications' && s.until) return `${n}, ${t('найстаріші — до {date}', { date: fmtDay(s.until) })}`;
    return s.until ? `${n}, ${t('до {date}', { date: fmtDay(s.until) })}` : n;
  };
  return (
    <>
      <p className="hint">
        <Link to="/about#life">{t('Як живуть ваші дані')}</Link>
      </p>
      {stages.data && <p className="hint">{t('Стан на {date}', { date: fmtTime(new Date(stages.dataUpdatedAt).toISOString()) })}</p>}
      {stages.error && <p className="error">{errorText(stages.error)}</p>}
      <ul className="stages">
        {stages.data?.map((s) => (
          <li key={s.key} className={s.state === 'STORED' ? undefined : 'gone'}>
            <b>{STAGE_UK[s.key] ?? s.key}</b>
            <span className={s.state === 'STORED' ? 'status good' : 'status'}>{state(s)}</span>
            <small>{KEEP_UK[s.key]}</small>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="primary"
        onClick={() =>
          void blobFetch('/me/export')
            .then((h) => setSaved(h.get('x-content-sha256')))
            .catch((err: unknown) => setError(errorText(err)))
        }
      >
        {t('Завантажити копію (JSON)')}
      </button>
      {saved && <p className="hint">{t('Файл збережено. SHA-256: {hash}', { hash: saved })}</p>}
      {error && <p className="error">{error}</p>}
    </>
  );
}

function DeleteForm({ email }: { email: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [reason, setReason] = useState('DELETE_ACCOUNT');
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState('');
  const f = useSubmit(async (data) => {
    await post('/me/delete', {
      password: str(data, 'password'),
      confirm_email: typed,
      reason,
      confirm_data_deletion: confirm,
    });
    // спершу йдемо із захищеної сторінки, інакше вона сама перекине на вхід
    navigate('/', {
      replace: true,
      state: { notice: t('Обліковий запис деактивовано. Персональні дані буде анонімізовано через 30 днів.') },
    });
    clearSession();
    qc.clear();
  });
  const same = typed.trim().toLowerCase() === email.toLowerCase();
  return (
    <form className="form" onSubmit={f.submit}>
      <ul className="consequences">
        <li>{t('Доступ закриється одразу на всіх пристроях.')}</li>
        <li>{t('Чинні дозволи та API-ключі перестануть діяти.')}</li>
        <li>{t('Через 30 днів ПІБ, e-mail та інші особисті дані буде стерто назавжди.')}</li>
        <li>{t('Скасувати видалення або відновити запис неможливо.')}</li>
      </ul>
      <fieldset>
        <legend>{t('Причина')}</legend>
        <label className="inline">
          <input type="radio" checked={reason === 'DELETE_ACCOUNT'} onChange={() => setReason('DELETE_ACCOUNT')} />
          {t('Більше не користуюся платформою')}
        </label>
        <label className="inline">
          <input type="radio" checked={reason === 'WITHDRAW_CONSENT'} onChange={() => setReason('WITHDRAW_CONSENT')} />
          {t('Відкликаю згоду на обробку персональних даних')}
        </label>
      </fieldset>
      <label className="inline">
        <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
        {t('Дані, отримані за дозволами, я видалив(-ла)')}
      </label>
      <label>
        {t('Щоб підтвердити, введіть свою адресу: {email}', { email })}
        <input value={typed} onChange={(e) => setTyped(e.target.value)} required autoComplete="off" spellCheck={false} />
      </label>
      <label>
        {t('Пароль')}
        <input name="password" type="password" required autoComplete="current-password" />
      </label>
      {f.alert}
      <button type="submit" className="danger" disabled={!confirm || !same || f.busy}>
        {t('Видалити назавжди')}
      </button>
    </form>
  );
}

type ApiKeyRow = { id: string; prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null };
const MAX_KEYS = 3;

// FR-12 (читання даних через REST API), FR-37 (постачальник — ще й завантаження наборів). Повний ключ показується один раз.
function ApiKeys({ role }: { role: string }) {
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: () => api<ApiKeyRow[]>('/me/api-keys'), retry: false });
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['api-keys'] });
  const active = keys.data?.filter((k) => !k.revoked_at) ?? [];

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      refresh();
    } catch (err) {
      setError(errorText(err));
    }
  }
  const create = () =>
    act(async () => {
      setCopied(false);
      setFresh((await post<{ key: string }>('/me/api-keys')).key);
    });

  const base = `${window.location.origin}/api`;
  const example = (key: string) =>
    role === 'DATA_PROVIDER'
      ? `curl -H "X-API-Key: ${key}" -F file=@data.csv -F dataset_id=… -F category_code=- \\\n  -F source_document_title=… -F source_methodology=… \\\n  -F source_responsible_person=… -F source_url=… ${base}/provider/uploads`
      : `curl -H "X-API-Key: ${key}" "${base}/datasets/…/observations?countries=UKR,POL"`;

  return (
    <>
      <p className="hint">
        {role === 'DATA_PROVIDER'
          ? t('Для ваших програм: читання даних і завантаження наборів. До {n} ключів, 60 запитів за хвилину.', { n: MAX_KEYS })
          : t('Для ваших програм (Python, R, Excel): лише читання даних. До {n} ключів, 60 запитів за хвилину.', { n: MAX_KEYS })}
      </p>
      {error && <p className="error">{error}</p>}
      {!fresh && active.length < MAX_KEYS && (
        <button type="button" onClick={() => void create()}>
          {t('Створити ключ')}
        </button>
      )}
      {fresh && (
        <div className="decide">
          <p className="warn">{t('Скопіюйте ключ зараз: більше його не буде видно.')}</p>
          <code className="hash">{fresh}</code>
          <pre>{example(fresh)}</pre>
          <button
            type="button"
            className="primary"
            onClick={() => void navigator.clipboard.writeText(fresh).then(() => setCopied(true))}
          >
            {copied ? t('Скопійовано') : t('Скопіювати ключ')}
          </button>{' '}
          <button type="button" onClick={() => setFresh(null)}>
            {t('Ключ збережено')}
          </button>
        </div>
      )}
      {active.map((k) => (
        <Row
          key={k.id}
          label={`${k.prefix}_…`}
          action={
            <button type="button" onClick={() => void act(() => post(`/me/api-keys/${k.id}/revoke`))}>
              {t('Відкликати')}
            </button>
          }
        >
          {t('створено {date}', { date: fmtDay(k.created_at) })} ·{' '}
          {k.last_used_at ? t('використано {date}', { date: fmtTime(k.last_used_at) }) : t('ще не використовувався')}
        </Row>
      ))}
    </>
  );
}
