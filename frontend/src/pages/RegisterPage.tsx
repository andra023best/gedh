// UC-01 «Зареєструвати обліковий запис» (FR-01, FR-02, FR-04; DG-09, DG-10).
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ConsentDialog, type Consent } from '../components/ConsentText';
import { byName, nm, t } from '../i18n';
import { errorText } from '../lib/messages';
import { api, ApiError } from '../lib/session';

type Country = { code: string; name_ua: string; name_en?: string; is_active?: boolean };
type Org = { id: string; name: string; country_code: string };

const OTHER = '__other__';

export default function RegisterPage() {
  const countries = useQuery({
    queryKey: ['countries'],
    // лише активні країни: деактивовану адміністратором країну обрати не можна (S-41)
    queryFn: async () =>
      (await api<Country[]>('/countries'))
        .filter((c) => c.is_active !== false),
  });
  const orgs = useQuery({ queryKey: ['organizations'], queryFn: () => api<Org[]>('/organizations') });
  const consent = useQuery({ queryKey: ['consent'], queryFn: () => api<Consent>('/auth/consent') });

  const [accountType, setAccountType] = useState<'INDIVIDUAL' | 'ORGANIZATION_MEMBER'>('INDIVIDUAL');
  const [orgChoice, setOrgChoice] = useState('');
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
    form.set('account_type', accountType);
    form.set('consent_accepted', String(consentAccepted));
    form.set('consent_text_version', consent.data?.text_version ?? '');
    if (accountType === 'ORGANIZATION_MEMBER' && orgChoice && orgChoice !== OTHER) form.set('organization_id', orgChoice);
    if (accountType !== 'ORGANIZATION_MEMBER' || orgChoice !== OTHER) form.delete('organization_name');
    const doc = form.get('verification_document');
    if (doc instanceof File && doc.size === 0) form.delete('verification_document');
    if (accountType !== 'ORGANIZATION_MEMBER') form.delete('verification_document');
    setBusy(true);
    try {
      const res = await api<{ message: string }>('/auth/register', { method: 'POST', body: form });
      setDone(res.message);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && Array.isArray(err.body.detail)) {
        setError(t('Перевірте заповнення полів: ПІБ (≥ 2 символи), мета використання (≥ 10 символів).'));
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
        <p>{t('Посилання в листі дійсне 24 год. Якщо листа немає, перевірте «Спам». Після підтвердження e-mail заявку розгляне адміністратор.')}</p>
      </section>
    );
  }

  return (
    <section className="narrow">
      <h1>{t('Реєстрація')}</h1>
      <form onSubmit={submit} className="form">
        <label>{t('ПІБ')}<input name="full_name" required minLength={2} maxLength={200} />
        </label>
        <label>
          E-mail
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label>{t('Пароль (≥ 10 символів, літери й цифри)')}<input name="password" type="password" required minLength={10} autoComplete="new-password" />
        </label>
        <label>{t('Повторіть пароль')}<input name="password2" type="password" required autoComplete="new-password" />
        </label>
        <label>{t('Країна')}<select name="country_code" required defaultValue="">
            <option value="" disabled>{t('— оберіть —')}</option>
            {/* абетка обраної мови (Є, І, Ї на своїх місцях) — порядок у БД залежить від її налаштувань */}
            {[...(countries.data ?? [])].sort(byName).map((c) => (
              <option key={c.code} value={c.code}>
                {nm(c)}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>{t('Тип облікового запису')}</legend>
          <label className="inline">
            <input
              type="radio"
              checked={accountType === 'INDIVIDUAL'}
              onChange={() => setAccountType('INDIVIDUAL')}
            />
            {t('Індивідуальний аналітик (відкриті дані)')}
          </label>
          <label className="inline">
            <input
              type="radio"
              checked={accountType === 'ORGANIZATION_MEMBER'}
              onChange={() => setAccountType('ORGANIZATION_MEMBER')}
            />
            {t('Представник організації (заявки на закриті дані, завантаження наборів)')}
          </label>
        </fieldset>
        {accountType === 'ORGANIZATION_MEMBER' && (
          <>
            <label>{t('Організація')}<select value={orgChoice} onChange={(e) => setOrgChoice(e.target.value)} required>
                <option value="" disabled>{t('— оберіть —')}</option>
                {orgs.data?.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.country_code})
                  </option>
                ))}
                <option value={OTHER}>{t('Моєї організації немає в списку')}</option>
              </select>
            </label>
            {orgChoice === OTHER && (
              <label>{t('Назва організації')}<input name="organization_name" required maxLength={200} />
              </label>
            )}
            <label>{t('Документ, що підтверджує працевлаштування (PDF, PNG або JPEG до 2 МБ). Не потрібен, якщо e-mail на домені організації.')}<input name="verification_document" type="file" accept=".pdf,.png,.jpg,.jpeg" />
            </label>
          </>
        )}
        <label>{t('Посада (необов\'язково)')}<input name="position" maxLength={200} />
        </label>
        <label>{t('Мета використання платформи')}<textarea name="purpose" required minLength={10} maxLength={2000} rows={3} />
        </label>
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
