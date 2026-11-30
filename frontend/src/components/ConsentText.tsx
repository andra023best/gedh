// Текст згоди на обробку персональних даних (DG-09, DG-10) — розділами; вікно для читання під час реєстрації.
// Список розділів розбирає consentSections. Приймається версія українського тексту; англійською — переклад тієї самої версії.
import { useEffect, useRef } from 'react';
import { getLang, t } from '../i18n';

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
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal(); // рідне вікно: фокус усередині, Esc закриває
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-labelledby="consent-title" onClose={onClose}>
      <header>
        <h2 id="consent-title">{t('Згода на обробку персональних даних')}</h2>
        <button type="button" onClick={onClose}>
          {t('Закрити')}
        </button>
      </header>
      {consent ? <ConsentText consent={consent} /> : <p>{t('Завантаження…')}</p>}
    </dialog>
  );
}
