// «Про платформу» наочно (S-49): шлях даних, ролі й журнал аудиту, який можна спробувати підробити.
// Самі покази нічого не надсилають на сервер; хеші ланцюжка рахуються у браузері.
import { useEffect, useState } from 'react';
import { t } from '../i18n';

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------------------- шлях даних
type Step = [string, string];
const PATHS: Record<'open' | 'closed', Step[]> = {
  open: [
    ['Джерело', 'World Bank, IMF і BIS віддають показники через свої API.'],
    ['Імпорт', 'Сервер забирає дані за розкладом і зберігає хеш відповіді.'],
    ['Перевірка', 'Повнота, довідники, періоди, повтори, діапазони — без участі людини.'],
    ['Версія', 'Нова з’являється, лише коли значення змінилися. Попередні лишаються.'],
    ['Ви', 'Карта, графіки, порівняння, файл CSV або JSON.'],
  ],
  closed: [
    ['Постачальник', 'Завантажує набір за шаблоном і вказує першоджерело.'],
    ['Перевірка', 'Одинадцять правил. Критична помилка — набір не проходить.'],
    ['DG-офіцер', 'Перевіряє першоджерело й публікує набір.'],
    ['Заявка', 'Організація просить конкретний набір і пояснює навіщо.'],
    ['Два погодження', 'Адміністратор вирішує, хто й навіщо. Постачальник — що й скільки.'],
    ['Дозвіл', 'Після угоди — до 180 днів. Потім дані видаляють і підтверджують це.'],
  ],
};

export function PathDemo() {
  const [kind, setKind] = useState<'open' | 'closed'>('open');
  const [at, setAt] = useState(0);
  const [auto, setAuto] = useState(() => !still());
  const steps = PATHS[kind];

  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => setAt((i) => (i + 1) % steps.length), 2800);
    return () => clearInterval(timer);
  }, [auto, steps.length]);

  return (
    <div className="path-demo">
      <div className="globe-tools">
        <div className="seg" role="group" aria-label={t('Які дані показати')}>
          {(['open', 'closed'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setAt(0);
              }}
            >
              {k === 'open' ? t('Відкриті дані') : t('Закриті дані')}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setAuto(!auto)}>
          {auto ? t('Зупинити') : t('Показати рух')}
        </button>
      </div>
      <ol className={`path-line n${steps.length}`} style={{ ['--at' as string]: at, ['--n' as string]: steps.length }}>
        {steps.map(([name], i) => (
          <li key={name} className={i < at ? 'past' : i === at ? 'now' : undefined}>
            <button
              type="button"
              aria-current={i === at ? 'step' : undefined}
              onClick={() => {
                setAuto(false);
                setAt(i);
              }}
            >
              {t(name)}
            </button>
          </li>
        ))}
        <i className="path-dot" aria-hidden="true" />
      </ol>
      <p className="path-text" key={kind + at} aria-live={auto ? 'off' : 'polite'}>
        {t(steps[at][1])}
      </p>
      {kind === 'closed' && <p className="synthetic">{t('На цій навчальній платформі закриті набори синтетичні.')}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------- ролі
const ROLES: { name: string; can: string[]; cannot: string }[] = [
  { name: 'Аналітик', can: ['карта й профілі країн', 'порівняння й рейтинг', 'файли та API-ключ'], cannot: 'бачити закриті дані' },
  { name: 'Представник організації', can: ['усе, що аналітик', 'заявки на закриті дані', 'дані за дозволом'], cannot: 'погоджувати заявки' },
  { name: 'Постачальник даних', can: ['завантаження наборів', 'друге погодження', 'вибір версії для дозволу'], cannot: 'опублікувати власний набір' },
  { name: 'Адміністратор', can: ['перевірка організацій', 'перше погодження', 'конектори й довідники'], cannot: 'бачити журнал аудиту' },
  { name: 'DG-офіцер', can: ['публікація наборів', 'журнал аудиту', 'призупинення дозволів'], cannot: 'видавати доступ' },
];

export function RolesDemo() {
  const [at, setAt] = useState(0);
  const r = ROLES[at];
  return (
    <div className="roles-demo">
      <ul>
        {ROLES.map((x, i) => (
          <li key={x.name}>
            <button type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
              {t(x.name)}
            </button>
          </li>
        ))}
      </ul>
      <div className="role-card" key={at} aria-live="polite">
        <p className="hint">{t('може')}</p>
        {r.can.map((x) => (
          <p key={x} className="big">
            {t(x)}
          </p>
        ))}
        <p className="hint">{t('не може')}</p>
        <p className="big no">{t(r.cannot)}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- журнал із ланцюжком хешів
const RECORDS = ['Дельта подала заявку', 'Адміністратор погодив', 'Постачальник погодив', 'Дельта отримала файл'];
const FORGED = 'Адміністратор відхилив';

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Хеш кожного запису містить хеш попереднього, тож зміна одного ламає всі наступні. */
async function chain(records: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const r of records) out.push(await sha(`${out.at(-1) ?? ''}|${r}`));
  return out;
}

export function ChainDemo() {
  const [forged, setForged] = useState(false);
  const [hashes, setHashes] = useState<{ stored: string[]; now: string[] } | null>(null);
  useEffect(() => {
    if (!globalThis.crypto?.subtle) return; // лише захищене з'єднання; без нього показ просто не з'явиться
    let alive = true;
    const current = RECORDS.map((r, i) => (forged && i === 1 ? FORGED : r));
    void Promise.all([chain(RECORDS), chain(current)]).then(([stored, now]) => alive && setHashes({ stored, now }));
    return () => {
      alive = false;
    };
  }, [forged]);
  if (!hashes) return null;
  return (
    <div className="chain-demo">
      <ol>
        {RECORDS.map((r, i) => {
          const broken = hashes.now[i] !== hashes.stored[i];
          return (
            <li key={r} className={broken ? 'broken' : undefined}>
              <b>{t(forged && i === 1 ? FORGED : r)}</b>
              <code>{hashes.now[i].slice(0, 12)}…</code>
              <span className={broken ? 'status bad' : 'status good'}>{broken ? t('хеш не збігається') : t('збігається')}</span>
            </li>
          );
        })}
      </ol>
      <button type="button" className="primary" aria-pressed={forged} onClick={() => setForged(!forged)}>
        {forged ? t('Повернути як було') : t('Підробити другий запис')}
      </button>
    </div>
  );
}
