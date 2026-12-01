// Користувачі для адміністратора (S-59): знайти запис і заблокувати або розблокувати його з причиною.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import Sheet from '../components/Sheet';
import { fmtDay, nm, t } from '../i18n';
import { errorText, roleName, STATUS_UK } from '../lib/messages';
import { api, post } from '../lib/session';

type UserRow = {
  id: string;
  display_name: string;
  nickname: string;
  full_name: string | null;
  email: string;
  role: string;
  status: string;
  country_code: string;
  organization: { name: string } | null;
  created_at: string;
  blocked_at: string | null;
  blocked_reason: string | null;
  protected: boolean;
};
type Named = { code: string; name_ua: string; name_en?: string };
const PAGE = 50;

export default function UsersPage() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Named[]>('/countries') });
  const list = useQuery({
    queryKey: ['users', q, limit],
    queryFn: () => api<{ items: UserRow[]; total: number }>(`/admin/users?limit=${limit}&q=${encodeURIComponent(q)}`),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.items ?? [];
  const u = rows.find((x) => x.id === open);
  const country = countries.data?.find((c) => c.code === u?.country_code);

  function show(id: string) {
    setMsg(null);
    setReason('');
    setOpen(id);
  }
  async function act(path: string, body: unknown, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await post(`/admin/users/${open}/${path}`, body);
      setMsg({ ok: true, text: ok });
      setOpen(null);
      void qc.invalidateQueries({ queryKey: ['users'] });
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  const note = msg && (
    <p className={msg.ok ? 'ok' : 'error'} role="status">
      {msg.text}
    </p>
  );

  return (
    <section>
      <h1>{t('Користувачі')}</h1>
      <div className="filters">
        <label>
          {t('Нікнейм, ПІБ або e-mail')}
          <input
            type="search"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setLimit(PAGE);
            }}
          />
        </label>
      </div>
      {!open && note}
      {list.isLoading && <p>{t('Завантаження…')}</p>}
      {list.error && <p className="error">{errorText(list.error)}</p>}
      {list.data && rows.length === 0 && <p className="empty">{t('Нікого не знайдено.')}</p>}
      {rows.length > 0 && (
        <table className="log">
          <thead>
            <tr>
              <th>{t('Користувач')}</th>
              <th>{t('Роль')}</th>
              <th>{t('З нами з')}</th>
              <th>{t('Стан')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} className={x.status === 'BLOCKED' ? 'row off' : 'row'} onClick={() => show(x.id)}>
                <td className="wrap">
                  <button type="button" className="link">
                    {x.display_name}
                  </button>
                  <div className="hint">{x.email}</div>
                </td>
                <td>
                  {roleName(x.role)}
                  {x.organization && <div className="hint">{x.organization.name}</div>}
                </td>
                <td>{fmtDay(x.created_at)}</td>
                <td>
                  <span className={x.status === 'ACTIVE' ? 'status good' : 'status bad'}>{STATUS_UK[x.status] ?? x.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.data && list.data.total > rows.length && limit < 100 && (
        <p>
          <button type="button" onClick={() => setLimit(100)}>
            {t('Показати ще')}
          </button>
        </p>
      )}
      {list.data && list.data.total > 100 && limit >= 100 && (
        <p className="hint">{t('Показано 100 із {n}. Уточніть пошук.', { n: list.data.total })}</p>
      )}

      <Sheet title={u?.display_name ?? ''} open={Boolean(u)} onClose={() => setOpen(null)}>
        {u && (
          <>
            <dl className="kv">
              <dt>{t('Нікнейм')}</dt>
              <dd>{u.nickname}</dd>
              {u.full_name && (
                <>
                  <dt>{t('ПІБ')}</dt>
                  <dd>{u.full_name}</dd>
                </>
              )}
              <dt>E-mail</dt>
              <dd>{u.email}</dd>
              <dt>{t('Роль')}</dt>
              <dd>{roleName(u.role)}</dd>
              {u.organization && (
                <>
                  <dt>{t('Організація')}</dt>
                  <dd>{u.organization.name}</dd>
                </>
              )}
              <dt>{t('Країна')}</dt>
              <dd>{country ? nm(country) : u.country_code}</dd>
              {u.blocked_at && (
                <>
                  <dt>{t('Заблоковано')}</dt>
                  <dd>
                    {fmtDay(u.blocked_at)}. {u.blocked_reason}
                  </dd>
                </>
              )}
            </dl>
            {note}
            {u.protected ? (
              <p className="hint">{t('Адміністратора й DG-офіцера заблокувати не можна: вони контролюють одне одного.')}</p>
            ) : u.status === 'BLOCKED' ? (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void act('unblock', undefined, `${u.display_name}: ${t('доступ відновлено')}.`)}
              >
                {t('Розблокувати')}
              </button>
            ) : (
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act('block', { reason: reason.trim() }, `${u.display_name}: ${t('заблоковано')}.`);
                }}
              >
                <label>
                  {t('Причина блокування (≥ 5 символів)')}
                  <textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
                <p className="hint">{t('Усі входи завершаться одразу. Причину людина отримає листом, дію побачить DG-офіцер.')}</p>
                <button type="submit" className="danger" disabled={busy || reason.trim().length < 5}>
                  {t('Заблокувати')}
                </button>
              </form>
            )}
          </>
        )}
      </Sheet>
    </section>
  );
}
