// Поле файлу у стилі сайту: перетягнути або натиснути (S-51, спільне для всіх форм — S-56).
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { t } from '../i18n';

export default function FileDrop({
  name = 'file',
  accept,
  hint,
  info,
  required,
  small,
  onPick,
}: {
  name?: string;
  accept: string;
  hint: string;
  /** Що показати замість розміру обраного файлу. */
  info?: string | null;
  required?: boolean;
  small?: boolean;
  onPick?: (f: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const form = input.current?.form;
    const reset = () => setFile(null);
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, []);
  const pick = (f: File | null) => {
    setFile(f);
    onPick?.(f);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files[0];
    if (!f || !input.current) return;
    const dt = new DataTransfer();
    dt.items.add(f);
    input.current.files = dt.files;
    pick(f);
  };
  const size = file && (file.size < 1024 * 1024 ? t('{n} КБ', { n: Math.max(1, Math.round(file.size / 1024)) }) : t('{n} МБ', { n: (file.size / 1024 / 1024).toFixed(1) }));
  return (
    <label
      className={`drop${small ? ' small' : ''}${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <input
        ref={input}
        name={name}
        type="file"
        accept={accept}
        required={required}
        className="sr-only"
        onChange={(e) => pick(e.target.files?.[0] ?? null)}
      />
      <b>{file?.name ?? t('Перетягніть файл або натисніть, щоб обрати')}</b>
      <span>{(file && (info ?? size)) || hint}</span>
    </label>
  );
}
