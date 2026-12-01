// UC-01 «Зареєструвати обліковий запис» (FR-01, FR-02, FR-04; DG-09, DG-10). Особистий запис — без адміністратора;
// поля організації з'являються, лише якщо людина її представляє (S-59).
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ConsentDialog, type Consent } from '../components/ConsentText';
import { byName, nm, t } from '../i18n';
import { errorText } from '../lib/messages';
import { cleanOrgForm } from '../lib/orgForm';
import { api, ApiError } from '../lib/session';
import OrgFields from '../components/OrgFields';
import Select from '../components/Select';

type Country = { code: string; name_ua: string; name_en?: string; is_active?: boolean };

export default function RegisterPage() {
  const countries = useQuery({
    queryKey: ['countries'],
    // лише активні країни: деактивовану адміністратором країну обрати не можна (S-41)
    queryFn: async () =>
      (await api<Country[]>('/countries'))
        .filter((c) => c.is_active !== false),
  });
  const consent = useQuery({ queryKey: ['consent'], queryFn: () => api<Consent>('/auth/consent') });

  const [member, setMember] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    if (form.get('password') !== form.get('password2')) {
      setError(t('Паролі не збігаються.'));
      return;
    }
    form.delete('password2');
    form.set('account_type', member ? 'ORGANIZATION_MEMBER' : 'INDIVIDUAL');
    form.set('consent_accepted', String(consentAccepted));
    form.set('consent_text_version', consent.data?.text_version ?? '');
    cleanOrgForm(form);
    setBusy(true);
    try {
      const res = await api<{ message: string }>('/auth/register', { method: 'POST', body: form });
      setDone(res.message);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && Array.isArray(err.body.detail)) {
        setError(t('Перевірте заповнення полів.'));
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section className="narrow">
        <h1>{t('Перевірте пошту')}</h1>
        <p>{t(done)}</p>
        <p>{t('Посилання в листі дійсне 24 год. Якщо листа немає, перевірте «Спам». Без підтвердження введені дані стираємо.')}</p>
        {member && <p>{t('Після підтвердження відкриті дані доступні одразу, а заявку організації розгляне адміністратор.')}</p>}
      </section>
    );
  }

  return (
    <section className="narrow">
      <h1>{t('Реєстрація')}</h1>
      <form onSubmit={submit} className="form">
        <label>
          {t('Нікнейм (3–30 знаків: літери, цифри, . _ -)')}
          <input name="nickname" required minLength={3} maxLength={30} autoComplete="nickname" spellCheck={false} />
        </label>
        <label>
          E-mail
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label>{t('Пароль (≥ 10 символів, літери й цифри)')}<input name="password" type="password" required minLength={10} autoComplete="new-password" />
        </label>
        <label>{t('Повторіть пароль')}<input name="password2" type="password" required autoComplete="new-password" />
        </label>
        <label>{t('Країна')}<Select name="country_code" required defaultValue="">
            <option value="" disabled>{t('— оберіть —')}</option>
            {/* абетка обраної мови (Є, І, Ї на своїх місцях) — порядок у БД залежить від її налаштувань */}
            {[...(countries.data ?? [])].sort(byName).map((c) => (
              <option key={c.code} value={c.code}>
                {nm(c)}
              </option>
            ))}
          </Select>
        </label>
        <div>
          <label className="inline">
            <input type="checkbox" checked={member} onChange={(e) => setMember(e.target.checked)} />
            {t('Я представляю організацію')}
          </label>
          <p className="hint">{t('Для заявок на закриті дані й завантаження наборів. Відкриті дані доступні й без цього.')}</p>
        </div>
        {member ? (
          <OrgFields name="" />
        ) : (
          <label>
            {t('ПІБ (необов’язково, можна додати чи змінити пізніше)')}
            <input name="full_name" maxLength={200} autoComplete="name" />
          </label>
        )}
        {/* пастка для ботів (S-59): людина цього поля не бачить, менеджерам паролів — не заповнювати */}
        <input
          className="trap"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          data-lpignore="true"
          data-1p-ignore="true"
          data-bwignore="true"
        />
        {/* S-46: галочка й посилання; повний текст — в окремому вікні (DG-09, DG-10) */}
        <div className="consent-row">
          <input
            id="consent"
            type="checkbox"
            required
            checked={consentAccepted}
            onChange={(e) => setConsentAccepted(e.target.checked)}
          />
          <span>
            <label htmlFor="consent">{t('Я ознайомився(-лася) з текстом і надаю згоду:')}</label>{' '}
            <button type="button" className="link" onClick={() => setReading(true)}>
              {t('згода на обробку персональних даних')}
            </button>{' '}
            <small className="hint">({t('версія {n}', { n: consent.data?.text_version ?? '…' })})</small>
          </span>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || !consent.data}>
          {busy ? t('Надсилання…') : t('Зареєструватися')}
        </button>
      </form>
      <ConsentDialog consent={consent.data} open={reading} onClose={() => setReading(false)} />
      <p>
        {t('Уже маєте обліковий запис?')} <Link to="/login">{t('Увійти')}</Link>
      </p>
    </section>
  );
}
