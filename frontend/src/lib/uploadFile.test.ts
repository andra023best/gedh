import { describe, expect, it } from 'vitest';
import { inspect, MAX_BYTES } from './uploadFile';

const utf8 = (s: string) => new TextEncoder().encode(s);
const HEADER = 'country,indicator,breakdown,period,value,note\n';

describe('файл набору до надсилання', () => {
  it('читає CSV (з BOM і CRLF) та JSON однаково', () => {
    const csv = inspect(utf8(`﻿${HEADER.trim()}\r\nUKR,WAGE_REGION,Київ,2025-Q4,980,\r\nUKR,WAGE_REGION,Львів,2025-Q4,700,\r\n`));
    expect(csv).toEqual({ records: 2, indicators: ['WAGE_REGION'] });
    const json = inspect(utf8('{"observations":[{"indicator":"R_CPI"},{"indicator":"WAGE_REGION"}]}'));
    expect(json).toEqual({ records: 2, indicators: ['R_CPI', 'WAGE_REGION'] });
  });

  it('одразу відмовляє тому, що сервер відхилив би цілком', () => {
    const error = (b: Uint8Array) => (inspect(b) as { error?: string }).error ?? '';
    expect(error(utf8('%PDF-1.7'))).toContain('не CSV');
    expect(error(new Uint8Array([0x50, 0x4b, 3, 4]))).toContain('не CSV');
    expect(error(new Uint8Array([0xc4, 0xe5, 0xec, 0xee]))).toContain('UTF-8'); // «Демо» у Windows-1251
    expect(error(utf8(HEADER.replaceAll(',', ';')))).toContain('кома');
    expect(error(utf8('region,2025-Q1\nКиїв,1'))).toContain('шаблон');
    expect(error(utf8('{"observations":'))).toContain('JSON');
    expect(error(utf8(HEADER))).toContain('немає записів');
    expect(error(new Uint8Array(MAX_BYTES + 1))).toContain('5 МБ');
  });
});
