// Стан системи для адміністратора (S-54): сервер, база, налаштування й службові задачі (S-40).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fmtTime, localized, t } from '../i18n';
import { errorText } from '../lib/messages';
import { api, post } from '../lib/session';

type Health = {
  status: string;
  version: string;
  uptime_s: number;
  started_at: string;
  db: { status: string; latency_ms?: number; server_version?: string; app_role?: string; error?: string };
  warnings: string[];
};
type Job = {
  name: string;
  trigger: string | null;
  started_at: string | null;
  finished_at: string | null;
  result: Record<string, unknown> | null;
};

const WARNING_UK = localized<Record<string, string>>({
  JWT_SECRET_EPHEMERAL: 'Ключ сесій тимчасовий: після перезапуску сервера всім доведеться увійти знову.',
  MAIL_DISABLED: 'Пошту вимкнено: листи не надсилаються.',
});
const JOB_UK = localized<Record<string, string>>({
  daily: 'Дозволи, строки зберігання, резервна копія',
  import: 'Імпорт відкритих даних',
});
const TRIGGER_UK = localized<Record<string, string>>({
  github: 'будильник GitHub',
  'catch-up': 'сервер сам',
  admin: 'адміністратор',
});

type Daily = {
  audit_chain?: { ok: boolean };
  grants?: { expired?: number; reminded?: number; review_reminders?: number };
  retention?: { accounts_anonymized?: number };
  backup?: { status?: string; snapshot?: string; reason?: string; error?: string };
};

/** Рядки результату задачі; помилка — першою. */
function summary(j: Job): { ok: boolean; lines: string[] } {
  const r = j.result;
  if (!r) return { ok: true, lines: [j.started_at && !j.finished_at ? t('виконується…') : t('ще не запускалась')] };
  if (r.error) return { ok: false, lines: [String(r.error)] };
  if (j.name !== 'daily') {
    const list = (r.connectors ?? []) as { status: string }[];
    const good = list.filter((x) => x.status === 'SUCCEEDED').length;
    return {
      ok: good === list.length,
      lines: [list.length ? t('запущено {n}, успішно {m}', { n: list.length, m: good }) : t('сьогодні за розкладом нічого')],
    };
  }
  const d = r as Daily;
  const broken = d.audit_chain?.ok === false;
  const b = d.backup ?? {};
  const copy =
    b.status === 'ok'
      ? t('копія {name}', { name: b.snapshot })
      : broken
        ? t('копію не зроблено: журнал аудиту порушено')
        : b.status === 'skipped'
          ? t('копії вимкнено: немає ключа Neon')
          : t('копія: {error}', { error: b.error });
  return {
    ok: !broken && b.status !== 'error',
    lines: [
      copy,
      t('завершено дозволів: {n}, нагадувань: {m}, анонімізовано: {k}', {
        n: d.grants?.expired ?? 0,
        m: (d.grants?.reminded ?? 0) + (d.grants?.review_reminders ?? 0),
        k: d.retention?.accounts_anonymized ?? 0,
      }),
    ],
  };
}

function uptime(s: number): string {
  if (s < 120) return t('{n} с', { n: s });
  return s < 7200 ? t('{n} хв', { n: Math.round(s / 60) }) : t('{n} год', { n: Math.round(s / 3600) });
}

export default function SystemPage() {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<Health>('/health'), refetchInterval: 30_000 });
  const jobs = useQuery({ queryKey: ['jobs'], queryFn: () => api<Job[]>('/admin/jobs'), refetchInterval: 10_000 });
  const [error, setError] = useState<string | null>(null);
  const h = health.data;

  async function run(name: string) {
    setError(null);
    try {
      await post(`/admin/jobs/${name}/run`);
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section>
      <h1>{t('Стан системи')}</h1>
      {health.error && <p className="error">{errorText(health.error)}</p>}
      {health.isLoading && <p>{t('Завантаження…')}</p>}
      {h && (
        <ul className="cards">
          <li>
            <span className="status good">{t('Сервер')}</span>
            <b>{uptime(h.uptime_s)}</b>
            <small>{t('без перезапуску, версія {v}', { v: h.version })}</small>
          </li>
          <li>
            <span className={h.db.status === 'ok' ? 'status good' : 'status bad'}>{t('База даних')}</span>
            <b>{h.db.status === 'ok' ? t('{n} мс', { n: h.db.latency_ms ?? 0 }) : t('недоступна')}</b>
            <small>{h.db.status === 'ok' ? `PostgreSQL ${h.db.server_version?.split(' ')[0] ?? ''}` : h.db.error}</small>
          </li>
          <li>
            {/* DG-19: застосунок працює від ролі, яка не має прав змінювати журнал */}
            <span className={h.db.app_role === 'gedh_app' ? 'status good' : 'status wait'}>{t('Захист журналу')}</span>
            <b>{h.db.app_role === 'gedh_app' ? t('діє') : t('частково')}</b>
            <small>
              {h.db.app_role === 'gedh_app' ? t('застосунок не може змінювати записи') : t('лише тригери бази')}
            </small>
          </li>
        </ul>
      )}
      {h?.warnings.map((w) => (
        <p key={w} className="status wait">
          {WARNING_UK[w] ?? w}
        </p>
      ))}

      <h2>{t('Службові задачі')}</h2>
      <p className="hint">{t('Щодня після 03:00 UTC, сервер запускає їх сам. Повторний запуск безпечний.')}</p>
      {error && <p className="error">{error}</p>}
      {jobs.error && <p className="error">{errorText(jobs.error)}</p>}
      <table>
        <thead>
          <tr>
            <th>{t('Задача')}</th>
            <th>{t('Останній запуск')}</th>
            <th>{t('Результат')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {jobs.data?.map((j) => {
            const s = summary(j);
            const running = Boolean(j.started_at && !j.finished_at);
            return (
              <tr key={j.name}>
                <td>{JOB_UK[j.name] ?? j.name}</td>
                <td>
                  {fmtTime(j.started_at)}
                  {j.trigger && <div className="hint">{TRIGGER_UK[j.trigger] ?? j.trigger}</div>}
                </td>
                <td>
                  <span className={running ? 'status wait' : s.ok ? 'status good' : 'status bad'}>{s.lines[0]}</span>
                  {s.lines.slice(1).map((x) => (
                    <div key={x} className="hint">
                      {x}
                    </div>
                  ))}
                </td>
                <td>
                  <button type="button" disabled={running} onClick={() => void run(j.name)}>
                    {t('Запустити зараз')}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
