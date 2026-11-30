import { localized } from '../i18n';

// Статуси версій набору (VersionStatus, рис. 5.8) українською.
export const VERSION_STATUS_UK: Record<string, string> = localized<Record<string, string>>({
  QUARANTINE: 'карантин — підтвердьте попередження',
  PENDING_REVIEW: 'на перевірці DG-офіцера',
  PUBLISHED: 'опубліковано',
  REJECTED: 'відхилено',
  SUPERSEDED: 'замінено новою версією',
});

// Статуси заявки на закриті дані (AccessRequestStatus) і дозволу (GrantStatus) українською.
export const REQUEST_STATUS_UK: Record<string, string> = localized<Record<string, string>>({
  SUBMITTED: 'на розгляді адміністратора',
  NEEDS_CLARIFICATION: 'потребує уточнення',
  PROVIDER_REVIEW: 'на розгляді постачальника',
  AWAITING_DATA: 'очікує на дані',
  AWAITING_AGREEMENT: 'очікує прийняття угоди',
  GRANTED: 'дозвіл видано',
  REJECTED: 'відхилено',
  CANCELLED: 'скасовано',
  EXPIRED: 'строк дозволу завершився',
});

export const GRANT_STATUS_UK: Record<string, string> = localized<Record<string, string>>({
  ACTIVE: 'чинний',
  SUSPENDED: 'призупинено',
  EXPIRED: 'завершився',
});

// Клас позначки статусу: квадратик-колір додає змісту, але текст лишається головним (NFR-24).
export function statusClass(s: string): string {
  if (['GRANTED', 'ACTIVE', 'PUBLISHED', 'APPROVED'].includes(s)) return 'status good';
  if (['REJECTED', 'SUSPENDED'].includes(s)) return 'status bad';
  if (['CANCELLED', 'EXPIRED', 'SUPERSEDED'].includes(s)) return 'status';
  return 'status wait';
}
