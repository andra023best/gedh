// Каркас сторінок (S-44): бічне меню за роллю для входу, верхня смуга — для гостя; перемикачі теми й мови.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { dismissSuggestion, setLang, t, translate, useLang, useSuggestion, type Lang } from '../i18n';
import { useAuth } from '../lib/authContext';
import { roleName } from '../lib/messages';
import { api, logout, type Role } from '../lib/session';
import { setTheme, THEMES, useTheme } from '../lib/theme';
import type { Feed } from '../pages/NotificationsPage';
import Logo from './Logo';

const THEME_UK = { light: 'Біла', graphite: 'Графітова', blue: 'Синя' } as const;

export function Toggles() {
  const lang = useLang();
  const theme = useTheme();
  return (
    <div className="toggles">
      <div className="seg" role="group" aria-label={t('Мова')}>
        {(['uk', 'en'] as Lang[]).map((l) => (
          <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)} lang={l}>
            {l === 'uk' ? 'UA' : 'EN'}
            <span className="sr-only">{l === 'uk' ? ' — українська' : ' — English'}</span>
          </button>
        ))}
      </div>
      <div className="seg" role="group" aria-label={t('Тема')}>
        {THEMES.map((x) => (
          <button key={x} type="button" aria-pressed={theme === x} title={t(THEME_UK[x])} onClick={() => setTheme(x)}>
            <span className={`dot ${x}`} aria-hidden="true" />
            <span className="sr-only">{t(THEME_UK[x])}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Мова не відповідає країні за IP — один раз пропонуємо змінити, тією мовою, яку пропонуємо. */
export function LangSuggestion() {
  const next = useSuggestion();
  if (!next) return null;
  return (
    <div className="banner" role="status" lang={next}>
      {translate(next, 'Показати сайт українською мовою?', {})}
      <span>
        <button type="button" onClick={() => setLang(next)}>
          {translate(next, 'Змінити мову')}
        </button>{' '}
        <button type="button" onClick={dismissSuggestion}>
          {translate(next, 'Ні, дякую')}
        </button>
      </span>
    </div>
  );
}

type Item = { to: string; label: string; roles?: Role[]; except?: Role[] };
const GROUPS: { label: string; items: Item[] }[] = [
  {
    label: 'Аналітика',
    items: [
      { to: '/', label: 'Карта' },
      { to: '/catalog', label: 'Каталог' },
      { to: '/compare', label: 'Порівняння' },
    ],
  },
  {
    label: 'Обмін',
    items: [
      { to: '/requests', label: 'Заявки на дані', roles: ['ORG_REPRESENTATIVE', 'ADMIN', 'DATA_PROVIDER'] },
      { to: '/grants', label: 'Дозволи', except: ['ANALYST'] },
    ],
  },
  {
    label: 'Набори й контроль',
    items: [
      { to: '/provider', label: 'Мої набори', roles: ['DATA_PROVIDER'] },
      { to: '/dg/review', label: 'Перевірка наборів', roles: ['DG_OFFICER'] },
      { to: '/audit', label: 'Журнал аудиту', roles: ['DG_OFFICER'] },
    ],
  },
  {
    label: 'Адміністрування',
    items: [
      { to: '/admin/registrations', label: 'Заявки організацій', roles: ['ADMIN'] },
      { to: '/admin/users', label: 'Користувачі', roles: ['ADMIN'] },
      { to: '/admin/connectors', label: 'Конектори', roles: ['ADMIN'] },
      { to: '/admin/reference', label: 'Довідники', roles: ['ADMIN'] },
      { to: '/system', label: 'Стан системи', roles: ['ADMIN'] },
    ],
  },
  {
    label: 'Особисте',
    items: [
      { to: '/notifications', label: 'Сповіщення' },
      { to: '/profile', label: 'Профіль' },
      { to: '/about', label: 'Про платформу' },
    ],
  },
];

// FR-29: лічильник непрочитаних сповіщень; оновлюється раз на хвилину, поки вкладка відкрита
function Unread() {
  const feed = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<Feed>('/notifications?limit=100'),
    refetchInterval: 60_000,
  });
  const n = feed.data?.unread ?? 0;
  const by = feed.data?.unread_by_priority ?? {};
  const worst = by.CRITICAL ? 'critical' : by.ATTENTION ? 'attention' : ''; // колір точки — найвищий пріоритет
  if (!n) return null;
  return (
    <span className={`badge ${worst}`} aria-label={t('непрочитаних: {n}', { n })}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  const allowed = (i: Item) => (!i.roles || i.roles.includes(user.role)) && !i.except?.includes(user.role);
  return (
    <aside className={open ? 'side open' : 'side'} id="side">
      <Link to="/" aria-label="DataPale">
        <Logo />
      </Link>
      <button type="button" className="side-close" onClick={onClose}>
        {t('Закрити меню')}
      </button>
      <nav aria-label={t('Головне меню')}>
        {GROUPS.map((g) => ({ ...g, items: g.items.filter(allowed) }))
          .filter((g) => g.items.length)
          .map((g) => (
            <div key={g.label}>
              <h2>{t(g.label)}</h2>
              <ul>
                {g.items.map((i) => (
                  <li key={i.to}>
                    <NavLink to={i.to} end={i.to === '/'} onClick={onClose}>
                      {t(i.label)}
                      {i.to === '/notifications' && <Unread />}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </nav>
      <div className="side-foot">
        <Toggles />
        <div className="who">
          {user.display_name}
          <small>{roleName(user.role)}</small>
        </div>
        <button
          type="button"
          onClick={() => {
            navigate('/'); // спершу йдемо з захищеної сторінки, потім завершуємо сесію
            void logout();
          }}
        >
          {t('Вийти')}
        </button>
      </div>
    </aside>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  const skip = (
    <a className="skip" href="#content">
      {t('До вмісту сторінки')}
    </a>
  );
  if (!user)
    return (
      <div className={pathname === '/' ? 'guest landing' : 'guest'}>
        {skip}
        <header className="guest-bar">
          <Link to="/" aria-label="DataPale">
            <Logo />
          </Link>
          <nav aria-label={t('Головне меню')}>
            <NavLink to="/about">{t('Про платформу')}</NavLink>
            <NavLink to="/login">{t('Увійти')}</NavLink>
            <NavLink to="/register" className="btn">
              {t('Реєстрація')}
            </NavLink>
            <Toggles />
          </nav>
        </header>
        <main id="content" tabIndex={-1}>
          {children}
        </main>
      </div>
    );
  return (
    <div className="shell">
      {skip}
      <div className="mobile-bar">
        <Link to="/" aria-label="DataPale">
          <Logo />
        </Link>
        <button type="button" aria-expanded={open} aria-controls="side" onClick={() => setOpen(true)}>
          {t('Меню')}
        </button>
      </div>
      <Sidebar open={open} onClose={() => setOpen(false)} />
      <main id="content" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
