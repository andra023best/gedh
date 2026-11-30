// Повнота перекладу (FR-13, NFR-22): кожен український рядок перекладених файлів має бути в словнику EN.
import { describe, expect, it } from 'vitest';
import { initialLang, translate } from './index';
import { EN } from './en';
import { EN_SERVER } from './enServer';
import { shortestTurn } from '../lib/world';

const CYR = /[А-Яа-яІіЇїЄєҐґ]/;
const FILES = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.ts', '!./en.ts', '!./enServer.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
// Сторінки, які ще не перекладено; список має спорожніти до кінця етапу дизайну
const NOT_YET = [
  'AdminConfigPages.tsx',
  'AdminRegistrationsPage.tsx',
  'AuditPage.tsx',
  'DatasetPages.tsx',
  'NotificationsPage.tsx',
  'ProfilePage.tsx',
  'SystemPage.tsx',
  'auditLabels.ts',
];

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g;
const literals = (s: string) =>
  [...s.matchAll(LITERAL)]
    .map((m) => (m[1] ?? m[2]).replace(/\\(['"\\])/g, '$1'))
    .filter((x) => CYR.test(x));

describe('переклад', () => {
  const texts = Object.entries(FILES)
    .filter(([f]) => !NOT_YET.some((n) => f.endsWith(n)))
    .map(([f, s]) => [f, stripComments(s)] as const);

  it('файли знайдено', () => expect(texts.length).toBeGreaterThan(15));

  it('усі рядки є в словнику EN', () => {
    const missing = [...new Set(texts.flatMap(([, s]) => literals(s)))].filter(
      (x) => !(x in EN) && x.trim() !== '— українська',
    );
    expect(missing).toEqual([]);
  });

  it('немає тексту поза t(…)', () => {
    const raw = texts.flatMap(([f, s]) => {
      const rest = s.replace(LITERAL, "''");
      return rest
        .split('\n')
        .filter((l) => CYR.test(l))
        .map((l) => `${f}: ${l.trim()}`);
    });
    expect(raw).toEqual([]);
  });

  it('у словнику немає ключів, яких ніхто не використовує', () => {
    const all = new Set(Object.values(FILES).flatMap((x) => literals(stripComments(x))));
    const unused = Object.keys(EN).filter((k) => CYR.test(k) && !all.has(k) && !(k in EN_SERVER));
    expect(unused).toEqual([]);
  });

  it('параметри в перекладі ті самі', () => {
    const vars = (x: string) => [...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [uk, en] of Object.entries(EN)) expect([uk, vars(en)]).toEqual([uk, vars(uk)]);
  });
});

describe('вибір мови (S-44)', () => {
  it('вибір людини → країна → браузер', () => {
    expect(initialLang('en', 'UA', 'uk')).toBe('en');
    expect(initialLang(null, 'UA', 'en-US')).toBe('uk');
    expect(initialLang(null, 'PL', 'uk')).toBe('en');
    expect(initialLang(null, null, 'uk-UA')).toBe('uk');
    expect(initialLang('хтозна', null, 'de')).toBe('en');
  });
  it('без перекладу — українська, параметри підставляються', () => {
    expect(translate('en', 'немає такого {n}', { n: 5 })).toBe('немає такого 5');
  });
});

it('глобус повертається найкоротшим шляхом', () => {
  expect(shortestTurn(170, -170)).toBe(20);
  expect(shortestTurn(-170, 170)).toBe(-20);
  expect(shortestTurn(10, 370)).toBe(0);
});
