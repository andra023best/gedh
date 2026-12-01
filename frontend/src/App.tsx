// Маршрути, банер «сервер прокидається», вікно нової версії згоди. Меню й перемикачі — components/Shell.tsx.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { fetchWithWake, type WakeProgress } from './api';
import ConsentText, { type Consent } from './components/ConsentText';
import Shell, { LangSuggestion } from './components/Shell';
import { detectLang, t, useLang } from './i18n';
import { RequireAuth } from './lib/auth';
import { useAuth } from './lib/authContext';
import { api, markConsentAccepted, post } from './lib/session';
import AboutPage, { Landing } from './pages/AboutPage';
import ConnectorsPage from './pages/ConnectorsPage';
import ReferencePage from './pages/ReferencePage';
import AdminRegistrationsPage from './pages/AdminRegistrationsPage';
import CoverageMap from './components/CoverageMap';
import { ComparePage, CountryPage, IndicatorPage } from './pages/AnalyticsPages';
import AuditPage from './pages/AuditPage';
import { CatalogPage } from './pages/DataPages';
import { DgReviewPage, ProviderPage } from './pages/DatasetPages';
import { GrantsPage, RequestsPage } from './pages/ExchangePages';
import LineagePage from './pages/LineagePage';
import LoginPage from './pages/LoginPage';
import NotificationsPage from './pages/NotificationsPage';
import ProfilePage from './pages/ProfilePage';
import RegisterPage from './pages/RegisterPage';
import SystemPage from './pages/SystemPage';
import UsersPage from './pages/UsersPage';
import { ConfirmEmailPage, ForgotPasswordPage, RegistrationClarificationPage, ResetPasswordPage, VerifyEmailPage } from './pages/TokenPages';

function WakeBanner() {
  const [wake, setWake] = useState<WakeProgress | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // Render Free засинає після 15 хв простою; перший запит «будить» сервер (нотатки, розд. 6)
    const timer = setTimeout(() => setWake({ attempt: 1, elapsedMs: 3000 }), 3000);
    fetchWithWake('/api/health', { onProgress: (p) => p.elapsedMs > 2500 && setWake(p) })
      .catch(() => setFailed(true))
      .finally(() => {
        clearTimeout(timer);
        setWake(null);
      });
    return () => clearTimeout(timer);
  }, []);
  if (failed) return <div className="banner error">{t('Сервер недоступний. Спробуйте оновити сторінку за хвилину.')}</div>;
  if (!wake) return null;
  return (
    <div className="banner">
      {t('Сервер прокидається після простою (безкоштовний хостинг), це триває до хвилини… {n} с', { n: Math.round(wake.elapsedMs / 1000) })}
    </div>
  );
}

function ConsentModal() {
  const { user, consentRequired } = useAuth();
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const accepted = () => {
    markConsentAccepted();
    void qc.invalidateQueries(); // запити, відхилені до згоди, повторюються
  };
  const [consent, setConsent] = useState<Consent | null>(null);
  useEffect(() => {
    if (consentRequired) void api<Consent>('/auth/consent').then(setConsent);
  }, [consentRequired]);
  // у профілі вікна немає: там можна відмовитись — завантажити копію даних і видалити обліковий запис
  if (!user || !consentRequired || !consent || pathname === '/profile') return null;
  // UC-03 AC2: текст згоди змінено — показати нову версію (DG-10)
  return (
    <div className="modal" role="dialog" aria-modal="true">
      <div className="modal-body">
        <h2>{t('Оновлено текст згоди (версія {v})', { v: consent.text_version })}</h2>
        <ConsentText consent={consent} />
        <button onClick={() => void post('/me/consent', { text_version: consent.text_version }).then(accepted)}>
          {t('Приймаю')}
        </button>{' '}
        <Link to="/profile">{t('Не приймаю — перейти до видалення облікового запису')}</Link>
      </div>
    </div>
  );
}

function HomePage() {
  const { user, ready } = useAuth();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  if (!ready) return <p className="hint">{t('Завантаження…')}</p>;
  // S-36: гостю — лише опис платформи й реєстрація; карта, каталог і дані — після входу
  if (!user) return <Landing notice={notice} />;
  return (
    <section>
      {notice && <p className="ok">{notice}</p>}
      <CoverageMap />
    </section>
  );
}

export default function App() {
  useLang(); // зміна мови перемальовує все дерево без перезавантаження сторінки (NFR-22)
  useEffect(() => void detectLang(), []);
  return (
    <>
      <WakeBanner />
      <LangSuggestion />
      <ConsentModal />
      <Shell>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/registration-clarification" element={<RegistrationClarificationPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/confirm-email" element={<ConfirmEmailPage />} />
          <Route
            path="/notifications"
            element={
              <RequireAuth>
                <NotificationsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/datasets/:id/lineage"
            element={
              <RequireAuth>
                <LineagePage />
              </RequireAuth>
            }
          />
          <Route
            path="/profile"
            element={
              <RequireAuth>
                <ProfilePage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/registrations"
            element={
              <RequireAuth roles={['ADMIN']}>
                <AdminRegistrationsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/users"
            element={
              <RequireAuth roles={['ADMIN']}>
                <UsersPage />
              </RequireAuth>
            }
          />
          <Route path="/about" element={<AboutPage />} />
          <Route
            path="/admin/connectors"
            element={
              <RequireAuth roles={['ADMIN']}>
                <ConnectorsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/reference"
            element={
              <RequireAuth roles={['ADMIN']}>
                <ReferencePage />
              </RequireAuth>
            }
          />
          <Route
            path="/catalog"
            element={
              <RequireAuth>
                <CatalogPage />
              </RequireAuth>
            }
          />
          <Route
            path="/indicators/:code"
            element={
              <RequireAuth>
                <IndicatorPage />
              </RequireAuth>
            }
          />
          <Route
            path="/countries/:code"
            element={
              <RequireAuth>
                <CountryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/compare"
            element={
              <RequireAuth>
                <ComparePage />
              </RequireAuth>
            }
          />
          <Route
            path="/data"
            element={<Navigate to="/catalog" replace />} // S-49: сторінку об'єднано з каталогом
          />
          <Route
            path="/provider"
            element={
              <RequireAuth roles={['DATA_PROVIDER']}>
                <ProviderPage />
              </RequireAuth>
            }
          />
          <Route
            path="/dg/review"
            element={
              <RequireAuth roles={['DG_OFFICER']}>
                <DgReviewPage />
              </RequireAuth>
            }
          />
          <Route
            path="/audit"
            element={
              <RequireAuth roles={['DG_OFFICER']}>
                <AuditPage />
              </RequireAuth>
            }
          />
          <Route
            path="/requests"
            element={
              <RequireAuth roles={['ORG_REPRESENTATIVE', 'ADMIN', 'DATA_PROVIDER']}>
                <RequestsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/grants"
            element={
              <RequireAuth roles={['ORG_REPRESENTATIVE', 'ADMIN', 'DATA_PROVIDER', 'DG_OFFICER']}>
                <GrantsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/system"
            element={
              <RequireAuth roles={['ADMIN']}>
                <SystemPage />
              </RequireAuth>
            }
          />
          <Route path="*" element={<p>{t('Сторінку не знайдено.')}</p>} />
        </Routes>
      </Shell>
    </>
  );
}
