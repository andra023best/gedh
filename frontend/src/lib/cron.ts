// Розклад конектора: звичайні слова замість виразу cron (S-54). Сервер зберігає cron (UC-20 крок 3);
// час запуску визначає планувальник (після 03:00 UTC), тому хвилину й годину не показуємо.
import { locale, t } from '../i18n';

export const EVERY_DAY = '0 3 * * *';
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
export type Parts = { kind: 'day' | 'week' | 'month' | 'custom'; weekday: number; day: number; cron: string };

export function toParts(cron: string): Parts {
  const base: Parts = { kind: 'custom', weekday: 1, day: 1, cron };
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5 || f[3] !== '*') return base;
  if (f[2] === '*' && f[4] === '*') return { ...base, kind: 'day' };
  if (f[2] === '*' && /^[0-7]$/.test(f[4])) return { ...base, kind: 'week', weekday: Number(f[4]) % 7 };
  if (f[4] === '*' && /^\d+$/.test(f[2]) && Number(f[2]) >= 1 && Number(f[2]) <= 28) return { ...base, kind: 'month', day: Number(f[2]) };
  return base;
}

export function fromParts(p: Parts): string {
  if (p.kind === 'custom') return p.cron.trim();
  // не змінюємо розклад, який уже означає те саме (наприклад, інша година)
  const same = toParts(p.cron);
  if (same.kind === p.kind && (p.kind === 'day' || (p.kind === 'week' ? same.weekday === p.weekday : same.day === p.day))) return p.cron;
  if (p.kind === 'week') return `0 3 * * ${p.weekday}`;
  return p.kind === 'month' ? `0 3 ${p.day} * *` : EVERY_DAY;
}

export function weekdayName(d: number): string {
  // 4 січня 1970 — неділя
  return new Date(Date.UTC(1970, 0, 4 + d)).toLocaleDateString(locale(), { weekday: 'long', timeZone: 'UTC' });
}

export function describe(cron: string): string {
  const p = toParts(cron);
  if (p.kind === 'day') return t('щодня');
  if (p.kind === 'week') return `${t('щотижня')}, ${weekdayName(p.weekday)}`;
  return p.kind === 'month' ? t('щомісяця, {n}-го числа', { n: p.day }) : cron;
}
