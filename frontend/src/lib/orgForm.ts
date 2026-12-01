export const OTHER_ORG = '__other__';

/** Прибирає з форми заявки організації порожнє: сервер чекає або організацію з довідника, або її назву. */
export function cleanOrgForm(form: FormData): FormData {
  if (form.get('organization_id') === OTHER_ORG) form.delete('organization_id');
  const doc = form.get('verification_document');
  if (doc instanceof File && doc.size === 0) form.delete('verification_document');
  return form;
}
