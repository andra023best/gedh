// Адміністратор: конектори імпорту (UC-20, FR-17). Список, а налаштування й журнал запусків — у вікні збоку (S-54).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import FileDrop from '../components/FileDrop';
import Sheet from '../components/Sheet';
import Toggle from '../components/Toggle';
import { fmtDay, fmtTime, localized, t, ttl } from '../i18n';
import { describe, EVERY_DAY, fromParts, toParts, WEEKDAYS, weekdayName, type Parts } from '../lib/cron';
import { errorWithReason } from '../lib/messages';
import { api, post } from '../lib/session';
import Select from '../components/Select';

type Run = {
  id: string;
  trigger: string;
  started_at: string;
  status: string;
  records: number;
  request_url: string;
  raw_sha256: string | null;
  version_id: string | null;
  error: string | null;
};
type Connector = {
  id: string;
  name: string;
  schedule: string;
  is_enabled: boolean;
  next_run: string | null;
  dataset_title: string | null;
  dataset_title_en: string | null;
  runs: Run[];
};
const RUN_UK = localized<Record<string, string>>({
  RUNNING: 'виконується',
  SUCCEEDED: 'успішно',
  FAILED: 'помилка джерела',
  REJECTED_BY_DQ: 'відхилено перевіркою якості',
});
const runClass = (s: string) => (s === 'SUCCEEDED' ? 'status good' : s === 'RUNNING' ? 'status wait' : 'status bad');
const title = (c: Connector) => ttl({ title_ua: c.dataset_title ?? c.name, title_en: c.dataset_title_en });
const patch = <T,>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });

function ScheduleForm({ value, busy, onSave }: { value: string; busy: boolean; onSave: (cron: string) => void }) {
  const [p, setP] = useState<Parts>(toParts(value));
  const next = fromParts(p);
  return (
    <form
      className="filters"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(next);
      }}
    >
      <label>
        {t('Як часто')}
        <Select value={p.kind} onChange={(e) => setP({ ...p, kind: e.target.value as Parts['kind'] })}>
          <option value="day">{t('щодня')}</option>
          <option value="week">{t('щотижня')}</option>
          <option value="month">{t('щомісяця')}</option>
          <option value="custom">{t('вираз cron')}</option>
        </Select>
      </label>
      {p.kind === 'week' && (
        <label>
          {t('День тижня')}
          <Select value={p.weekday} onChange={(e) => setP({ ...p, weekday: Number(e.target.value) })}>
            {WEEKDAYS.map((d) => (
              <option key={d} value={d}>
                {weekdayName(d)}
              </option>
            ))}
          </Select>
        </label>
      )}
      {p.kind === 'month' && (
        <label>
          {t('Число місяця')}
          <input type="number" min={1} max={28} required value={p.day} onChange={(e) => setP({ ...p, day: Number(e.target.value) })} />
        </label>
      )}
      {p.kind === 'custom' && (
        <label>
          {t('хвилина година день місяць день_тижня')}
          <input required maxLength={100} value={p.cron} placeholder={EVERY_DAY} onChange={(e) => setP({ ...p, cron: e.target.value })} />
        </label>
      )}
      {next !== value && (
        <button type="submit" disabled={busy}>
          {t('Зберегти розклад')}
        </button>
      )}
    </form>
  );
}

export default function ConnectorsPage() {
  const qc = useQueryClient();
  const [until, setUntil] = useState(0); // після ручного запуску список оновлюється сам
  const list = useQuery({
    queryKey: ['connectors'],
    queryFn: () => api<Connector[]>('/admin/connectors'),
    refetchInterval: (q) =>
      Date.now() < until || q.state.data?.some((c) => c.runs[0]?.status === 'RUNNING') ? 4000 : false,
  });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const c = list.data?.find((x) => x.id === open);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
    } catch (err) {
      setMsg({ ok: false, text: errorWithReason(err) });
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['connectors'] });
    }
  }
  const toggle = (x: Connector, on: boolean) =>
    act(() => patch(`/admin/connectors/${x.id}`, { is_enabled: on }), `${title(x)}: ${on ? t('увімкнено') : t('вимкнено')}.`);
  const upload = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    const form = new FormData(el);
    void act(async () => {
      const run = await api<Run>(`/admin/connectors/${open}/upload`, { method: 'POST', body: form });
      if (run.status !== 'SUCCEEDED') throw new Error(RUN_UK[run.status] ?? run.status);
      el.reset();
    }, t('Файл імпортовано.'));
  };
  const note = msg && (
    <p className={msg.ok ? 'ok' : 'error'} role="status">
      {msg.text}
    </p>
  );

  return (
    <section>
      <h1>{t('Конектори')}</h1>
      <p className="hint">
        {t('Запускаються після 03:00 UTC. Нова версія набору з’являється, лише якщо джерело змінило значення.')}
      </p>
      {!open && note}
      {list.isLoading && <p>{t('Завантаження…')}</p>}
      {list.error && <p className="error">{errorWithReason(list.error)}</p>}
      {list.data && (
        <table className="log">
          <thead>
            <tr>
              <th>{t('Показник')}</th>
              <th>{t('Розклад')}</th>
              <th>{t('Останній запуск')}</th>
              <th>{t('Увімкнено')}</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((x) => {
              const last = x.runs[0];
              return (
                <tr
                  key={x.id}
                  className={x.is_enabled ? 'row' : 'row off'}
                  onClick={() => {
                    setMsg(null);
                    setOpen(x.id);
                  }}
                >
                  <td className="wrap">
                    <button type="button" className="link">
                      {title(x)}
                    </button>
                  </td>
                  <td>
                    {describe(x.schedule)}
                    {x.next_run && <div className="hint">{t('далі {date}', { date: fmtDay(x.next_run) })}</div>}
                  </td>
                  <td>
                    {last ? <span className={runClass(last.status)}>{RUN_UK[last.status] ?? last.status}</span> : t('ще не запускався')}
                    {last && <div className="hint">{fmtTime(last.started_at)}</div>}
                  </td>
                  <td>
                    <Toggle
                      on={x.is_enabled}
                      label={t('Увімкнено: {name}', { name: title(x) })}
                      disabled={busy}
                      onChange={(on) => void toggle(x, on)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <Sheet title={c ? title(c) : ''} open={Boolean(c)} onClose={() => setOpen(null)}>
        {c && (
          <>
            <p className="hint">{c.name}</p>
            <button
              type="button"
              className="primary"
              disabled={busy || c.runs[0]?.status === 'RUNNING'}
              onClick={() => {
                setUntil(Date.now() + 120_000);
                void act(() => post(`/admin/connectors/${c.id}/run`), t('Запуск розпочато; журнал оновиться сам.'));
              }}
            >
              {t('Запустити зараз')}
            </button>
            {note}
            <h3>{t('Розклад')}</h3>
            <ScheduleForm
              key={c.id + c.schedule}
              value={c.schedule}
              busy={busy}
              onSave={(schedule) =>
                void act(() => patch(`/admin/connectors/${c.id}`, { schedule }), t('Розклад збережено.'))
              }
            />
            <h3>{t('Журнал запусків')}</h3>
            {c.runs.length === 0 && <p className="hint">{t('ще не запускався')}</p>}
            <ul className="runs">
              {c.runs.map((r) => (
                <li key={r.id}>
                  <span className={runClass(r.status)}>
                    {RUN_UK[r.status] ?? r.status}
                    {r.status === 'SUCCEEDED' && ` · ${r.version_id ? t('нова версія') : t('без змін')}`}
                  </span>
                  <small>
                    {fmtTime(r.started_at)} · {r.trigger === 'SCHEDULE' ? t('за розкладом') : t('вручну')} ·{' '}
                    {t('записів: {n}', { n: r.records })}
                  </small>
                  {r.error && <small className="error">{r.error}</small>}
                  <details>
                    <summary>{t('Технічні дані')}</summary>
                    <code className="hash">{r.request_url}</code>
                    {r.raw_sha256 && (
                      <>
                        <br />
                        SHA-256 <code className="hash">{r.raw_sha256}</code>
                      </>
                    )}
                  </details>
                </li>
              ))}
            </ul>
            <details className="issues">
              <summary>{t('Резервний імпорт із файлу')}</summary>
              <form className="form" onSubmit={upload}>
                <p className="hint">
                  {t('Якщо джерело недоступне: офіційний CSV (World Bank — як є; IMF і BIS — колонки country,year,value).')}
                </p>
                <FileDrop small required accept=".csv,text/csv" hint={t('CSV до 5 МБ')} />
                <button type="submit" disabled={busy}>
                  {t('Імпортувати файл')}
                </button>
              </form>
            </details>
          </>
        )}
      </Sheet>
    </section>
  );
}
