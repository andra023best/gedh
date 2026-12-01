// DQ-звіт (UC-18, FR-22): оцінка, одинадцять правил і порушення за правилами.
import { fmtDay, localized, serverText, t } from '../i18n';

export type Issue = { rule_code: string; severity: 'CRITICAL' | 'WARNING'; record_ref: string; message: string };
export type Quality = {
  records_total: number;
  critical_count: number;
  warning_count: number;
  score: number;
  warnings_confirmed_at: string | null;
  warnings_comment?: string | null;
  issues: Issue[];
};

const RULES = localized<Record<string, string>>({
  'Q-01': 'Структура файлу',
  'Q-02': 'Обов’язкові поля',
  'Q-03': 'Довідники й країна',
  'Q-04': 'Формат періоду',
  'Q-05': 'Без повторів',
  'Q-06': 'Можливі значення',
  'Q-07': 'Типові значення',
  'Q-08': 'Різниця з минулою версією',
  'Q-09': 'Пропуски',
  'Q-10': 'Актуальність',
  'Q-11': 'Першоджерело',
});
const CODES = Object.keys(RULES);

type State = 'good' | 'wait' | 'bad' | 'off';

function ruleState(code: string, q: Quality, versionNo: number): State {
  const own = q.issues.filter((i) => i.rule_code === code);
  if (own.some((i) => i.severity === 'CRITICAL')) return 'bad';
  if (own.length) return 'wait';
  // файл не прочитано — решта правил не виконувалась; першої версії ні з чим порівняти
  const unreadable = q.issues.some((i) => i.rule_code === 'Q-01' && i.record_ref === 'file');
  if (unreadable && !['Q-01', 'Q-11'].includes(code)) return 'off';
  if (code === 'Q-08' && versionNo === 1) return 'off';
  return 'good';
}

function place(ref: string): string {
  if (ref === 'file') return t('файл');
  const row = /^row (\d+)$/.exec(ref);
  return row ? t('рядок {n}', { n: row[1] }) : ref.split('/').join(' · ');
}

export default function QualityReport({ q, versionNo }: { q: Quality; versionNo: number }) {
  const broken = CODES.filter((c) => q.issues.some((i) => i.rule_code === c));
  return (
    <div className="quality">
      <div className="quality-top">
        <p className="score">
          <b>{q.score}</b>
          <span>{t('якість зі 100')}</span>
        </p>
        <ul className="rules">
          {CODES.map((c) => {
            const s = ruleState(c, q, versionNo);
            return (
              <li key={c} className={s} title={c}>
                <span className={s === 'off' ? 'status' : `status ${s}`}>{RULES[c]}</span>
                {s === 'off' && <small>{t('не застосовано')}</small>}
              </li>
            );
          })}
        </ul>
      </div>
      {q.warnings_confirmed_at && (
        <blockquote className="answer">
          {q.warnings_comment}
          <span>{t('Пояснення постачальника до попереджень, {date}', { date: fmtDay(q.warnings_confirmed_at) })}</span>
        </blockquote>
      )}
      {broken.map((c) => {
        const list = q.issues.filter((i) => i.rule_code === c);
        const critical = list.some((i) => i.severity === 'CRITICAL');
        return (
          <details key={c} className="issues" open={critical || broken.length === 1}>
            <summary>
              <span className={critical ? 'status bad' : 'status wait'}>{RULES[c]}</span>
              <small>
                {c} · {list.length}
              </small>
            </summary>
            <ul>
              {list.map((i, n) => (
                <li key={n}>
                  <span>{place(i.record_ref)}</span>
                  {serverText(i.message)}
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}
