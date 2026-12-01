// Поля заявки «я представник організації» (UC-01 AC1, FR-04): однакові в реєстрації й у профілі (S-59).
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { t } from '../i18n';
import { OTHER_ORG } from '../lib/orgForm';
import { api } from '../lib/session';
import FileDrop from './FileDrop';
import Select from './Select';

type Org = { id: string; name: string; country_code: string };

export default function OrgFields({ name }: { /** ПІБ, якщо людина його вже вказала */ name: string | null }) {
  const orgs = useQuery({ queryKey: ['organizations'], queryFn: () => api<Org[]>('/organizations') });
  const [choice, setChoice] = useState('');
  return (
    <>
      <label>
        {t('ПІБ (за ним перевіряють належність до організації)')}
        <input name="full_name" defaultValue={name ?? ''} required minLength={2} maxLength={200} autoComplete="name" />
      </label>
      <label>
        {t('Організація')}
        <Select name="organization_id" value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="" disabled>
            {t('— оберіть —')}
          </option>
          {orgs.data?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.country_code})
            </option>
          ))}
          <option value={OTHER_ORG}>{t('Моєї організації немає в списку')}</option>
        </Select>
      </label>
      {choice === OTHER_ORG && (
        <label>
          {t('Назва організації')}
          <input name="organization_name" required maxLength={200} />
        </label>
      )}
      <label>
        {t('Посада')}
        <input name="position" required maxLength={200} autoComplete="organization-title" />
      </label>
      <label>
        {t('Навіщо організації доступ (≥ 10 символів)')}
        <textarea name="purpose" required minLength={10} maxLength={2000} rows={3} />
      </label>
      <div>
        <p className="hint">{t('Документ, що підтверджує працевлаштування. Не потрібен, якщо e-mail на домені організації.')}</p>
        <FileDrop small name="verification_document" accept=".pdf,.png,.jpg,.jpeg" hint={t('PDF, PNG або JPEG до 2 МБ')} />
      </div>
    </>
  );
}
