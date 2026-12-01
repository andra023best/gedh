import { describe as group, expect, it } from 'vitest';
import { fromParts, toParts } from './cron';

group('розклад конектора', () => {
  it('розпізнає звичайні розклади, решту лишає виразом', () => {
    expect(toParts('0 3 * * *').kind).toBe('day');
    expect(toParts('0 3 * * 1')).toMatchObject({ kind: 'week', weekday: 1 });
    expect(toParts('0 3 * * 7')).toMatchObject({ kind: 'week', weekday: 0 });
    expect(toParts('30 5 15 * *')).toMatchObject({ kind: 'month', day: 15 });
    for (const x of ['0 3 * * 1-5', '0 3 31 * *', '0 3 1 1 *', '0 3 1 * 1', 'щось']) expect(toParts(x).kind).toBe('custom');
  });

  it('незмінений розклад зберігається без змін, змінений — новим виразом', () => {
    for (const x of ['15 7 * * 2', '30 5 15 * *', '5 4 * * *', '0 3 * * 1-5']) expect(fromParts(toParts(x))).toBe(x);
    expect(fromParts({ ...toParts('15 7 * * 2'), weekday: 5 })).toBe('0 3 * * 5');
    expect(fromParts({ ...toParts('0 3 * * 1'), kind: 'month', day: 10 })).toBe('0 3 10 * *');
    expect(fromParts({ ...toParts('0 3 * * 1'), kind: 'day' })).toBe('0 3 * * *');
  });
});
