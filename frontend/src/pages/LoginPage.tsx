// UC-03 «Увійти в систему» (FR-05).
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { t } from '../i18n';
import { errorText } from '../lib/messages';
import { login } from '../lib/session';

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
      // Після входу — на карту (S-44). Адресу розділу для окремих ролей не використовуємо: її міг лишити інший користувач
      const roleOnly = ['/admin', '/provider', '/dg', '/requests', '/grants', '/audit', '/system'].some((p) => from.startsWith(p));
      navigate(roleOnly ? '/' : from, { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="narrow">
      <h1>{t('Вхід')}</h1>
      <form onSubmit={submit} className="form">
        <label>
          E-mail
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          {t('Пароль')}
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? t('Вхід…') : t('Увійти')}
        </button>
      </form>
      <p>
        {t('Немає облікового запису?')} <Link to="/register">{t('Зареєструватися')}</Link>
      </p>
      <p>
        <Link to="/forgot-password">{t('Забули пароль?')}</Link>
      </p>
    </section>
  );
}
