// Екран гостя й «Про платформу» — єдине, що бачить гість (S-36, S-44, S-46): що це, звідки дані, рівні доступу,
// як отримати закриті дані. Карта з даними, каталог і картки показників — лише після входу.
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChainDemo, PathDemo, RolesDemo } from '../components/AboutDemos';
import Globe from '../components/Globe';
import LifeDemo from '../components/LifeDemo';
import { t } from '../i18n';
import { useAuth } from '../lib/authContext';

const STEPS: [string, string][] = [
  ['Заявка', 'Країна, категорія, період і мета — нічого зайвого.'],
  ['Хто й навіщо', 'Перше погодження дає адміністратор платформи.'],
  ['Що й скільки', 'Друге погодження — за постачальником даних.'],
  ['Угода', 'Умови фіксує хеш тексту, який прийняла організація.'],
  ['Доступ', 'Не довше ніж 180 днів, з перевіркою на кожному запиті.'],
];
const LEVELS: [string, string, string][] = [
  ['Гість', 'без входу', 'Ця сторінка й реєстрація.'],
  ['Відкриті дані', 'після підтвердження e-mail', 'Карта, профілі країн, графіки, порівняння, вивантаження.'],
  ['Закриті дані', 'за дозволом', 'Лише погоджені країна, категорія й період.'],
];
const CONTROLS: [string, string][] = [
  ['Слід лишає кожна дія.', 'Журнал аудиту з ланцюжком хешів. Змінити запис не може навіть адміністратор.'],
  ['Якість — до публікації.', 'Одинадцять правил для кожного файлу й перевірка першоджерела людиною.'],
  ['Про вас — мінімум.', 'Ви бачите, що зберігається, можете завантажити копію й видалити обліковий запис. Сервери в ЄС.'],
];

function Actions() {
  return (
    <div className="hero-actions">
      <Link to="/register" className="btn primary">
        {t('Отримати доступ')}
      </Link>
      <Link to="/login" className="btn primary">
        {t('Увійти')}
      </Link>
    </div>
  );
}

export default function AboutPage() {
  const { user } = useAuth();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView(); // посилання з профілю
  }, [hash]);
  return (
    <div className="about-page">
      <h1>{t('Про платформу')}</h1>
      <p className="lead">{t('DataPale — місце, де країни й організації обмінюються макроекономічними даними, а кожен крок можна перевірити.')}</p>

      <section>
        <h2 className="rise">{t('Як дані доходять до вас')}</h2>
        <PathDemo />
      </section>
      <section>
        <h2 className="rise">{t('Хто що може')}</h2>
        <RolesDemo />
      </section>
      <section>
        <h2 className="rise">{t('Спробуйте підробити журнал')}</h2>
        <p>{t('Кожен запис містить хеш попереднього. Змініть один — зламаються всі наступні.')}</p>
        <ChainDemo />
      </section>
      <section id="life">
        <h2 className="rise">{t('Як живуть ваші дані')}</h2>
        <LifeDemo />
      </section>

      <p className="hint">{t('Навчальний командний проєкт групи ОІ-34 з дисципліни «Проєктування інформаційних систем».')}</p>
      {!user && <Actions />}
    </div>
  );
}

/** Головна для гостя: короткі екрани замість довгого тексту; глобус тут декоративний і даних не показує. */
export function Landing({ notice }: { notice?: string }) {
  return (
    <>
      {notice && (
        <p className="banner" role="status">
          {notice}
        </p>
      )}
      <section className="hero">
        <div className="hero-globe">
          <Globe decorative />
        </div>
        <h1>
          <span>{t('Дані')}</span>
          <span>{t('всередині')}</span>
          <span>{t('межі.')}</span>
        </h1>
        <div className="hero-foot">
          <p>{t('Керований обмін макроекономічними даними між країнами й організаціями.')}</p>
        </div>
      </section>

      <section className="pale">
        <div className="pale-fence" aria-hidden="true">
          {Array.from({ length: 48 }, (_, i) => (
            <i key={i} />
          ))}
        </div>
        <p className="pale-text rise">{t('Межу дані перетинають лише за правилами.')}</p>
        <ol className="pale-steps">
          {STEPS.map(([name, text]) => (
            <li key={name} className="rise">
              <b>{t(name)}</b>
              <span>{t(text)}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="levels" aria-label={t('Рівні доступу')}>
        {LEVELS.map(([name, who, text]) => (
          <div key={name}>
            <small>{t(who)}</small>
            <h2>{t(name)}</h2>
            <p>{t(text)}</p>
          </div>
        ))}
      </section>

      <section className="controls">
        {CONTROLS.map(([name, text]) => (
          <div key={name} className="rise">
            <h2>{t(name)}</h2>
            <p>{t(text)}</p>
          </div>
        ))}
      </section>

      <section className="closing">
        <p>
          <b>25</b> {t('країн')} <b>10</b> {t('показників')} <b>3</b> {t('джерела')}
        </p>
        <Actions />
      </section>
      <footer className="foot">
        <span>{t('Навчальний командний проєкт групи ОІ-34 з дисципліни «Проєктування інформаційних систем».')}</span>
      </footer>
    </>
  );
}
