// Двомовний інтерфейс (FR-13, NFR-22). Ключ перекладу — сам український текст: t('Країна').
// Немає перекладу — показується український текст, тож сторінка ніколи не лишається порожньою;
// пропуски ловить тест i18n.test.ts. Зміна мови не перезавантажує сторінку й не скидає форм.
import { useSyncExternalStore } from 'react';
import { EN } from './en';
import { EN_PATTERNS } from './enServer';

export type Lang = 'uk' | 'en';
type Params = Record<string, string | number | null | undefined>;

const KEY = 'datapale.lang';
const COUNTRY_KEY = 'datapale.country';
const DISMISSED_KEY = 'datapale.lang.dismissed';
const QUICK_MS = 2500; // пізніше мову саму не міняємо (людина вже читає) — лише пропонуємо

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* приватне вікно — вибір діє до закриття вкладки */
  }
}

const langOf = (country: string): Lang => (country === 'UA' ? 'uk' : 'en');

/** Вибір людини → країна за IP (з минулого візиту) → мова браузера. */
export function initialLang(saved: string | null, country: string | null, browser: string | undefined): Lang {
  if (saved === 'uk' || saved === 'en') return saved;
  if (country) return langOf(country);
  return (browser ?? 'uk').toLowerCase().startsWith('uk') ? 'uk' : 'en';
}

let chosen = ['uk', 'en'].includes(read(KEY) ?? ''); // чи обирала людина мову сама
const browser = typeof document === 'undefined' ? undefined : navigator.language; // у тестах браузера немає
let lang: Lang = initialLang(read(KEY), read(COUNTRY_KEY), browser);
let suggestion: Lang | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function apply() {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}
apply();

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export const getLang = () => lang;
const getSuggestion = () => suggestion;
export const useLang = () => useSyncExternalStore(subscribe, getLang, getLang);
export const useSuggestion = () => useSyncExternalStore(subscribe, getSuggestion, getSuggestion);

export function setLang(next: Lang) {
  lang = next;
  chosen = true;
  suggestion = null;
  write(KEY, next);
  apply();
  emit();
}
export function dismissSuggestion() {
  write(DISMISSED_KEY, lang);
  suggestion = null;
  emit();
}

let asked = false;
/** Країна за IP: Vercel сам обирає файл locale*.json (vercel.json), наш сервер IP не бачить. Мова за країною або пропозиція. */
export async function detectLang(): Promise<void> {
  if (asked) return;
  asked = true;
  const started = Date.now();
  let country: string | null = null;
  try {
    const res = await fetch('/locale.json');
    if (!res.ok) return;
    country = ((await res.json()) as { country?: string | null }).country ?? null;
  } catch {
    return; // сервер недоступний — лишається мова браузера
  }
  if (!country) return;
  write(COUNTRY_KEY, country);
  const expected = langOf(country);
  if (expected === lang) return;
  if (!chosen && Date.now() - started < QUICK_MS) {
    lang = expected;
    apply();
  } else if (read(DISMISSED_KEY) !== lang) suggestion = expected;
  emit();
}

export function translate(target: Lang, uk: string, params?: Params): string {
  const text = target === 'en' ? (EN[uk] ?? uk) : uk;
  return params ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k] ?? '') : m)) : text;
}
export const t = (uk: string, params?: Params) => translate(lang, uk, params);

/** Текст сервера обраною мовою: точний збіг або шаблон; невідомий лишається українським. */
export function serverText(text: string): string {
  if (lang !== 'en' || text in EN) return t(text);
  const hit = EN_PATTERNS.find(([re]) => re.test(text));
  return hit ? text.replace(hit[0], hit[1]) : text;
}

export const locale = () => (lang === 'en' ? 'en-GB' : 'uk-UA');
export const fmtDay = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString(locale()) : '—');
export const fmtTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(locale()) : '—');

type WithName = { name_ua: string; name_en?: string | null };
/** Назва з довідника чи набору обраною мовою. */
export const nm = (x: WithName) => (lang === 'en' && x.name_en ? x.name_en : x.name_ua);
export const ttl = (x: { title_ua: string; title_en?: string | null }) =>
  lang === 'en' && x.title_en ? x.title_en : x.title_ua;
export const byName = (a: WithName, b: WithName) => nm(a).localeCompare(nm(b), lang);

/** Словник підписів: значення перекладається під час читання, тож мова міняється одразу. */
export function localized<T extends Record<string, string>>(map: T): T {
  return new Proxy(map, {
    get: (m, k) => {
      const v = Reflect.get(m, k) as unknown;
      return typeof v === 'string' ? t(v) : v;
    },
  });
}
