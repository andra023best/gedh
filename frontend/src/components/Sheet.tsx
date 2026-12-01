// Вікно збоку: форма чи деталі, не втрачаючи місця на сторінці. Рідний dialog: фокус усередині.
// Закривається кнопкою, Esc або клацанням поза вікном (S-52).
import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from 'react';
import { t } from '../i18n';

export default function Sheet({
  title,
  open,
  onClose,
  wide = false,
  keep = false,
  children,
}: {
  title: ReactNode;
  open: boolean;
  onClose: () => void;
  wide?: boolean;
  /** Лишати вміст після закриття: випадкове клацання поза вікном не стирає заповнену форму. */
  keep?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const isOpen = useRef(open);
  const id = useId();
  useEffect(() => {
    isOpen.current = open;
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // подія на тлі має ціллю сам dialog; на його внутрішніх відступах — теж, тому звіряємо координати
  const outside = (e: PointerEvent<HTMLDialogElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return (
      e.target === e.currentTarget &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    );
  };

  return (
    <dialog
      ref={ref}
      className={wide ? 'sheet wide' : 'sheet'}
      aria-labelledby={id}
      // подія приходить із запізненням: якщо нас уже закрила сторінка (відкрила інше вікно), вдруге не повідомляємо
      onClose={() => isOpen.current && onClose()}
      onPointerDown={(e) => {
        pressedOutside.current = outside(e);
      }}
      onPointerUp={(e) => {
        // натиснули й відпустили саме поза вікном: виділення тексту, що «виїхало» за край, вікна не закриває
        if (pressedOutside.current && outside(e)) onClose();
      }}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <button type="button" onClick={onClose}>
          {t('Закрити')}
        </button>
      </header>
      {(open || keep) && children}
    </dialog>
  );
}
