// Календар замість стандартного поля дати (S-52): один день або період, мова інтерфейсу, усі теми, клавіатура.
// Значення — РРРР-ММ-ДД; для звичайних форм (FormData) є приховані поля з іменами.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { locale, t } from '../i18n';
import { addDays, addMonths, daysBetween, monthGrid, monthStart, presets, today, weekday, within, type Range } from '../lib/dates';
import Select from './Select';

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const show = (d: string) =>
  utc(d).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const full = (d: string) =>
  utc(d).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

type MonthProps = {
  month: string;
  range: Partial<Range>;
  focus: string;
  min?: string;
  max?: string;
  onPick: (d: string) => void;
  onHover: (d: string | null) => void;
  onKey: (e: KeyboardEvent) => void;
};

function Month({ month, range, focus, min, max, onPick, onHover, onKey }: MonthProps) {
  const days = monthGrid(month);
  const weeks = Array.from({ length: 6 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  const now = today();
  return (
    <table className="cal-month" onKeyDown={onKey} onMouseLeave={() => onHover(null)}>
      <thead>
        <tr>
          {weeks[0].map((d) => (
            <th key={d} scope="col" abbr={utc(d).toLocaleDateString(locale(), { weekday: 'long', timeZone: 'UTC' })}>
              {utc(d).toLocaleDateString(locale(), { weekday: 'short', timeZone: 'UTC' })}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((w) => (
          <tr key={w[0]}>
            {w.map((d) => {
              if (d.slice(0, 7) !== month.slice(0, 7)) return <td key={d} />; // чужі дні не показуємо: вони в сусідньому місяці
              const { start, end } = range;
              const inside = start && end ? d >= start && d <= end : d === start;
              const cls = [inside && 'in', d === start && 'start', inside && d === (end ?? start) && 'end', d === now && 'now'];
              return (
                <td key={d} className={cls.filter(Boolean).join(' ') || undefined}>
                  <button
                    type="button"
                    data-day={d}
                    tabIndex={d === focus ? 0 : -1}
                    disabled={!within(d, min, max)}
                    aria-label={full(d)}
                    aria-pressed={Boolean(inside)}
                    onClick={() => onPick(d)}
                    onMouseEnter={() => onHover(d)}
                  >
                    {Number(d.slice(8))}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Props = {
  label: string;
  value: Partial<Range>;
  onChange: (v: Range) => void;
  single?: boolean;
  kind?: 'recent' | 'years';
  min?: string;
  max?: string;
  required?: boolean;
  clearable?: boolean;
  /** Імена прихованих полів для FormData: [початок, кінець] або [день]. */
  names?: string[];
  placeholder?: string;
};

function Picker({ label, value, onChange, single = false, kind = 'recent', min, max, required, clearable, names, placeholder }: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Partial<Range>>({});
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState(today());
  const [view, setView] = useState(monthStart(today()));
  const [shift, setShift] = useState(0);

  const two = !single; // два місяці поруч; на вузькому екрані другий ховає CSS
  const clamp = (d: string) => (min && d < min ? min : max && d > max ? max : d);

  function begin() {
    const at = clamp(value.end || today());
    setDraft(value.start ? { ...value } : {});
    setHover(null);
    setFocus(at);
    setView(monthStart(at));
    setOpen(true);
  }
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function commit(r: Range) {
    onChange(r);
    close();
  }

  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  // не виходити за край екрана чи бокового вікна
  useLayoutEffect(() => {
    if (!open || !pop.current || !root.current) return;
    const box = root.current.closest('dialog')?.getBoundingClientRect();
    const right = box ? box.right : document.documentElement.clientWidth;
    const left = root.current.getBoundingClientRect().left;
    const over = left + pop.current.offsetWidth - (right - 16);
    setShift(over > 0 ? -Math.min(over, left - (box?.left ?? 0) - 16) : 0);
  }, [open]);

  // після відкриття, стрілок і зміни місяця фокус стоїть на дні — календар працює з клавіатури
  useEffect(() => {
    if (!open) return;
    pop.current?.scrollIntoView({ block: 'nearest' });
    pop.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus({ preventScroll: true });
  }, [open, focus, view]);

  const pick = (d: string) => {
    if (single) return commit({ start: d, end: d });
    setHover(null);
    setFocus(d);
    if (!draft.start || draft.end) setDraft({ start: d });
    else setDraft(d < draft.start ? { start: d, end: draft.start } : { start: draft.start, end: d });
  };

  const key = (e: KeyboardEvent) => {
    const step: Record<string, (d: string) => string> = {
      ArrowLeft: (d) => addDays(d, -1),
      ArrowRight: (d) => addDays(d, 1),
      ArrowUp: (d) => addDays(d, -7),
      ArrowDown: (d) => addDays(d, 7),
      Home: (d) => addDays(d, -weekday(d)),
      End: (d) => addDays(d, 6 - weekday(d)),
      PageUp: (d) => addMonths(d, e.shiftKey ? -12 : -1),
      PageDown: (d) => addMonths(d, e.shiftKey ? 12 : 1),
    };
    const move = step[e.key];
    if (!move) return;
    e.preventDefault();
    const next = clamp(move(focus));
    setFocus(next);
    if (draft.start && !draft.end) setHover(next);
    setView(next.slice(0, 7) === view.slice(0, 7) ? view : monthStart(next));
  };

  // попередній перегляд періоду, поки другий день не обрано
  const preview: Partial<Range> =
    draft.start && !draft.end && hover
      ? hover < draft.start
        ? { start: hover, end: draft.start }
        : { start: draft.start, end: hover }
      : draft;

  const now = today();
  const last = Number((max ?? `${Number(now.slice(0, 4)) + 1}`).slice(0, 4));
  const firstYear = Number((min ?? '1990').slice(0, 4));
  const years = Array.from({ length: Math.max(1, last - firstYear + 1) }, (_, i) => last - i);
  // праворуч — місяць, з якого починали; ліворуч — попередній: шукають і запитують зазвичай минуле
  const months = two ? [addMonths(view, -1), view] : [view];
  const go = (m: string) => {
    setView(m);
    setFocus(clamp(m));
  };
  const text = !value.start
    ? ''
    : single || value.start === value.end || !value.end
      ? show(value.start)
      : `${show(value.start)} – ${show(value.end)}`;
  const list = single ? [] : presets(kind, now, min, max);
  const done: Range | null = draft.start ? { start: draft.start, end: draft.end ?? draft.start } : null;

  return (
    <div className="date" ref={root}>
      <span id={`${id}l`} className="date-label">
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        className={open ? 'date-field open' : 'date-field'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${id}l ${id}v`}
        onClick={() => (open ? close() : begin())}
      >
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path d="M2.5 4.5h15v13h-15zM2.5 8.5h15M6.5 2v4M13.5 2v4" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
        <span id={`${id}v`} className={text ? undefined : 'none'}>
          {text || (placeholder ?? (single ? t('Оберіть дату') : t('Оберіть період')))}
        </span>
      </button>
      {names?.map((n, i) => (
        // не hidden і не readOnly: інакше браузер не перевіряє «обов’язкове поле»
        <input
          key={n}
          className="sr-only date-value"
          name={n}
          value={(i ? value.end : value.start) ?? ''}
          onChange={() => undefined}
          onFocus={() => trigger.current?.focus()}
          required={required}
          tabIndex={-1}
          aria-hidden="true"
        />
      ))}
      {open && (
        <div
          ref={pop}
          className={single ? 'cal one' : 'cal'}
          role="dialog"
          aria-label={label}
          style={{ marginLeft: shift }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault(); // закриваємо лише календар, а не бокове вікно під ним
            e.stopPropagation();
            close();
          }}
        >
          {(list.length > 0 || clearable) && (
            <ul className="cal-presets">
              {list.map((p) => (
                <li key={p.key}>
                  <button
                    type="button"
                    aria-pressed={draft.start === p.start && draft.end === p.end}
                    onClick={() => commit({ start: p.start, end: p.end })}
                  >
                    {t(p.key)}
                  </button>
                </li>
              ))}
              {clearable && (
                <li>
                  <button type="button" aria-pressed={!draft.start} onClick={() => commit({ start: '', end: '' })}>
                    {single ? t('Без дати') : t('За весь час')}
                  </button>
                </li>
              )}
            </ul>
          )}
          <div className="cal-main">
            <div className="cal-months">
              {months.map((m, i) => {
                const left = two && i === 0;
                return (
                  <div key={m} className={left ? 'extra' : undefined}>
                    <div className="cal-head">
                      <button
                        type="button"
                        className={two && !left ? 'narrow-only' : undefined}
                        aria-label={t('Попередній місяць')}
                        disabled={Boolean(min && monthStart(min) >= m)}
                        onClick={() => go(addMonths(view, -1))}
                      >
                        ←
                      </button>
                      <span>
                        <b>{utc(m).toLocaleDateString(locale(), { month: 'long', timeZone: 'UTC' })}</b>
                        <Select
                          aria-label={t('Рік')}
                          value={m.slice(0, 4)}
                          onChange={(e) => go(addMonths(`${e.target.value}${m.slice(4)}`, left ? 1 : 0))}
                        >
                          {!years.includes(Number(m.slice(0, 4))) && <option>{m.slice(0, 4)}</option>}
                          {years.map((y) => (
                            <option key={y}>{y}</option>
                          ))}
                        </Select>
                      </span>
                      <button
                        type="button"
                        className={left ? 'off' : undefined}
                        aria-label={t('Наступний місяць')}
                        disabled={Boolean(max && m >= monthStart(max))}
                        onClick={() => go(addMonths(view, 1))}
                      >
                        →
                      </button>
                    </div>
                    <Month
                      month={m}
                      range={preview}
                      focus={focus}
                      min={min}
                      max={max}
                      onPick={pick}
                      onHover={(d) => setHover(draft.start && !draft.end ? d : null)}
                      onKey={key}
                    />
                  </div>
                );
              })}
            </div>
            {!single && (
              <div className="cal-foot">
                <span aria-live="polite">{preview.start && t('днів: {n}', { n: daysBetween(preview.start, preview.end ?? preview.start) })}</span>
                <button type="button" onClick={close}>
                  {t('Скасувати')}
                </button>
                <button type="button" className="primary" disabled={!done} onClick={() => done && commit(done)}>
                  {t('Застосувати')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function DateRange(p: Omit<Props, 'single'>) {
  return <Picker {...p} />;
}

/** Один день; сам тримає значення й віддає його у FormData. */
export function DateField({ label, name, min, max, required }: { label: string; name: string; min?: string; max?: string; required?: boolean }) {
  const [v, setV] = useState<Partial<Range>>({});
  return <Picker label={label} single value={v} onChange={setV} names={[name]} min={min} max={max} required={required} clearable={Boolean(v.start)} />;
}
