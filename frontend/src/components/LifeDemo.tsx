// «Життя ваших даних» на «Про платформу» (S-56): що про людину зберігається на кожному етапі (табл. 3.26, DG-23, DG-24).
// Показ нічого не надсилає на сервер. Справжній стан саме ваших даних — у профілі.
import { useEffect, useState } from 'react';
import { t } from '../i18n';

const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const STEPS: [string, string][] = [
  ['Реєстрація', 'Нікнейм, e-mail і країна; ПІБ — лише за бажанням. Не підтвердили пошту за добу — стираємо й це.'],
  ['Відкриті дані', 'Пошту підтверджено — можна працювати. Далі нічого про вас не питаємо.'],
  ['Організація', 'Лише якщо ви її представляєте: ПІБ, посада, мета й документ для перевірки.'],
  ['Користування', 'Через 30 днів після рішення документ видалено. Сповіщення старші за 180 днів зникають самі.'],
  ['Видалення', 'Доступ закрито одразу: входи, дозволи й ключі не діють. Пішов останній відлік.'],
  ['Ще 30 днів', 'Усе особисте стерто. У журналі лишився номер, за яким вас не впізнати.'],
  ['Через 3 роки', 'Сплив строк для доказів: згоди, угод і журналу. Про вас не лишилося нічого.'],
];

// стан кожного виду даних на кожному кроці: - ще немає, + є, ~ є без імені, x видалено
const DATA: [string, string][] = [
  ['Нікнейм, e-mail, країна', '+++++xx'],
  ['ПІБ, посада, мета', '--+++xx'],
  ['Документ верифікації', '--+xxxx'],
  ['Згода: версія, час, IP', '++++++x'],
  ['Заявки, дозволи, вивантаження', '---++~x'],
  ['Входи', '-++++xx'],
  ['Сповіщення', '-+++++x'],
  ['Слід у журналі аудиту', '-++++~x'],
];
const STATE: Record<string, [string, string]> = {
  '-': ['none', 'ще немає'],
  '+': ['kept', 'зберігається'],
  '~': ['anon', 'без імені'],
  x: ['gone', 'видалено'],
};

export default function LifeDemo() {
  const [at, setAt] = useState(0);
  const [auto, setAuto] = useState(() => !still());
  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => setAt((i) => (i + 1) % STEPS.length), 3600);
    return () => clearInterval(timer);
  }, [auto]);
  const kept = DATA.filter(([, s]) => '+~'.includes(s[at])).length;

  return (
    <div className="path-demo life-demo">
      <div className="globe-tools">
        <button type="button" onClick={() => setAuto(!auto)}>
          {auto ? t('Зупинити') : t('Показати рух')}
        </button>
      </div>
      <ol className="path-line n7" style={{ ['--at' as string]: at, ['--n' as string]: STEPS.length }}>
        {STEPS.map(([name], i) => (
          <li key={i} className={i < at ? 'past' : i === at ? 'now' : undefined}>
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
      <p className="path-text" key={at} aria-live={auto ? 'off' : 'polite'}>
        {t(STEPS[at][1])}
      </p>
      <ul className="life">
        {DATA.map(([name, s]) => {
          const [cls, text] = STATE[s[at]];
          return (
            <li key={name} className={cls}>
              <b>{t(name)}</b>
              <small>{t(text)}</small>
            </li>
          );
        })}
      </ul>
      <p className="hint" aria-hidden="true">
        {t('Зберігається {n} із {m}', { n: kept, m: DATA.length })}
      </p>
    </div>
  );
}
