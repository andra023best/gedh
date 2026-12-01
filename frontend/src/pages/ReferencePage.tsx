// Адміністратор: довідники (UC-20, FR-43). Кожна зміна — у журнал аудиту зі старим і новим значенням.
// Додавання й зміна — у вікні збоку, на сторінці лише перелік (S-54).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import Sheet from '../components/Sheet';
import Toggle from '../components/Toggle';
import { byName, localized, nm, serverText, t } from '../i18n';
import { errorWithReason } from '../lib/messages';
import { api, post } from '../lib/session';
import Select from '../components/Select';

type Named = { code: string; name_ua: string; name_en: string };
type Country = Named & { iso2: string | null; iso_numeric: string | null; is_active: boolean };
type Indicator = Named & {
  definition: string;
  unit: string;
  scale: string;
  frequency: string;
  is_active: boolean;
  hard_min: number | null;
  hard_max: number | null;
  typical_min: number | null;
  typical_max: number | null;
};
type Tab = 'countries' | 'indicators' | 'categories';

const TAB_UK = localized<Record<Tab, string>>({ countries: 'Країни', indicators: 'Показники', categories: 'Категорії' });
const ADD_UK = localized<Record<Tab, string>>({ countries: 'Нова країна', indicators: 'Новий показник', categories: 'Нова категорія' });
const FREQ_UK = localized<Record<string, string>>({ ANNUAL: 'щорічно', QUARTERLY: 'щокварталу', MONTHLY: 'щомісяця' });
const NUM = ['hard_min', 'hard_max', 'typical_min', 'typical_max'];
const HINT_UK = localized<Record<Tab, string>>({
  countries: 'Країни, які є на карті й у формах. Вимкнена зникає з вибору, її дані лишаються.',
  indicators: 'Що вимірюємо і в яких межах. За ними система перевіряє кожен файл та імпорт.',
  categories: 'Теми закритих наборів. За ними організації шукають і просять дані.',
});
const PATH: Record<Tab, string> = { countries: '/admin/countries', indicators: '/admin/indicators', categories: '/admin/categories' };

function formObject(e: FormEvent<HTMLFormElement>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of new FormData(e.currentTarget).entries()) {
    const s = String(v).trim();
    if (s !== '') out[k] = NUM.includes(k) ? Number(s) : s;
  }
  return out;
}

const range = (a: number | null, b: number | null) => (a === null && b === null ? '—' : `${a ?? '−∞'} … ${b ?? '+∞'}`);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      {label}
      {children}
    </label>
  );
}

function Names({ x }: { x?: Named }) {
  return (
    <div className="form-grid">
      <Field label={t('Назва українською')}>
        <input name="name_ua" required maxLength={200} defaultValue={x?.name_ua} />
      </Field>
      <Field label={t('Назва англійською')}>
        <input name="name_en" required maxLength={200} defaultValue={x?.name_en} />
      </Field>
    </div>
  );
}

function IndicatorFields({ x }: { x?: Indicator }) {
  return (
    <>
      {!x && (
        <Field label={t('Код')}>
          <input name="code" required pattern="[A-Z][A-Z0-9_]{1,39}" placeholder="WAGE_AVG" />
        </Field>
      )}
      <Names x={x} />
      <Field label={t('Визначення')}>
        <textarea name="definition" required rows={2} defaultValue={x?.definition} />
      </Field>
      <div className="form-grid">
        <Field label={t('Одиниця')}>
          <input name="unit" required placeholder="%" defaultValue={x?.unit} />
        </Field>
        <Field label={t('Масштаб')}>
          <input name="scale" required placeholder={t('одиниці')} defaultValue={x?.scale} />
        </Field>
      </div>
      {!x && (
        <Field label={t('Частота')}>
          <Select name="frequency">
            {Object.keys(FREQ_UK).map((k) => (
              <option key={k} value={k}>
                {FREQ_UK[k]}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <h3>{t('Можливі значення (Q-06)')}</h3>
      <p className="hint">{t('Поза цими межами набір відхиляється.')}</p>
      <div className="form-grid pair">
        <Field label={t('Від')}>
          <input name="hard_min" type="number" step="any" defaultValue={x?.hard_min ?? ''} />
        </Field>
        <Field label={t('До')}>
          <input name="hard_max" type="number" step="any" defaultValue={x?.hard_max ?? ''} />
        </Field>
      </div>
      <h3>{t('Типові значення (Q-07)')}</h3>
      <p className="hint">{t('Поза цими межами — попередження.')}</p>
      <div className="form-grid pair">
        <Field label={t('Від')}>
          <input name="typical_min" type="number" step="any" defaultValue={x?.typical_min ?? ''} />
        </Field>
        <Field label={t('До')}>
          <input name="typical_max" type="number" step="any" defaultValue={x?.typical_max ?? ''} />
        </Field>
      </div>
    </>
  );
}

export default function ReferencePage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('countries');
  const [sheet, setSheet] = useState<'new' | Named | null>(null); // вміст лишається після випадкового закриття
  const [shown, setShown] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Country[]>('/countries') });
  const indicators = useQuery({ queryKey: ['admin-indicators'], queryFn: () => api<Indicator[]>('/admin/indicators') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Named[]>('/categories') });
  const current = { countries, indicators, categories }[tab];
  const editing = sheet && sheet !== 'new' ? sheet : undefined;
  const country = tab === 'countries' ? (editing as Country | undefined) : undefined;

  async function run(fn: () => Promise<unknown>, ok: string) {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      setShown(false);
      setSheet(null);
      for (const k of ['countries', 'admin-indicators', 'categories', 'indicators', 'upload-hints'])
        void qc.invalidateQueries({ queryKey: [k] });
    } catch (err) {
      setMsg({ ok: false, text: errorWithReason(err) });
    } finally {
      setBusy(false);
    }
  }
  const patch = (path: string, body: unknown) => api(path, { method: 'PATCH', body: JSON.stringify(body) });
  const open = (x: 'new' | Named) => {
    setMsg(null);
    setSheet(x);
    setShown(true);
  };
  const toggle = (x: Named, on: boolean) =>
    void run(() => patch(`${PATH[tab]}/${x.code}`, { is_active: on }), `${nm(x)}: ${on ? t('активовано') : t('деактивовано')}.`);
  const note = msg && (
    <p className={msg.ok ? 'ok' : 'error'} role="status">
      {msg.text}
    </p>
  );
  const other = (x: Named) => (nm(x) === x.name_ua ? x.name_en : x.name_ua);

  return (
    <section>
      <div className="page-head">
        <h1>{t('Довідники')}</h1>
        <button type="button" className="primary" onClick={() => open('new')}>
          {t('Додати')}
        </button>
      </div>
      <div className="seg page-seg" role="group" aria-label={t('Довідники')}>
        {(Object.keys(PATH) as Tab[]).map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={tab === x}
            onClick={() => {
              setTab(x);
              setMsg(null);
            }}
          >
            {TAB_UK[x]}
          </button>
        ))}
      </div>
      <p className="hint">{HINT_UK[tab]}</p>
      {!shown && note}
      {current.isLoading && <p>{t('Завантаження…')}</p>}
      {current.error && <p className="error">{errorWithReason(current.error)}</p>}

      {tab === 'countries' && countries.data && (
        <table className="log">
          <thead>
            <tr>
              <th>{t('Країна')}</th>
              <th>ISO 3166-1</th>
              <th>{t('Активна')}</th>
            </tr>
          </thead>
          <tbody>
            {[...countries.data].sort(byName).map((c) => (
              <tr key={c.code} className={c.is_active ? 'row' : 'row off'} onClick={() => open(c)}>
                <td>
                  <button type="button" className="link">
                    {nm(c)}
                  </button>{' '}
                  <span className="hint">{other(c)}</span>
                </td>
                <td>{[c.code, c.iso2, c.iso_numeric].filter(Boolean).join(' · ')}</td>
                <td>
                  <Toggle on={c.is_active} label={t('Активна: {name}', { name: nm(c) })} disabled={busy} onChange={(on) => toggle(c, on)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {tab === 'indicators' && indicators.data && (
        <table className="log">
          <thead>
            <tr>
              <th>{t('Показник')}</th>
              <th>{t('Одиниця')}</th>
              <th>{t('Можливі')}</th>
              <th>{t('Типові')}</th>
              <th>{t('Активний')}</th>
            </tr>
          </thead>
          <tbody>
            {[...indicators.data].sort(byName).map((i) => (
              <tr key={i.code} className={i.is_active ? 'row' : 'row off'} onClick={() => open(i)}>
                <td className="wrap">
                  <button type="button" className="link">
                    {nm(i)}
                  </button>
                  <div className="hint">{serverText(i.definition)}</div>
                </td>
                <td>
                  {serverText(i.unit)}
                  <div className="hint">
                    {serverText(i.scale)}, {FREQ_UK[i.frequency]}
                  </div>
                </td>
                <td>{range(i.hard_min, i.hard_max)}</td>
                <td>{range(i.typical_min, i.typical_max)}</td>
                <td>
                  <Toggle on={i.is_active} label={t('Активний: {name}', { name: nm(i) })} disabled={busy} onChange={(on) => toggle(i, on)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {tab === 'categories' && categories.data && (
        <table className="log">
          <thead>
            <tr>
              <th>{t('Категорія')}</th>
              <th>{t('Код')}</th>
            </tr>
          </thead>
          <tbody>
            {[...categories.data].sort(byName).map((c) => (
              <tr key={c.code} className="row" onClick={() => open(c)}>
                <td>
                  <button type="button" className="link">
                    {nm(c)}
                  </button>{' '}
                  <span className="hint">{other(c)}</span>
                </td>
                <td>
                  <code>{c.code}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Sheet title={editing ? nm(editing) : ADD_UK[tab]} open={shown} onClose={() => setShown(false)} keep>
        {sheet && (
          <form
            key={editing?.code ?? tab}
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              const body = formObject(e);
              if (editing) void run(() => patch(`${PATH[tab]}/${editing.code}`, body), `${nm(editing)}: ${t('збережено')}.`);
              else void run(() => post(PATH[tab], body), t('Додано.'));
            }}
          >
            {tab === 'countries' && (
              <>
                <Names x={editing} />
                {!editing && (
                  <Field label={t('Код alpha-3')}>
                    <input name="code" required pattern="[A-Z]{3}" placeholder="MDA" />
                  </Field>
                )}
                <div className="form-grid">
                  <Field label={t('alpha-2 (для BIS)')}>
                    <input name="iso2" pattern="[A-Z]{2}" placeholder="MD" defaultValue={country?.iso2 ?? ''} />
                  </Field>
                  <Field label={t('Числовий код (для карти)')}>
                    <input name="iso_numeric" pattern="[0-9]{3}" placeholder="498" defaultValue={country?.iso_numeric ?? ''} />
                  </Field>
                </div>
                {!editing && <p className="hint">{t('На карті країна стане зеленою після наступного імпорту.')}</p>}
              </>
            )}
            {tab === 'indicators' && <IndicatorFields x={editing as Indicator | undefined} />}
            {tab === 'categories' && (
              <>
                <Names x={editing} />
                {!editing && (
                  <Field label={t('Код')}>
                    <input name="code" required pattern="[A-Z][A-Z0-9_]{1,19}" placeholder="ENERGY" />
                  </Field>
                )}
              </>
            )}
            {note}
            <div>
              <button type="submit" disabled={busy}>
                {editing ? t('Зберегти') : t('Додати')}
              </button>{' '}
              {editing && tab !== 'countries' && (
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() =>
                    void run(() => api(`${PATH[tab]}/${editing.code}`, { method: 'DELETE' }), `${nm(editing)}: ${t('видалено')}.`)
                  }
                >
                  {t('Видалити')}
                </button>
              )}
            </div>
            {editing && tab === 'indicators' && (
              <p className="hint">{t('Показник, для якого є дані, видалити не можна — лише деактивувати.')}</p>
            )}
            {editing && tab === 'categories' && (
              <p className="hint">{t('Категорію, у якій є набори чи заявки, видалити не можна.')}</p>
            )}
          </form>
        )}
      </Sheet>
    </section>
  );
}
