// Завантаження набору (UC-12). Спершу файл; решту полів система заповнює тим, що вже знає (S-53), людина перевіряє.
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { localized, nm, t } from '../i18n';
import { today } from '../lib/dates';
import { blobFetch } from '../lib/download';
import { errorText } from '../lib/messages';
import { api, ApiError } from '../lib/session';
import { inspect, type Inspected } from '../lib/uploadFile';
import { DateField } from './DatePicker';
import FileDrop from './FileDrop';
import Select from './Select';

type Named = { code: string; name_ua: string; name_en: string };
type Source = { document_title: string; methodology: string; responsible_person: string };
type Hints = {
  country: Named;
  position: string | null;
  sources: Source[];
  indicators: (Named & { category_code: string | null })[];
};
type Previous = Source & { document_number: string | null; url: string | null; internal_ref: string | null };
type Fields = Source & { category_code: string; title_ua: string; title_en: string };
type Target = { id: string; versions: { id: string }[] };

const KINDS = ['number', 'url', 'internal'] as const;
const KIND_UK = localized<Record<string, string>>({ number: 'Номер і дата', url: 'Посилання', internal: 'Внутрішній номер' });
const EMPTY: Fields = { category_code: '', title_ua: '', title_en: '', document_title: '', methodology: '', responsible_person: '' };

export default function UploadForm<V>({ target, onDone }: { target: Target | null; onDone: (v: V) => void }) {
  const hints = useQuery({ queryKey: ['upload-hints'], queryFn: () => api<Hints>('/provider/upload-hints') });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Named[]>('/categories'), enabled: !target });
  const last = target?.versions[0]?.id;
  const previous = useQuery({
    queryKey: ['version', last],
    queryFn: () => api<{ source: Previous | null }>(`/dataset-versions/${last}`),
    enabled: Boolean(last),
  });
  const before = target ? previous.data?.source : null;

  const [file, setFile] = useState<Inspected | null>(null);
  const [typed, setTyped] = useState<Partial<Fields>>({}); // введене людиною важливіше за підказки
  const [picked, setPicked] = useState<(typeof KINDS)[number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ready = file && 'records' in file ? file : null;
  const found = ready ? (hints.data?.indicators ?? []).filter((i) => ready.indicators.includes(i.code)) : [];
  const cats = [...new Set(found.map((i) => i.category_code).filter(Boolean))];
  const country = hints.data?.country;
  const one = found.length === 1 && country ? found[0] : null;
  const suggested: Fields = {
    ...EMPTY,
    responsible_person: hints.data?.position ?? '',
    ...(before && {
      document_title: before.document_title,
      methodology: before.methodology,
      responsible_person: before.responsible_person,
    }),
    category_code: cats.length === 1 ? cats[0]! : '',
    title_ua: one ? `${one.name_ua}: ${country!.name_ua}` : '',
    title_en: one ? `${one.name_en}: ${country!.name_en}` : '',
  };
  const f = { ...suggested, ...typed };
  const set = (k: keyof Fields) => ({
    name: k in SOURCE_NAMES ? SOURCE_NAMES[k as keyof Source] : k,
    value: f[k],
    onChange: (e: { target: { value: string } }) => setTyped({ ...typed, [k]: e.target.value }),
  });
  const kind = picked ?? (before && !before.document_number ? (before.url ? 'url' : 'internal') : 'number');
  // минуле значення — лише зразок: у нової версії зазвичай новий документ
  const sample = (v: string | null | undefined, example: string) => (v ? t('минулого разу: {v}', { v }) : example);

  async function pick(x: File | null) {
    setError(null);
    setFile(x ? inspect(new Uint8Array(await x.arrayBuffer())) : null);
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    if (target) {
      form.set('dataset_id', target.id);
      form.set('category_code', '-');
    }
    for (const [k, v] of [...form.entries()]) if (v === '') form.delete(k);
    setBusy(true);
    try {
      onDone(await api<V>('/provider/uploads', { method: 'POST', body: form }));
    } catch (err) {
      const codes: Record<string, string> = {
        SOURCE_REQUIRED: t('Вкажіть першоджерело повністю: документ, методику, відповідальну особу й хоча б один ідентифікатор.'),
        DUPLICATE_FILE: t('Цей файл уже завантажували.'),
        UNSUPPORTED_FILE_TYPE: t('Це не CSV і не JSON. Excel збережіть як CSV за шаблоном.'),
      };
      setError(err instanceof ApiError && codes[err.code] ? codes[err.code] : errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <FileDrop
        accept=".csv,.json"
        hint={t('CSV або JSON до 5 МБ')}
        required
        info={ready ? [t('записів: {n}', { n: ready.records }), ...found.map(nm)].join(' · ') : null}
        onPick={(x) => void pick(x)}
      />
      {file && 'error' in file && (
        <p className="error" role="alert">
          {t(file.error)}
        </p>
      )}
      <p className="hint">
        {t('Лише за шаблоном:')}{' '}
        <button type="button" className="link" onClick={() => void blobFetch('/templates/upload.csv')}>
          CSV
        </button>
        {' · '}
        <a href="/api/templates/upload.schema.json" target="_blank" rel="noreferrer">
          JSON Schema
        </a>
      </p>
      {ready && (
        <>
          {!target && (
            <div className="form-grid">
              <label className="wide">
                {t('Категорія')}
                <Select required {...set('category_code')}>
                  <option value="" disabled>
                    {t('— оберіть —')}
                  </option>
                  {categories.data?.map((c) => (
                    <option key={c.code} value={c.code}>
                      {nm(c)}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {t('Назва українською')}
                <input required maxLength={300} {...set('title_ua')} />
              </label>
              <label>
                {t('Назва англійською')}
                <input required maxLength={300} {...set('title_en')} />
              </label>
            </div>
          )}
          <h3>{t('Першоджерело')}</h3>
          <p className="hint">
            {before
              ? t('Заповнено з попередньої версії — перевірте й додайте новий документ.')
              : t('Документ, з якого взято числа: за ним DG-офіцер перевірить набір.')}
          </p>
          {!target && (hints.data?.sources.length ?? 0) > 0 && (
            <div className="reuse">
              <span>{t('Як минулого разу:')}</span>
              {hints.data!.sources.map((s) => (
                <button
                  key={`${s.document_title}${s.methodology}${s.responsible_person}`}
                  type="button"
                  aria-pressed={f.document_title === s.document_title && f.methodology === s.methodology}
                  onClick={() => setTyped({ ...typed, ...s })}
                >
                  {s.document_title}
                </button>
              ))}
            </div>
          )}
          <label>
            {t('Назва документа')}
            <input
              required
              maxLength={300}
              placeholder={t('Наприклад: збірник «Оплата праці за регіонами»')}
              {...set('document_title')}
            />
          </label>
          <div>
            <div className="seg" role="group" aria-label={t('Чим підтверджено документ')}>
              {KINDS.map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setPicked(k)}>
                  {KIND_UK[k]}
                </button>
              ))}
            </div>
            {/* приховані поля лишаються у формі: уже введене не губиться й теж надсилається */}
            <div className="form-grid" hidden={kind !== 'number'}>
              <label>
                {t('Номер')}
                <input
                  name="source_document_number"
                  maxLength={100}
                  required={kind === 'number'}
                  placeholder={sample(before?.document_number, t('Наприклад: {v}', { v: '12-01/345' }))}
                />
              </label>
              <DateField label={t('Дата')} name="source_document_date" max={today()} required={kind === 'number'} />
            </div>
            <label hidden={kind !== 'url'}>
              {t('Адреса документа (https://…)')}
              <input
                name="source_url"
                type="url"
                maxLength={500}
                required={kind === 'url'}
                placeholder={sample(before?.url, 'https://')}
              />
            </label>
            <label hidden={kind !== 'internal'}>
              {t('Внутрішній номер')}
              <input
                name="source_internal_ref"
                maxLength={200}
                required={kind === 'internal'}
                placeholder={sample(before?.internal_ref, t('Наприклад: {v}', { v: 'REG-2026-118' }))}
              />
            </label>
          </div>
          <label>
            {t('Методика')}
            <textarea
              required
              rows={2}
              placeholder={t('Наприклад: вибіркове обстеження підприємств, середнє за квартал')}
              {...set('methodology')}
            />
          </label>
          <label>
            {t('Відповідальна особа (достатньо посади, без ПІБ)')}
            <input required maxLength={200} {...set('responsible_person')} />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy}>
            {busy ? t('Перевірка файлу…') : t('Завантажити й перевірити')}
          </button>
        </>
      )}
    </form>
  );
}

const SOURCE_NAMES: Record<keyof Source, string> = {
  document_title: 'source_document_title',
  methodology: 'source_methodology',
  responsible_person: 'source_responsible_person',
};
