// UC-02 «Розглянути заявку» (FR-03, FR-04; D-01): представники організацій. Особистих записів тут немає (S-59).
// Черга ліворуч, заявка й рішення праворуч (S-54).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fmtDay, localized, nm, t } from '../i18n';
import { blobFetch } from '../lib/download';
import { errorText, ROLE_UK } from '../lib/messages';
import { api, post } from '../lib/session';
import Select from '../components/Select';

type Org = { id: string; name: string; type: string; country_code: string; status?: string };
type Named = { code: string; name_ua: string; name_en?: string };
type Registration = {
  id: string;
  status: string;
  purpose: string;
  submitted_at: string;
  has_document: boolean;
  email_domain_matches_organization: boolean | null;
  organization_name: string | null;
  clarification_note: string | null;
  clarification_answer: string | null;
  applicant: {
    full_name: string;
    email: string;
    position: string | null;
    country_code: string;
    organization: Org | null;
  };
};

const ROLES = ['ORG_REPRESENTATIVE', 'DATA_PROVIDER'];
const ORG_TYPE_UK = localized<Record<string, string>>({
  GOVERNMENT: 'державна установа',
  UNIVERSITY: 'університет',
  ANALYTICS_COMPANY: 'аналітична компанія',
});
const waits = (r: Registration) => r.status === 'NEEDS_CLARIFICATION' && !r.clarification_answer;

export default function AdminRegistrationsPage() {
  const qc = useQueryClient();
  const queue = useQuery({
    queryKey: ['registrations'],
    queryFn: () => api<{ items: Registration[]; total: number }>('/admin/registrations'),
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // ті, де чекаємо відповіді заявника, — у кінці: зараз із ними нічого робити
  const items = [...(queue.data?.items ?? [])].sort((a, b) => Number(waits(a)) - Number(waits(b)));
  const current = items.find((r) => r.id === selected) ?? items[0];

  return (
    <section>
      <h1>{t('Заявки організацій')}</h1>
      {done && (
        <p className="ok" role="status">
          {done}
        </p>
      )}
      {queue.isLoading && <p>{t('Завантаження…')}</p>}
      {queue.error && <p className="error">{errorText(queue.error)}</p>}
      {queue.data && items.length === 0 && <p className="empty">{t('Черга порожня.')}</p>}
      {current && (
        <div className="split">
          <ul className="picker tall">
            {items.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={r.id === current.id}
                  onClick={() => {
                    setSelected(r.id);
                    setDone(null);
                  }}
                >
                  <span>
                    {r.applicant.full_name}
                    <small className={waits(r) ? 'status wait' : undefined}>
                      {waits(r) ? t('чекаємо відповіді') : fmtDay(r.submitted_at)}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Review
            key={current.id}
            r={current}
            onDone={(text) => {
              setDone(text);
              setSelected(null);
              void qc.invalidateQueries({ queryKey: ['registrations'] });
            }}
          />
        </div>
      )}
    </section>
  );
}

function Review({ r, onDone }: { r: Registration; onDone: (text: string) => void }) {
  const qc = useQueryClient();
  const countries = useQuery({ queryKey: ['countries'], queryFn: () => api<Named[]>('/countries') });
  const orgs = useQuery({ queryKey: ['admin-orgs'], queryFn: () => api<Org[]>('/admin/organizations') });
  const verified = (orgs.data ?? []).filter((o) => o.status === 'VERIFIED');
  const [role, setRole] = useState(ROLES[0]);
  const [orgId, setOrgId] = useState(r.applicant.organization?.id ?? '');
  const [orgType, setOrgType] = useState('ANALYTICS_COMPANY');
  const [mode, setMode] = useState<'decide' | 'reject' | 'clarify'>('decide');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const country = countries.data?.find((c) => c.code === r.applicant.country_code);
  const unknownOrg = r.organization_name && !r.applicant.organization && !orgId;

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown; done: string }) => post(`/admin/registrations/${r.id}/${path}`, body),
    onSuccess: (_, v) => onDone(`${r.applicant.full_name}: ${v.done}.`),
    onError: (err) => setError(errorText(err)),
  });
  const createOrg = useMutation({
    mutationFn: () =>
      post<Org>('/admin/organizations', { name: r.organization_name, type: orgType, country_code: r.applicant.country_code }),
    onSuccess: async (org) => {
      await qc.invalidateQueries({ queryKey: ['admin-orgs'] });
      setOrgId(org.id);
    },
    onError: (err) => setError(errorText(err)),
  });
  const switchTo = (m: typeof mode) => {
    setMode(m);
    setText('');
    setError(null);
  };
  const match = r.email_domain_matches_organization;

  return (
    <div>
      <h2>{r.applicant.full_name}</h2>
      <dl className="kv">
        <dt>E-mail</dt>
        <dd>
          {r.applicant.email}
          {match !== null && (
            <div className={match ? 'status good' : 'status wait'}>
              {match ? t('домен збігається з доменом організації') : t('домен не збігається з доменом організації')}
            </div>
          )}
        </dd>
        <dt>{t('Країна')}</dt>
        <dd>{country ? nm(country) : r.applicant.country_code}</dd>
        {(r.applicant.organization || r.organization_name) && (
          <>
            <dt>{t('Організація')}</dt>
            <dd>{r.applicant.organization?.name ?? r.organization_name}</dd>
          </>
        )}
        {r.applicant.position && (
          <>
            <dt>{t('Посада')}</dt>
            <dd>{r.applicant.position}</dd>
          </>
        )}
        <dt>{t('Мета')}</dt>
        <dd>{r.purpose}</dd>
        {r.has_document && (
          <>
            <dt>{t('Документ')}</dt>
            <dd>
              {/* документ потребує токена, тому завантажуємо через fetch */}
              <button type="button" className="link" onClick={() => void blobFetch(`/admin/registrations/${r.id}/document`)}>
                {t('Завантажити документ')}
              </button>
            </dd>
          </>
        )}
        {r.clarification_note && (
          <>
            <dt>{t('Уточнення')}</dt>
            <dd>
              {r.clarification_note}
              <blockquote className="answer">{r.clarification_answer ?? t('Відповіді ще немає.')}</blockquote>
            </dd>
          </>
        )}
      </dl>

      <div className="decide bar">
        {mode === 'decide' ? (
          <>
            <div className="filters">
              <label>
                {t('Роль')}
                <Select value={role} onChange={(e) => setRole(e.target.value)}>
                  {ROLES.map((x) => (
                    <option key={x} value={x}>
                      {ROLE_UK[x]}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                {t('Верифікована організація')}
                <Select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
                  <option value="">{t('— оберіть —')}</option>
                  {verified.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.country_code})
                    </option>
                  ))}
                </Select>
              </label>
              {unknownOrg && (
                <label>
                  {t('«{name}» немає в довіднику. Її тип:', { name: r.organization_name })}
                  <Select value={orgType} onChange={(e) => setOrgType(e.target.value)}>
                    {Object.keys(ORG_TYPE_UK).map((x) => (
                      <option key={x} value={x}>
                        {ORG_TYPE_UK[x]}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
            </div>
            {unknownOrg ? (
              <button type="button" className="primary" disabled={createOrg.isPending} onClick={() => createOrg.mutate()}>
                {t('Організацію перевірено — додати')}
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={act.isPending || !orgId}
                onClick={() =>
                  act.mutate({
                    path: 'approve',
                    body: { role, organization_id: orgId },
                    done: `${t('схвалено')}, ${ROLE_UK[role]}`,
                  })
                }
              >
                {t('Схвалити')}
              </button>
            )}{' '}
            <button type="button" onClick={() => switchTo('clarify')}>
              {t('Запитати уточнення…')}
            </button>{' '}
            <button type="button" className="danger" onClick={() => switchTo('reject')}>
              {t('Відхилити…')}
            </button>
          </>
        ) : (
          <>
            <label>
              {mode === 'reject'
                ? t('Причина відхилення — її побачить заявник (≥ 5 символів)')
                : t('Питання до заявника — надійде листом (≥ 5 символів)')}
              <textarea rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <button
              type="button"
              className={mode === 'reject' ? 'danger' : 'primary'}
              disabled={act.isPending || text.trim().length < 5}
              onClick={() =>
                act.mutate(
                  mode === 'reject'
                    ? { path: 'reject', body: { reason: text.trim() }, done: t('відхилено') }
                    : { path: 'clarify', body: { note: text.trim() }, done: t('питання надіслано') },
                )
              }
            >
              {mode === 'reject' ? t('Відхилити') : t('Надіслати питання')}
            </button>{' '}
            <button type="button" onClick={() => switchTo('decide')}>
              {t('Назад')}
            </button>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
