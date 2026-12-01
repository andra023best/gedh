// Сповіщення в інтерфейсі (FR-29) з пріоритетом (S-57). Той самий текст приходить листом (FR-39).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { localized, locale, serverText, t } from '../i18n';
import { errorText } from '../lib/messages';
import { api, post } from '../lib/session';

export type Priority = 'INFO' | 'ATTENTION' | 'CRITICAL';
export type Notice = {
  id: string;
  kind: string;
  priority: Priority;
  title: string;
  text: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
};
export type Feed = { items: Notice[]; unread: number; unread_by_priority: Partial<Record<Priority, number>> };

const PRIORITIES: Priority[] = ['CRITICAL', 'ATTENTION', 'INFO'];
const NAME_UK = localized<Record<Priority, string>>({ CRITICAL: 'Критичні', ATTENTION: 'Потребують уваги', INFO: 'До відома' });
const ONE_UK = localized<Record<Priority, string>>({ CRITICAL: 'критично', ATTENTION: 'потребує уваги', INFO: 'до відома' });
const CLASS: Record<Priority, string> = { CRITICAL: 'status bad', ATTENTION: 'status wait', INFO: 'status good' };

const day = (s: string) => new Date(s).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const clock = (s: string) => new Date(s).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

export default function NotificationsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [only, setOnly] = useState<Priority | null>(null);
  const feed = useQuery({
    queryKey: ['notifications', only],
    queryFn: () => api<Feed>(`/notifications?limit=100${only ? `&priority=${only}` : ''}`),
    placeholderData: (x) => x,
  });
  const done = () => void qc.invalidateQueries({ queryKey: ['notifications'] });
  const readAll = useMutation({ mutationFn: () => post('/notifications/read-all'), onSuccess: done });
  const items = feed.data?.items ?? [];
  const unread = feed.data?.unread_by_priority ?? {};

  async function open(n: Notice) {
    if (!n.read_at) await post(`/notifications/${n.id}/read`).catch(() => undefined);
    done();
    if (n.link) navigate(n.link);
  }

  return (
    <section>
      <div className="page-head">
        <h1>{t('Сповіщення')}</h1>
        {(feed.data?.unread ?? 0) > 0 && (
          <button type="button" disabled={readAll.isPending} onClick={() => readAll.mutate()}>
            {t('Позначити всі прочитаними')}
          </button>
        )}
      </div>
      <div className="seg page-seg" role="group" aria-label={t('Пріоритет')}>
        <button type="button" aria-pressed={!only} onClick={() => setOnly(null)}>
          {t('Усі')}
        </button>
        {PRIORITIES.map((p) => (
          <button key={p} type="button" aria-pressed={only === p} onClick={() => setOnly(p)}>
            <span className={CLASS[p]}>
              {NAME_UK[p]}
              {unread[p] ? ` · ${unread[p]}` : ''}
            </span>
          </button>
        ))}
      </div>
      {feed.isLoading && <p>{t('Завантаження…')}</p>}
      {feed.error && <p className="error">{errorText(feed.error)}</p>}
      {feed.data && items.length === 0 && <p className="empty">{t('Сповіщень поки немає.')}</p>}
      <ul className="notices">
        {items.map((n, i) => (
          <Fragment key={n.id}>
            {(i === 0 || day(items[i - 1].created_at) !== day(n.created_at)) && <li className="day">{day(n.created_at)}</li>}
            <li className={`${n.priority.toLowerCase()}${n.read_at ? '' : ' unread'}`}>
              {/* увесь рядок — одна дія: прочитати й перейти; прочитане без посилання натискати нема для чого */}
              <button type="button" disabled={Boolean(n.read_at) && !n.link} onClick={() => void open(n)}>
                <time dateTime={n.created_at}>{clock(n.created_at)}</time>
                <span>
                  <b>{serverText(n.title)}</b>
                  <span className="pre">{serverText(n.text)}</span>
                </span>
                {/* не лише колір: назва пріоритету словами */}
                <span className={CLASS[n.priority]}>{ONE_UK[n.priority]}</span>
                <i aria-hidden="true">{n.link ? '→' : ''}</i>
              </button>
            </li>
          </Fragment>
        ))}
      </ul>
      {items.length > 0 && <p className="hint">{t('Сповіщення зберігаються 180 днів.')}</p>}
    </section>
  );
}
