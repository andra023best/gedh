// Текст згоди на обробку персональних даних (DG-09, DG-10) — розділами; вікно для читання під час реєстрації.
// Список розділів розбирає consentSections. Приймається версія українського тексту; англійською — переклад тієї самої версії.
import { getLang, t } from '../i18n';
import Sheet from './Sheet';

export type Consent = { text_version: string; text: string; text_en?: string | null };

/** «1. Назва. Текст…» → розділи; що не вдалося розібрати, показуємо як є. */
function consentSections(text: string): { title: string; body: string }[] {
  return text
    .trim()
    .split(/\n\s*(?=\d+\. )/)
    .map((part) => {
      const flat = part.replace(/\s+/g, ' ').trim();
      const m = flat.match(/^\d+\. ([^.]+)\. (.+)$/);
      return m ? { title: m[1], body: m[2] } : { title: '', body: flat };
    });
}

export default function ConsentText({ consent }: { consent: Consent }) {
  const en = getLang() === 'en' && consent.text_en;
  const [head, ...sections] = consentSections(en ? consent.text_en! : consent.text);
  return (
    <div className="consent-doc">
      <p className="hint">
        {head.title || head.body} · {t('версія {n}', { n: consent.text_version })}
      </p>
      {en && <p className="hint">{t('Довідковий переклад: якщо тексти розходяться, діє український.')}</p>}
      <ol>
        {sections.map((s) => (
          <li key={s.title + s.body}>
            {s.title && <h3>{s.title}</h3>}
            <p>{s.body}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ConsentDialog({ consent, open, onClose }: { consent?: Consent; open: boolean; onClose: () => void }) {
  return (
    <Sheet title={t('Згода на обробку персональних даних')} open={open} onClose={onClose}>
      {consent ? <ConsentText consent={consent} /> : <p>{t('Завантаження…')}</p>}
    </Sheet>
  );
}
