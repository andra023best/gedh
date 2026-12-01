// Дати календаря — рядки РРРР-ММ-ДД без часу й часового поясу (рахуємо в UTC, щоб переведення годинника не зсувало день).
const MS = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (n: number) => new Date(n).toISOString().slice(0, 10);

export const addDays = (d: string, n: number) => iso(ms(d) + n * MS);
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / MS) + 1;

/** Зсув на місяці; 31-ше стає останнім днем коротшого місяця. */
export function addMonths(d: string, n: number): string {
  const [y, m, day] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(day, last)));
}
export const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
export const monthEnd = (d: string) => addDays(addMonths(monthStart(d), 1), -1);
/** День тижня: 0 — понеділок. */
export const weekday = (d: string) => (new Date(ms(d)).getUTCDay() + 6) % 7;

/** Сьогодні за годинником користувача. */
export function today(now = new Date()): string {
  return iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

/** Шість тижнів місяця, з понеділка: висота календаря не стрибає. */
export function monthGrid(month: string): string[] {
  const first = monthStart(month);
  const from = addDays(first, -weekday(first));
  return Array.from({ length: 42 }, (_, i) => addDays(from, i));
}

export const within = (d: string, min?: string, max?: string) => (!min || d >= min) && (!max || d <= max);

export type Range = { start: string; end: string };
/** Готові періоди, обрізані дозволеними межами; ті, що поза межами, зникають. */
export function presets(kind: 'recent' | 'years', now: string, min?: string, max?: string): (Range & { key: string })[] {
  const y = Number(now.slice(0, 4));
  const list =
    kind === 'recent'
      ? [
          { key: 'Сьогодні', start: now, end: now },
          { key: 'Останні 7 днів', start: addDays(now, -6), end: now },
          { key: 'Останні 30 днів', start: addDays(now, -29), end: now },
          { key: 'Цей місяць', start: monthStart(now), end: now },
          { key: 'Минулий місяць', start: addMonths(monthStart(now), -1), end: addDays(monthStart(now), -1) },
        ]
      : [
          { key: 'Цей рік', start: `${y}-01-01`, end: now },
          { key: 'Минулий рік', start: `${y - 1}-01-01`, end: `${y - 1}-12-31` },
          { key: 'Останні 3 роки', start: `${y - 2}-01-01`, end: now },
          { key: 'Останні 5 років', start: `${y - 4}-01-01`, end: now },
        ];
  return list
    .map((p) => ({ ...p, start: min && p.start < min ? min : p.start, end: max && p.end > max ? max : p.end }))
    .filter((p) => p.start <= p.end);
}

/** Межі доби користувача як момент часу для сервера. */
export const dayStartIso = (d: string) => new Date(`${d}T00:00:00`).toISOString();
export const dayEndIso = (d: string) => new Date(`${d}T23:59:59.999`).toISOString();
