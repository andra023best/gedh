// Список вибору у стилі сайту (S-56). Пишеться як звичайний select: <Select …><option>…</option></Select>.
// Список відкривається поверх усього (popover), тож його не обрізають вікно збоку чи край сторінки.
// Для FormData — приховане поле з іменем; довгі списки мають пошук; повна робота з клавіатури.
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { t } from '../i18n';

type Option = { value: string; text: string; disabled?: boolean };
type OptionProps = { value?: string | number; disabled?: boolean; children?: ReactNode };
type Props = {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (e: { target: { value: string } }) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  'aria-label'?: string;
  children: ReactNode;
};

const SEARCH_FROM = 12;

const plain = (node: ReactNode): string =>
  Children.toArray(node)
    .map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : isValidElement(x) ? plain((x.props as OptionProps).children) : ''))
    .join('');

function read(children: ReactNode): Option[] {
  return Children.toArray(children)
    .filter((x): x is ReactElement<OptionProps> => isValidElement(x))
    .map((x) => {
      const text = plain(x.props.children);
      return { value: String(x.props.value ?? text), text, disabled: x.props.disabled };
    });
}

export default function Select({ value, defaultValue, onChange, name, required, disabled, children, ...rest }: Props) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(String(defaultValue ?? ''));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [find, setFind] = useState('');
  const typed = useRef({ text: '', at: 0 });

  const options = read(children);
  const current = value === undefined ? own : String(value);
  const chosen = options.find((o) => o.value === current) ?? (value === undefined && !current ? options[0] : undefined);
  const searchable = options.length > SEARCH_FROM;
  // «— оберіть —», яке не можна вибрати, у самому списку зайве
  const real = options.filter((o) => !(o.disabled && o.value === ''));
  const shown = searchable && find ? real.filter((o) => o.text.toLowerCase().includes(find.trim().toLowerCase())) : real;

  function show() {
    if (disabled) return;
    setFind('');
    setActive(Math.max(0, real.findIndex((o) => o.value === current)));
    setOpen(true);
  }
  function close(back = true) {
    setOpen(false);
    if (back) trigger.current?.focus();
  }
  function choose(o?: Option) {
    if (!o || o.disabled) return;
    setOwn(o.value);
    if (o.value !== current) onChange?.({ target: { value: o.value } });
    close();
  }

  // форму очищено (form.reset) — повертаємо початкове значення
  useEffect(() => {
    const form = root.current?.closest('form');
    const reset = () => setOwn(String(defaultValue ?? ''));
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [defaultValue]);

  useLayoutEffect(() => {
    const box = list.current;
    if (!open || !box || !trigger.current) return;
    if (!box.matches(':popover-open')) box.showPopover();
    const r = trigger.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < Math.min(box.scrollHeight, 240) && above > below;
    box.style.minWidth = `${r.width}px`;
    box.style.maxHeight = `${Math.min(360, up ? above : below)}px`;
    box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = up ? `${r.top - Math.min(box.offsetHeight, above) - 4}px` : `${r.bottom + 4}px`;
    box.querySelector<HTMLElement>('input')?.focus();
  }, [open, shown.length]);

  useEffect(() => {
    if (open) list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const moved = (e: Event) => {
      if (!(e.target instanceof Node && list.current?.contains(e.target))) setOpen(false); // ціль зміни розміру — window
    };
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
    };
  }, [open]);

  function step(from: number, by: number) {
    for (let i = from + by; i >= 0 && i < shown.length; i += by) if (!shown[i].disabled) return i;
    return from;
  }
  function key(e: KeyboardEvent) {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    const moves: Record<string, () => number> = {
      ArrowDown: () => step(active, 1),
      ArrowUp: () => step(active, -1),
      PageDown: () => step(Math.min(active + 8, shown.length) - 1, 1),
      PageUp: () => step(Math.max(active - 8, -1) + 1, -1),
      ...(searchable ? {} : { Home: () => step(-1, 1), End: () => step(shown.length, -1) }),
    };
    if (moves[e.key]) {
      e.preventDefault();
      setActive(moves[e.key]());
    } else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault(); // закриваємо лише список, а не вікно під ним
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') close(false);
    else if (!searchable && e.key.length === 1) {
      // набір перших літер, як у звичайному списку
      const now = Date.now();
      typed.current = { text: now - typed.current.at < 700 ? typed.current.text + e.key.toLowerCase() : e.key.toLowerCase(), at: now };
      const i = shown.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  }

  return (
    <span className="select" ref={root} onKeyDown={key}>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        className={open ? 'select-field open' : 'select-field'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}l`}
        aria-activedescendant={open ? `${id}o${active}` : undefined}
        aria-label={rest['aria-label']}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
      >
        <span className={chosen && chosen.value !== '' ? undefined : 'none'}>{chosen?.text ?? ''}</span>
        <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true">
          <path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {(name || required) && (
        // не hidden: інакше браузер не перевіряє «обов’язкове поле»
        <input
          className="sr-only date-value"
          name={name}
          value={chosen?.value ?? ''}
          onChange={() => undefined}
          onFocus={() => trigger.current?.focus()}
          required={required}
          tabIndex={-1}
          aria-hidden="true"
        />
      )}
      {open && (
        <div
          ref={list}
          popover="manual"
          className="select-list"
          // список лежить у label: без цього натискання на пункт повторно «клацало» б саме поле
          onClick={(e) => e.preventDefault()}
        >
          {searchable && (
            <input
              type="search"
              className="find"
              value={find}
              placeholder={t('Пошук')}
              aria-label={t('Пошук')}
              onChange={(e) => {
                setFind(e.target.value);
                setActive(0);
              }}
            />
          )}
          <ul id={`${id}l`} role="listbox">
            {shown.map((o, i) => (
              <li
                key={o.value + o.text}
                id={`${id}o${i}`}
                role="option"
                aria-selected={o.value === current}
                aria-disabled={o.disabled || undefined}
                data-active={i === active || undefined}
                onMouseMove={() => i !== active && !o.disabled && setActive(i)}
                onClick={() => choose(o)}
              >
                {o.text}
              </li>
            ))}
            {shown.length === 0 && <li className="none">{t('Нічого не знайдено.')}</li>}
          </ul>
        </div>
      )}
    </span>
  );
}
