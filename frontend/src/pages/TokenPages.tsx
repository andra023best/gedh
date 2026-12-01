// Сторінки за одноразовими посиланнями з листів: підтвердження e-mail (UC-01) і уточнення заявки (UC-02 AC1).
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { t } from '../i18n';
import { errorText } from '../lib/messages';
import { api, ApiError, clearSession, getUser, post } from '../lib/session';
import FileDrop from '../components/FileDrop';

// Токен одноразовий, а сторінка може змонтуватися двічі (StrictMode, зміна каркаса після виходу чи входу),
// тому запит — один на посилання, і обидва рази показуємо його відповідь.
const confirmations = new Map<string, Promise<{ message: string }>>();
function confirmOnce(path: string, token: string) {
  const job = confirmations.get(token) ?? post<{ message: string }>(path, { token });
  confirmations.set(token, job);
  return job;
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<{ ok: boolean; text: string; expired?: boolean } | null>(null);
  const [email, setEmail] = useState('');
  const [resent, setResent] = useState(false);

  useEffect(() => {
    confirmOnce('/auth/verify-email', token)
      .then((r) => setState({ ok: true, text: t(r.message) }))
      .catch((err) =>
        setState({ ok: false, text: errorText(err), expired: err instanceof ApiError && err.code === 'TOKEN_EXPIRED' }),
      );
  }, [token]);

  async function resend(e: FormEvent) {
    e.preventDefault();
    await post('/auth/resend-verification', { email }).catch(() => undefined);
    setResent(true);
  }

  return (
    <section className="narrow">
      <h1>{t('Підтвердження e-mail')}</h1>
      {!state && <p>{t('Перевірка посилання…')}</p>}
      {state && <p className={state.ok ? 'ok' : 'error'}>{state.text}</p>}
      {state?.expired && !resent && (
        <form onSubmit={resend} className="form">
          <label>{t('Надіслати новий лист на адресу')}<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button type="submit">{t('Надіслати')}</button>
        </form>
      )}
      {resent && <p>{t('Якщо адреса очікує підтвердження, новий лист уже в дорозі.')}</p>}
      <p>
        <Link to="/">{t('На головну')}</Link>
      </p>
    </section>
  );
}

export function RegistrationClarificationPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api<{ note: string }>(`/auth/registration-clarification/${encodeURIComponent(token)}`)
      .then((r) => setNote(r.note))
      .catch((err) => setError(errorText(err)));
  }, [token]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const doc = form.get('verification_document');
    if (doc instanceof File && doc.size === 0) form.delete('verification_document');
    try {
      await api(`/auth/registration-clarification/${encodeURIComponent(token)}`, { method: 'POST', body: form });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="narrow">
      <h1>{t('Уточнення заявки на реєстрацію')}</h1>
      {error && <p className="error">{error}</p>}
      {done && <p className="ok">{t('Відповідь передано адміністратору. Дякуємо!')}</p>}
      {note !== null && !done && (
        <form onSubmit={submit} className="form">
          <p>
            <strong>{t('Питання адміністратора:')}</strong> {note}
          </p>
          <label>{t('Ваша відповідь')}<textarea name="answer" required maxLength={2000} rows={4} />
          </label>
          <div>
            <p className="hint">{t('Документ (необов’язково)')}</p>
            <FileDrop small name="verification_document" accept=".pdf,.png,.jpg,.jpeg" hint={t('PDF, PNG або JPEG до 2 МБ')} />
          </div>
          <button type="submit">{t('Надіслати')}</button>
        </form>
      )}
    </section>
  );
}

// FR-35: запит посилання (однакова відповідь для будь-якого e-mail) і новий пароль за одноразовим посиланням (1 год).
export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      setSent(t((await post<{ message: string }>('/auth/password-reset/request', { email })).message));
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section className="narrow">
      <h1>{t('Відновлення пароля')}</h1>
      {sent ? (
        <p className="ok">{sent} {t('Посилання дійсне 1 годину.')}</p>
      ) : (
        <form onSubmit={submit} className="form">
          <label>{t('E-mail облікового запису')}<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <button type="submit">{t('Надіслати посилання')}</button>
        </form>
      )}
      <p>
        <Link to="/login">{t('Повернутися до входу')}</Link>
      </p>
    </section>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== repeat) return setState({ ok: false, text: t('Паролі не збігаються.') });
    try {
      const r = await post<{ message: string }>('/auth/password-reset/confirm', { token, password });
      setState({ ok: true, text: t(r.message) });
    } catch (err) {
      setState({ ok: false, text: errorText(err) });
    }
  }

  return (
    <section className="narrow">
      <h1>{t('Новий пароль')}</h1>
      {state?.ok ? (
        <p className="ok">
          {state.text} <Link to="/login">{t('Увійти')}</Link>
        </p>
      ) : (
        <form onSubmit={submit} className="form">
          <label>{t('Новий пароль (щонайменше 10 символів, літери й цифри)')}<input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label>{t('Повторіть пароль')}<input type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </label>
          {state && <p className="error">{state.text}</p>}
          <button type="submit">{t('Зберегти пароль')}</button>
          <p className="hint">{t('Після зміни пароля всі ваші сесії буде завершено — увійдіть знову.')}</p>
        </form>
      )}
    </section>
  );
}

// UC-21: нова адреса діє лише після посилання, надісланого на неї (S-56).
export function ConfirmEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    confirmOnce('/auth/confirm-email', token)
      .then((r) => {
        setState({ ok: true, text: t(r.message) });
        if (getUser()) clearSession(); // усі входи завершено, зокрема цей
      })
      .catch((err) => setState({ ok: false, text: errorText(err) }));
  }, [token]);
  return (
    <section className="narrow">
      <h1>{t('Нова адреса')}</h1>
      {!state && <p>{t('Перевірка посилання…')}</p>}
      {state && (
        <p className={state.ok ? 'ok' : 'error'}>
          {state.text} {state.ok && <Link to="/login">{t('Увійти')}</Link>}
        </p>
      )}
    </section>
  );
}
